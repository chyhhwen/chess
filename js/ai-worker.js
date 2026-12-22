// 跟電腦下：在 Web Worker 裡跑網路，主執行緒（js/ai.js）不會因為電腦在想而卡住。
// 用 new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' }) 開。
//
// 訊息（每個請求帶 id，回覆帶同一個 id）：
//   → { type: 'init', id, model }                       model：{ url, bytes }，或只給網址字串（bytes 見下面的 download）
//   ← { type: 'progress', id, loaded, total, done }     下載進度，init 期間會送好幾次（最多每 0.1 秒一次）；
//                                                       total 不知道是 null；done：下載完了，接著準備（編譯 WASM、載入模型）
//   ← { type: 'ready', id, ms }                         ms：載入花的時間（含下載）
//   → { type: 'move', id, fen, repeats, hearts, temperature }   repeats、hearts：Game 的 repeats、hearts；temperature 見 ai-engine.js 的 choose
//   ← { type: 'move', id, uci, value, prob, reason, ms }
//   → { type: 'bench', id, n }                          用開局局面評估 n 次（量這台裝置的速度）
//   ← { type: 'bench', id, ms }                         ms：每次評估平均幾毫秒（不含第一次）
//   ← { type: 'error', id, message }                    任何請求失敗都回這個
// 請求一個一個處理（onnxruntime 的 session 不能同時跑兩個），送太快會排隊。
import { Engine, WASM } from './ai-engine.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** 進度最多多久送一次（毫秒） */
const PROGRESS_MS = 100;

let engine = null;
let queue = Promise.resolve();

self.onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch(err => {
    self.postMessage({ type: 'error', id: data?.id, message: String(err?.message ?? err) });
  });
};

async function handle(msg) {
  const t0 = performance.now();
  switch (msg.type) {
    case 'init': {
      const model = typeof msg.model === 'string' ? { url: msg.model } : msg.model;
      // WASM 和模型一起下載，才算得出整體進度；下載好再交給 onnxruntime，它就不會再抓一次 WASM
      const [wasmBinary, modelBytes] = await download([WASM, model], p => reply(msg, 'progress', p));
      engine = await Engine.load(modelBytes, { wasmBinary });
      return reply(msg, 'ready', { ms: performance.now() - t0 });
    }

    case 'move': {
      const r = await ready().choose(msg.fen, msg.repeats ?? 1, { temperature: msg.temperature ?? 0, hearts: msg.hearts ?? null });
      return reply(msg, 'move', { ...r, ms: performance.now() - t0 });
    }

    case 'bench': {
      const e = ready();
      const pos = [{ fen: START_FEN, repeats: 1 }];
      await e.evaluate(pos);   // 第一次比較慢（配置記憶體），不算
      const n = Math.max(1, msg.n ?? 20);
      const t1 = performance.now();
      for (let i = 0; i < n; i++) await e.evaluate(pos);
      return reply(msg, 'bench', { ms: (performance.now() - t1) / n });
    }

    default:
      throw new Error(`不認得的訊息：${msg.type}`);
  }
}

/**
 * 同時下載幾個檔，回傳每個檔的內容（Uint8Array），過程中呼叫 onProgress({ loaded, total, done })。
 * 檔案的大小：有給 bytes 就用它；沒給的話，伺服器沒壓縮才用 Content-Length。
 * 有壓縮時 Content-Length 是壓縮後的大小，讀到的卻是解壓縮後的，拿來算會超過 100%，所以當作不知道（total 是 null）。
 */
async function download(files, onProgress) {
  const responses = await Promise.all(files.map(async ({ url }) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`下載失敗：${url}（HTTP ${res.status}）`);
    return res;
  }));
  const sizes = responses.map((res, i) => files[i].bytes
    ?? (res.headers.get('content-encoding') ? null : Number(res.headers.get('content-length')) || null));
  const total = sizes.includes(null) ? null : sizes.reduce((a, b) => a + b, 0);

  let loaded = 0;
  let sent = 0;
  const report = () => {
    const now = performance.now();
    if (now - sent < PROGRESS_MS) return;
    sent = now;
    onProgress({ loaded, total, done: false });
  };
  onProgress({ loaded, total, done: false });
  const bodies = await Promise.all(responses.map(async res => {
    const chunks = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      report();
    }
    return concat(chunks);
  }));
  onProgress({ loaded, total, done: true });
  return bodies;
}

function concat(chunks) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function ready() {
  if (!engine) throw new Error('還沒載入模型（先送 init）');
  return engine;
}

function reply(msg, type, body) {
  self.postMessage({ type, id: msg.id, ...body });
}
