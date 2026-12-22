// 跟電腦下的「大腦」：用 onnxruntime-web 跑 chess-zero 訓練出來的網路，挑下一步。
// 不碰 DOM，Web Worker（js/ai-worker.js）和 node --test（tests/ai-engine.test.js）都直接用這個檔。
//
// 網路的輸入、輸出（訓練專案 export_onnx.py）：
//   planes  float32 (N, 20, 8, 8)  盤面編碼，見 ai-encode.js
//   policy  float32 (N, 4672)      走法 logit，位置就是走法編號；只取合法走法再 softmax
//   value   float32 (N,)           -1 到 1，從輪到走的那方看（1 = 我方會贏）
//
// 現在不搜尋：直接用網路的走法機率，加上「有一步殺就殺」的檢查（訓練的搜尋也有這個檢查）。
// 網路本身認得一步殺的比例約 6 成（net_0085），沒有這個檢查會常常放過殺棋。
import * as ort from '../vendor/onnxruntime-web/ort.wasm.min.mjs';
import { Chess } from '../vendor/chess.js';
import { PLANES, POLICY_SIZE, encode, moveIndex } from './ai-encode.js';

// GitHub Pages 不能加 COOP/COEP 標頭，沒有 SharedArrayBuffer，只能單執行緒
ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
ort.env.wasm.proxy = false;   // 已經在 worker 裡了，不用再開一個

/**
 * onnxruntime 的 WebAssembly 本體。worker 自己下載它（才能顯示進度），再用 load() 的 wasmBinary 交給 onnxruntime。
 * bytes 是檔案大小：伺服器會壓縮（GitHub Pages 用 gzip，14.8 MB 傳 3.9 MB），瀏覽器看到的 Content-Length 是壓縮後的，
 * 算進度要用這個。換 onnxruntime-web 版本要跟著改（tests/ai-engine.test.js 會比對）
 */
export const WASM = {
  url: new URL('../vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm', import.meta.url).href,
  bytes: 14_848_852,
};

export class Engine {
  #session;

  constructor(session) {
    this.#session = session;
  }

  /**
   * model：.onnx 的網址，或檔案內容（Uint8Array）。
   * wasmBinary：已經下載好的 WASM（見上面的 WASM）；不給的話 onnxruntime 自己去抓。要在第一次 load 之前給
   */
  static async load(model, { wasmBinary } = {}) {
    if (wasmBinary) ort.env.wasm.wasmBinary = wasmBinary;
    const session = await ort.InferenceSession.create(model, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    return new Engine(session);
  }

  /**
   * 一次評估很多個局面。positions：[{ fen, repeats }]，repeats 是這個局面含現在出現過幾次（Game 的 repeats）。
   * 回傳每個局面 { value, moves }，moves 是合法走法 [{ uci, index, logit, prob }]，照機率由大到小。
   * 已經結束（沒有合法走法）的局面 moves 是空的。
   */
  async evaluate(positions) {
    const n = positions.length;
    const planes = new Float32Array(n * PLANES * 64);
    positions.forEach(({ fen, repeats }, i) => planes.set(encode(fen, repeats), i * PLANES * 64));
    const out = await this.#session.run({ planes: new ort.Tensor('float32', planes, [n, PLANES, 8, 8]) });
    const logits = out.policy.data;
    const values = out.value.data;

    return positions.map(({ fen }, i) => {
      const turn = fen.split(' ')[1];
      const moves = legalMoves(fen).map(uci => {
        const index = moveIndex(uci, turn);
        return { uci, index, logit: logits[i * POLICY_SIZE + index], prob: 0 };
      });
      softmax(moves);
      moves.sort((a, b) => b.prob - a.prob);
      return { value: values[i], moves };
    });
  }

  /**
   * 挑一步。回傳 { uci, value, prob, reason }，reason 是 'mate'（一步殺）或 'policy'（網路的機率）。
   * - temperature 0：網路機率最高的那步；大於 0：照 機率^(1/temperature) 抽，越大越隨便（拿來做弱一點的對手）
   * - mateInOne：有一步殺就直接走（預設開）
   * - hearts：三滴血時雙方剩幾顆心 { w, b }。網路沒學過這個規則，只補最後一顆心（heartsMoves）：
   *   對方剩一顆、將得了軍就將軍（reason 是 'hearts'）；自己剩一顆，就不走會讓對方將軍的步（都會的話就沒辦法）
   * - random：0 到 1 的亂數，測試時可以固定
   */
  async choose(fen, repeats, { temperature = 0, mateInOne = true, hearts = null, random = Math.random } = {}) {
    let [{ value, moves }] = await this.evaluate([{ fen, repeats }]);
    if (!moves.length) throw new Error(`沒有合法走法：${fen}`);
    if (mateInOne) {
      const mate = findMate(fen, moves.map(m => m.uci));
      if (mate) return { uci: mate, value, prob: moves.find(m => m.uci === mate).prob, reason: 'mate' };
    }
    if (hearts) {
      const { win, safe } = heartsMoves(fen, moves.map(m => m.uci), hearts);
      if (win.length) {
        const best = moves.find(m => win.includes(m.uci));
        return { uci: best.uci, value, prob: best.prob, reason: 'hearts' };
      }
      if (safe.length) moves = moves.filter(m => safe.includes(m.uci));
    }
    const pick = temperature > 0 ? sample(moves, temperature, random) : moves[0];
    return { uci: pick.uci, value, prob: pick.prob, reason: 'policy' };
  }
}

/** 合法走法（UCI，入堡是 e1g1） */
export function legalMoves(fen) {
  return new Chess(fen).moves({ verbose: true }).map(m => m.lan);
}

/** 第一個走了就將死的走法，沒有回傳 null */
export function findMate(fen, ucis = legalMoves(fen)) {
  const chess = new Chess(fen);
  for (const uci of ucis) {
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    const mate = chess.isCheckmate();
    chess.undo();
    if (mate) return uci;
  }
  return null;
}

/**
 * 三滴血的最後一顆心：win 是走了就贏的步（對方剩一顆心時，所有將軍的步）；
 * safe 是走了之後對方沒辦法馬上將軍的步（自己剩一顆心才算，其他時候是空的）。hearts：雙方剩幾顆心 { w, b }
 */
export function heartsMoves(fen, ucis, hearts) {
  const chess = new Chess(fen);
  const me = chess.turn(), you = me === 'w' ? 'b' : 'w';
  const win = [], safe = [];
  if (hearts[you] > 1 && hearts[me] > 1) return { win, safe };
  for (const uci of ucis) {
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (hearts[you] <= 1 && chess.inCheck()) win.push(uci);
    if (hearts[me] <= 1 && !chess.moves().some(san => /[+#]$/.test(san))) safe.push(uci);
    chess.undo();
  }
  return { win, safe };
}

/** 只在合法走法之間 softmax，結果寫進每項的 prob */
function softmax(moves) {
  const max = Math.max(...moves.map(m => m.logit));
  let sum = 0;
  for (const m of moves) sum += (m.prob = Math.exp(m.logit - max));
  for (const m of moves) m.prob /= sum;
}

function sample(moves, temperature, random) {
  const w = moves.map(m => m.prob ** (1 / temperature));
  let r = random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < moves.length; i++) {
    r -= w[i];
    if (r <= 0) return moves[i];
  }
  return moves[moves.length - 1];
}
