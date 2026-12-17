// 跟電腦下：在 Web Worker 裡跑網路，主執行緒（js/ai.js）不會因為電腦在想而卡住。
// 用 new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' }) 開。
//
// 訊息（每個請求帶 id，回覆帶同一個 id）：
//   → { type: 'init', id, model }                       model：.onnx 的網址
//   ← { type: 'ready', id, ms }                         ms：載入花的時間
//   → { type: 'move', id, fen, repeats, temperature }   repeats：Game 的 repeats；temperature 見 ai-engine.js 的 choose
//   ← { type: 'move', id, uci, value, prob, reason, ms }
//   → { type: 'bench', id, n }                          用開局局面評估 n 次（量這台裝置的速度）
//   ← { type: 'bench', id, ms }                         ms：每次評估平均幾毫秒（不含第一次）
//   ← { type: 'error', id, message }                    任何請求失敗都回這個
// 請求一個一個處理（onnxruntime 的 session 不能同時跑兩個），送太快會排隊。
import { Engine } from './ai-engine.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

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
    case 'init':
      engine = await Engine.load(msg.model);
      return reply(msg, 'ready', { ms: performance.now() - t0 });

    case 'move': {
      const r = await ready().choose(msg.fen, msg.repeats ?? 1, { temperature: msg.temperature ?? 0 });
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

function ready() {
  if (!engine) throw new Error('還沒載入模型（先送 init）');
  return engine;
}

function reply(msg, type, body) {
  self.postMessage({ type, id: msg.id, ...body });
}
