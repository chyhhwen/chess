import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, START_FEN, halfmoveClock } from '../js/game.js';

const play = (g, ...ucis) => {
  for (const u of ucis) assert.ok(g.move(u), `走不了 ${u}`);
};
const KNIGHTS_DANCE = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];   // 走一輪回到原本的局面

test('開局由白方先走，走子會產生事件', () => {
  const g = new Game();
  assert.equal(g.turn, 'w');
  assert.deepEqual(g.move('e2e4'), { type: 'MOVE', ply: 1, uci: 'e2e4', clock: null, by: 'w' });
  assert.equal(g.turn, 'b');
  assert.equal(g.ply, 1);
  assert.equal(g.v, 1);
  assert.deepEqual(g.history(), ['e4']);
  assert.deepEqual(g.lastMove, { from: 'e2', to: 'e4' });
});

test('不合法的走法不會改變棋局', () => {
  const g = new Game();
  assert.equal(g.move('e2e5'), null);
  assert.equal(g.move('e7e5'), null, '還沒輪到黑方');
  assert.equal(g.move('e2e4q'), null, '不是升變卻帶了升變');
  assert.equal(g.move('xx'), null);
  assert.equal(g.v, 0);
  assert.equal(g.fen, START_FEN);
});

test('入堡', () => {
  const g = new Game();
  play(g, 'e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'e1g1');
  assert.equal(g.history().at(-1), 'O-O');
});

test('吃過路兵', () => {
  const g = new Game();
  play(g, 'e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6');
  assert.equal(g.history().at(-1), 'exd6');
  assert.equal(g.board()[3][3], null, 'd5 的黑兵被吃掉了');
});

test('升變要選棋子，四種都能升', () => {
  const g = new Game();
  play(g, 'e2e4', 'd7d5', 'e4d5', 'c7c6', 'd5c6', 'g8f6', 'c6b7', 'b8d7');
  assert.deepEqual(g.targets('b7').get('a8').sort(), ['b7a8b', 'b7a8n', 'b7a8q', 'b7a8r']);
  assert.equal(g.move('b7a8'), null, '升變一定要指定棋子');
  play(g, 'b7a8q');
  assert.equal(g.history().at(-1), 'bxa8=Q');
});

test('將死，結束後不能再走', () => {
  const g = new Game();
  play(g, 'f2f3', 'e7e5', 'g2g4', 'd8h4');
  assert.deepEqual(g.result, { winner: 'b', reason: 'checkmate' });
  assert.equal(g.move('a2a3'), null);
  assert.equal(g.targets('a2').size, 0);
});

test('逼和自動判和', () => {
  const g = new Game({ fen: 'k7/8/1KQ5/8/8/8/8/8 w - - 0 1' });
  play(g, 'c6c7');
  assert.deepEqual(g.result, { winner: null, reason: 'stalemate' });
});

test('子力不足自動判和', () => {
  const g = new Game({ fen: '8/8/8/8/8/4k3/2p5/KB6 w - - 0 1' });
  play(g, 'b1c2');
  assert.deepEqual(g.result, { winner: null, reason: 'insufficient' });
});

test('三次重複可以要求和棋，五次重複自動和', () => {
  const g = new Game();
  play(g, ...KNIGHTS_DANCE);
  assert.equal(g.claimable(), null, '才出現兩次');
  play(g, ...KNIGHTS_DANCE);
  assert.equal(g.claimable(), 'threefold');
  assert.equal(g.over, false, '三次重複不會自動結束');
  play(g, ...KNIGHTS_DANCE, ...KNIGHTS_DANCE);
  assert.deepEqual(g.result, { winner: null, reason: 'fivefold' });
});

test('要求和棋只能在條件成立時，由輪到的一方提出', () => {
  const g = new Game();
  play(g, ...KNIGHTS_DANCE);
  assert.equal(g.claimDraw(), null);
  play(g, ...KNIGHTS_DANCE);
  assert.equal(g.apply({ type: 'CLAIM_DRAW', ply: g.ply, reason: 'threefold', by: 'b' }), false, '還沒輪到黑方');
  assert.equal(g.apply({ type: 'CLAIM_DRAW', ply: g.ply, reason: 'fifty', by: 'w' }), false, '理由不成立');
  assert.deepEqual(g.claimDraw(), { type: 'CLAIM_DRAW', ply: 8, reason: 'threefold', by: 'w' });
  assert.deepEqual(g.result, { winner: null, reason: 'threefold' });
});

test('50 步可以要求和棋，75 步自動和', () => {
  const g = new Game({ fen: '8/8/8/8/8/2k5/8/K6R w - - 99 80' });
  assert.equal(g.claimable(), null);
  play(g, 'h1h2');
  assert.equal(halfmoveClock(g.fen), 100);
  assert.equal(g.claimable(), 'fifty');

  const g2 = new Game({ fen: '8/8/8/8/8/2k5/8/K6R w - - 149 100' });
  play(g2, 'h1h2');
  assert.deepEqual(g2.result, { winner: null, reason: 'seventyfive' });
});

test('投降不必輪到自己', () => {
  const g = new Game();
  play(g, 'e2e4');
  assert.deepEqual(g.resign('w'), { type: 'RESIGN', ply: 1, by: 'w' });
  assert.deepEqual(g.result, { winner: 'b', reason: 'resign' });
});

test('事件紀錄可以重播出同一盤棋', () => {
  const g = new Game();
  play(g, 'e2e4', 'e7e5', 'g1f3');
  g.resign('b');
  const copy = new Game({ events: g.events });
  assert.equal(copy.fen, g.fen);
  assert.deepEqual(copy.history(), g.history());
  assert.deepEqual(copy.result, { winner: 'w', reason: 'resign' });
  assert.throws(() => new Game({ events: [{ type: 'MOVE', ply: 1, uci: 'e2e5', by: 'w' }] }));
});

test('收到的走子要檢查 ply 和輪到誰', () => {
  const g = new Game();
  assert.equal(g.apply({ type: 'MOVE', ply: 2, uci: 'e2e4', by: 'w' }), false, 'ply 跳號');
  assert.equal(g.apply({ type: 'MOVE', ply: 1, uci: 'e2e4', by: 'b' }), false, '不是黑方的回合');
  assert.equal(g.apply({ type: 'MOVE', ply: 1, uci: 'e2e4', by: 'w' }), true);
});

test('對外給的資料都是複本，改了不影響棋局', () => {
  const g = new Game();
  play(g, 'e2e4');
  g.events[0].uci = 'a2a3';
  g.history().push('x');
  g.lastMove.to = 'h8';
  assert.equal(g.events[0].uci, 'e2e4');
  assert.deepEqual(g.history(), ['e4']);
  assert.deepEqual(g.lastMove, { from: 'e2', to: 'e4' });
});

test('不認得的事件、結束後的事件都不收', () => {
  const g = new Game();
  assert.equal(g.apply({ type: 'DANCE', ply: 0, by: 'w' }), false);
  assert.equal(g.apply(null), false);
  assert.equal(g.apply({ type: 'RESIGN', ply: 0, by: 'x' }), false, 'by 只能是 w 或 b');
  g.resign('w');
  assert.equal(g.apply({ type: 'RESIGN', ply: 0, by: 'b' }), false, '已經結束了');
  assert.equal(g.v, 1);
});
