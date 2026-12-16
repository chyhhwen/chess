import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../js/game.js';
import { PLANES, POLICY_SIZE, encode, moveIndex } from '../js/ai-encode.js';

// 對照表由訓練專案（chess-zero）產生：
//   cargo run --release --bin randgames -- --games 30 --encode --out tools/out/encoding.jsonl
// 每行一盤：fen（沒有就是標準開局）、moves、enc（每個局面含起始局面一項）。
// enc 的 planes 20 項：數字 = 整張都是這個值；陣列 = 這些格子是 1、其他是 0。legal 是 [UCI, 編號]，照 UCI 排序。
// Rust 的規則或編碼改過，要重新產生再複製過來。
const GAMES = readFileSync(new URL('./fixtures/encoding.jsonl', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => JSON.parse(line));

function expand(planes) {
  const out = new Float32Array(PLANES * 64);
  planes.forEach((p, i) => {
    if (Array.isArray(p)) for (const sq of p) out[i * 64 + sq] = 1;
    else out.fill(Math.fround(p), i * 64, (i + 1) * 64);
  });
  return out;
}

test('對照表有載入', () => {
  assert.equal(GAMES.length, 30);
  assert.ok(GAMES.every(g => g.enc.length === g.moves.length + 1));
});

test('盤面編碼、走法編號跟 Rust 的對照表一致', () => {
  let positions = 0;
  let moves = 0;
  for (const [n, rec] of GAMES.entries()) {
    const g = new Game(rec.fen ? { fen: rec.fen } : {});
    rec.enc.forEach((want, ply) => {
      const where = `第 ${n} 盤第 ${ply} 個半回合（${g.fen}）`;
      assert.deepEqual(encode(g.fen, g.repeats), expand(want.planes), `${where}：盤面編碼`);

      // 合法走法的集合不在這裡比：訓練專案的 tools/crosscheck.mjs 已經拿這份 game.js 逐步比過（逐格列合法走法要 13 秒）
      const seen = new Set();
      for (const [uci, index] of want.legal) {
        assert.equal(moveIndex(uci, g.turn), index, `${where}：${uci} 的編號`);
        assert.ok(index >= 0 && index < POLICY_SIZE);
        assert.ok(!seen.has(index), `${where}：編號 ${index} 重複`);   // 編號 → 走法要能反查
        seen.add(index);
      }
      moves += want.legal.length;
      positions++;
      if (ply < rec.moves.length) assert.ok(g.move(rec.moves[ply]), `${where}：走不了 ${rec.moves[ply]}`);
    });
  }
  assert.equal(positions, 4980);
  assert.equal(moves, 108989);
});

test('黑方走時從黑方看：e7e5 跟白方的 e2e4 是同一個編號', () => {
  assert.equal(moveIndex('e2e4', 'w'), moveIndex('e7e5', 'b'));
  assert.equal(moveIndex('e2e4', 'w'), 76);
});
