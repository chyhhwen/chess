import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { Engine, WASM, findMate, legalMoves } from '../js/ai-engine.js';
import { MODEL as SITE_MODEL } from '../js/ai.js';

// 對照資料由訓練專案（chess-zero）產生：PyTorch（CPU、float32）算的合法走法 logit 和價值
//   python tools/onnx_fixture.py runs/main/net_0085.pt --out ../chess/tests/fixtures/onnx-net_0085.json
// 這裡用 ai-encode.js 從 FEN 編碼、onnxruntime-web 跑 ai/net_0085.onnx，比對同一批局面。
// 模型檔 12.9 MB，沒有的話跳過（模型怎麼放還沒定，見架構文件里程碑 7）。
const MODEL = new URL('../ai/net_0085.onnx', import.meta.url);
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/onnx-net_0085.json', import.meta.url), 'utf8'));
const hasModel = existsSync(MODEL);

// 跟訓練專案 export_onnx.py 的上限一樣
const TOL_LOGIT = 1e-3;
const TOL_VALUE = 1e-4;
const TOL_PROB = 1e-4;

test('程式裡記的 WASM、模型檔案大小是對的（算下載進度用，伺服器壓縮後瀏覽器看不到原本的大小）', () => {
  assert.equal(statSync(new URL(WASM.url)).size, WASM.bytes, 'ai-engine.js 的 WASM.bytes');
  if (existsSync(new URL(SITE_MODEL.url))) {
    assert.equal(statSync(new URL(SITE_MODEL.url)).size, SITE_MODEL.bytes, 'ai.js 的 MODEL.bytes');
  }
});

test('一步殺檢查', () => {
  // 白后 h5 → f7 殺（學者將）
  const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
  assert.equal(findMate(fen), 'h5f7');
  assert.equal(findMate('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), null);
});

test('合法走法跟 Rust 一樣（對照資料的 200 個局面）', () => {
  for (const p of FIXTURE.positions) {
    assert.deepEqual(legalMoves(p.fen).sort(), p.legal.map(([uci]) => uci).sort(), p.fen);
  }
});

test('onnxruntime-web 跟 PyTorch 的輸出對得上', { skip: !hasModel && '沒有 ai/net_0085.onnx' }, async t => {
  const engine = await Engine.load(readFileSync(MODEL));
  const positions = FIXTURE.positions;
  const t0 = performance.now();
  const got = await engine.evaluate(positions.map(({ fen, repeats }) => ({ fen, repeats })));
  const ms = performance.now() - t0;

  let dLogit = 0, dValue = 0, dProb = 0, sameTop = 0;
  positions.forEach((want, i) => {
    const g = got[i];
    dValue = Math.max(dValue, Math.abs(g.value - want.value));
    const byUci = new Map(g.moves.map(m => [m.uci, m]));
    const max = Math.max(...want.legal.map(([, , l]) => l));
    const z = want.legal.reduce((s, [, , l]) => s + Math.exp(l - max), 0);
    let wantTop = want.legal[0];
    for (const [uci, index, logit] of want.legal) {
      const m = byUci.get(uci);
      assert.ok(m, `${want.fen}：少了 ${uci}`);
      assert.equal(m.index, index, `${want.fen}：${uci} 的編號`);
      dLogit = Math.max(dLogit, Math.abs(m.logit - logit));
      dProb = Math.max(dProb, Math.abs(m.prob - Math.exp(logit - max) / z));
      if (logit > wantTop[2]) wantTop = [uci, index, logit];
    }
    sameTop += g.moves[0].uci === wantTop[0];
  });

  t.diagnostic(`${positions.length} 個局面一批 ${ms.toFixed(0)} ms；logit 最大差 ${dLogit.toExponential(1)}、`
    + `價值 ${dValue.toExponential(1)}、機率 ${dProb.toExponential(1)}；第一名一致 ${sameTop}/${positions.length}`);
  assert.ok(dLogit <= TOL_LOGIT, `logit 最大差 ${dLogit}`);
  assert.ok(dValue <= TOL_VALUE, `價值最大差 ${dValue}`);
  assert.ok(dProb <= TOL_PROB, `機率最大差 ${dProb}`);
  assert.equal(sameTop, positions.length);
});

test('choose：有一步殺就殺、temperature 0 走機率最高的', { skip: !hasModel && '沒有 ai/net_0085.onnx' }, async t => {
  const engine = await Engine.load(readFileSync(MODEL));
  const mateFen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
  const r = await engine.choose(mateFen, 1);
  assert.deepEqual([r.uci, r.reason], ['h5f7', 'mate']);

  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const [{ moves, value }] = await engine.evaluate([{ fen: start, repeats: 1 }]);
  const best = await engine.choose(start, 1);
  assert.equal(best.uci, moves[0].uci);
  // 很高的 temperature 接近亂走；random 固定回傳 0 會抽到排第一的
  assert.equal((await engine.choose(start, 1, { temperature: 50, random: () => 0 })).uci, moves[0].uci);

  const n = 20;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) await engine.evaluate([{ fen: start, repeats: 1 }]);
  t.diagnostic(`開局 ${moves[0].uci}（${(moves[0].prob * 100).toFixed(1)}%）、價值 ${value.toFixed(3)}；`
    + `一次一個局面平均 ${((performance.now() - t0) / n).toFixed(1)} ms（Node、單執行緒）`);
});
