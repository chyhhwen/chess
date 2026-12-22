// 跟電腦下：主執行緒這邊。開 Web Worker（ai-worker.js）、載入模型，把局面交出去、等它回一步。
// 不碰 DOM、不碰棋局：棋局怎麼走、什麼時候輪到電腦，由 main.js 決定。
//
// 用法：
//   const ai = new Ai({ level, onProgress });  // level 是 LEVELS 的一項；馬上開始在背景下載、載入模型
//   const { uci } = await ai.move(game.fen, game.repeats, game.hearts);
//   ai.close();                                // 不用了就關掉 worker
// 模型下載或載入失敗：ready 和之後的每個 move() 都會 reject 同一個錯誤。

const model = (file, bytes) => ({ url: new URL(`../ai/${file}`, import.meta.url).href, bytes });

/**
 * 三種強度，由弱到強：同一次訓練（chess-zero，10 × 128）不同時期的網路，都不搜尋。
 * 強度是用 chess-zero 的 tools/levels.py 實際對下量的，見架構文件里程碑 7；換了模型或 temperature 要重新量。
 * - temperature：見 ai-engine.js 的 choose。0 是每次都走它覺得最好的那步，越大越隨便
 * - model.bytes：檔案大小，算下載進度用（伺服器會壓縮，瀏覽器看不到原本的大小）；
 *   換模型要跟著改（tests/ai-engine.test.js 會比對）
 */
export const LEVELS = [
  { id: 'easy', name: '弱', model: model('net_0003.onnx', 12_886_984), temperature: 1 },
  { id: 'medium', name: '中', model: model('net_0010.onnx', 12_886_984), temperature: 0 },
  { id: 'hard', name: '強', model: model('net_0158.onnx', 12_886_984), temperature: 0 },
];

export class Ai {
  #worker;
  #next = 0;
  #pending = new Map();   // id → { resolve, reject }
  #failed = null;         // 載入失敗或 worker 掛掉的錯誤
  #onProgress;
  /** 這個電腦的強度（LEVELS 的一項） */
  level;
  /** 模型載入好就 resolve（值是載入花的毫秒數，含下載），失敗就 reject */
  ready;

  /**
   * onProgress({ loaded, total, done })：下載進度，最多每 0.1 秒一次。loaded、total 是位元組（解壓縮後），
   * total 不知道時是 null；done 是下載完了、正在準備（編譯 WASM、載入模型），之後 ready 才會 resolve
   */
  constructor({ level, onProgress }) {
    this.level = level;
    this.#onProgress = onProgress;
    this.#worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
    this.#worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        if (!this.#failed) this.#onProgress?.({ loaded: data.loaded, total: data.total, done: data.done });
        return;
      }
      const p = this.#pending.get(data.id);
      if (!p) return;
      this.#pending.delete(data.id);
      if (data.type === 'error') p.reject(new Error(data.message));
      else p.resolve(data);
    };
    // worker 的檔案載入失敗、語法錯誤之類：之後全部失敗
    this.#worker.onerror = e => {
      e.preventDefault();
      this.#fail(new Error(e.message || '電腦的程式載入失敗'));
    };
    this.ready = this.#ask({ type: 'init', model: level.model }).then(r => r.ms, err => {
      this.#fail(err);
      throw err;
    });
    this.ready.catch(() => {});   // 沒人等 ready 也不要印「未處理的 rejection」
  }

  /** 載入失敗了沒有（失敗的話是那個錯誤） */
  get failed() { return this.#failed; }

  /**
   * 電腦在這個局面要走哪一步。回傳 { uci, value, prob, reason, ms }（見 ai-engine.js 的 choose）。
   * repeats、hearts：Game 的 repeats、hearts。多隨便看這個強度的 temperature
   */
  async move(fen, repeats, hearts = null) {
    await this.ready;
    return this.#ask({ type: 'move', fen, repeats, hearts, temperature: this.level.temperature });
  }

  /** 這台裝置評估一個局面平均幾毫秒 */
  async bench(n = 20) {
    await this.ready;
    return (await this.#ask({ type: 'bench', n })).ms;
  }

  close() {
    this.#worker.terminate();
    this.#fail(new Error('電腦已經關掉了'));
  }

  #ask(msg) {
    if (this.#failed) return Promise.reject(this.#failed);
    return new Promise((resolve, reject) => {
      const id = ++this.#next;
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ ...msg, id });
    });
  }

  #fail(err) {
    this.#failed ??= err;
    for (const p of this.#pending.values()) p.reject(this.#failed);
    this.#pending.clear();
  }
}
