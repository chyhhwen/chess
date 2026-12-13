import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, START_FEN, halfmoveClock, mergeLogs, sameEvent, sameLog } from '../js/game.js';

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

test('悔棋：輪到對方時退 1 步，輪到自己時退 2 步', () => {
  const g = new Game();
  assert.equal(g.undoTarget('w'), null, '還沒走過');
  assert.equal(g.acceptUndo('w'), null);
  play(g, 'e2e4');
  assert.equal(g.undoTarget('w'), 0, '白方剛走，輪到黑方：收回 1 步');
  assert.equal(g.undoTarget('b'), null, '黑方還沒走過');
  play(g, 'e7e5');
  assert.equal(g.undoTarget('w'), 0, '輪到白方：連黑方那步一起收回');
  assert.equal(g.undoTarget('b'), 1);
  assert.deepEqual(g.acceptUndo('w'), { type: 'ACCEPT_UNDO', ply: 0, by: 'b' }, '同意的是另一方');
  assert.equal(g.ply, 0);
  assert.equal(g.v, 3, '悔棋也是一個事件，事件數只增不減');
  assert.equal(g.fen, START_FEN);
  assert.equal(g.turn, 'w');
  assert.deepEqual(g.history(), []);
  assert.equal(g.lastMove, null);
  assert.deepEqual(g.move('d2d4'), { type: 'MOVE', ply: 1, uci: 'd2d4', clock: null, by: 'w' }, '悔棋後 ply 接著退回的地方算');
});

test('悔棋後重走：最後一步、重複局面的次數都跟著退回', () => {
  const g = new Game();
  play(g, ...KNIGHTS_DANCE, ...KNIGHTS_DANCE);
  assert.equal(g.claimable(), 'threefold');
  g.acceptUndo('b');
  assert.equal(g.ply, 7);
  assert.equal(g.claimable(), null, '退回後起始局面只出現過 2 次');
  assert.deepEqual(g.lastMove, { from: 'f3', to: 'g1' });
  assert.deepEqual(g.history(), ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1']);
  play(g, 'f6g8');
  assert.equal(g.claimable(), 'threefold');
});

test('收到的悔棋要檢查退到哪一步、誰同意', () => {
  const g = new Game();
  assert.equal(g.apply({ type: 'ACCEPT_UNDO', ply: 0, by: 'b' }), false, '還沒有棋可以悔');
  play(g, 'e2e4', 'e7e5');
  assert.equal(g.apply({ type: 'ACCEPT_UNDO', ply: 0, by: 'w' }), false, '黑方要求（輪到白方）只能退 1 步');
  assert.equal(g.apply({ type: 'ACCEPT_UNDO', ply: 1, by: 'b' }), false, '白方要求（輪到白方）要退 2 步');
  assert.equal(g.apply({ type: 'ACCEPT_UNDO', ply: 1, by: 'x' }), false);
  assert.equal(g.apply({ type: 'ACCEPT_UNDO', ply: 1, by: 'w' }), true);
  assert.deepEqual(g.history(), ['e4']);
  g.resign('b');
  assert.equal(g.acceptUndo('w'), null, '結束後不能悔棋');
});

test('同意和棋：ply 要對，哪一方同意都可以', () => {
  const g = new Game();
  play(g, 'e2e4');
  assert.equal(g.apply({ type: 'ACCEPT_DRAW', ply: 0, by: 'b' }), false, 'ply 不對');
  assert.equal(g.apply({ type: 'ACCEPT_DRAW', ply: 1, by: 'x' }), false);
  assert.deepEqual(g.acceptDraw('w'), { type: 'ACCEPT_DRAW', ply: 1, by: 'w' });
  assert.deepEqual(g.result, { winner: null, reason: 'agreement' });
  assert.equal(g.acceptDraw('b'), null, '已經結束了');
});

test('含悔棋、同意和棋的紀錄也能重播', () => {
  const g = new Game();
  play(g, 'e2e4', 'e7e5');
  g.acceptUndo('b');
  play(g, 'c7c5');
  g.acceptDraw('b');
  const copy = new Game({ events: g.events });
  assert.equal(copy.v, 5);
  assert.equal(copy.fen, g.fen);
  assert.deepEqual(copy.history(), ['e4', 'c5']);
  assert.deepEqual(copy.result, { winner: null, reason: 'agreement' });
});

test('匯出 PGN：七個標準標籤、棋步編號、結果記號', () => {
  const g = new Game();
  play(g, 'f2f3', 'e7e5', 'g2g4', 'd8h4');
  const tags = { event: 'P2P Chess', site: 'https://example.com/chess/', date: '2026.12.13', white: '白方', black: 'Bob "\\B"' };
  assert.equal(g.pgn(tags), [
    '[Event "P2P Chess"]',
    '[Site "https://example.com/chess/"]',
    '[Date "2026.12.13"]',
    '[Round "-"]',
    '[White "白方"]',
    '[Black "Bob \\"\\\\B\\""]',
    '[Result "0-1"]',
    '',
    '1. f3 e5 2. g4 Qh4# 0-1',
    '',
  ].join('\n'));
});

test('PGN：還沒結束是 *、和棋是 1/2-1/2；長棋譜每行不超過 79 字', () => {
  const g = new Game();
  assert.match(g.pgn(), /\[Date "\?\?\?\?\.\?\?\.\?\?"\][\s\S]*\[Result "\*"\]\n\n\*\n$/);
  play(g, 'e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7',
    'f1e1', 'b7b5', 'a4b3', 'd7d6', 'c2c3', 'e8g8', 'h2h3', 'c6b8', 'd2d4', 'b8d7');
  g.acceptDraw('w');
  const moves = g.pgn().split('\n\n')[1].trimEnd().split('\n');
  assert.ok(moves.length > 1, '要換行');
  for (const line of moves) assert.ok(line.length <= 79, `太長：${line}`);
  assert.equal(moves.join(' '), '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 1/2-1/2');
});

test('PGN：不是從標準開局開始的話，附上 SetUp、FEN，黑方先走寫成 40...', () => {
  const fen = '8/8/8/8/8/2k5/8/K6R b - - 0 40';
  const g = new Game({ fen });
  play(g, 'c3b3');
  const pgn = g.pgn();
  assert.match(pgn, /\[SetUp "1"\]\n\[FEN "8\/8\/8\/8\/8\/2k5\/8\/K6R b - - 0 40"\]/);
  assert.match(pgn, /\n\n40\.\.\. Kb3 \*\n$/);
});

test('對手斷線太久：宣告勝利或和棋結束，也能重播', () => {
  const g = new Game();
  play(g, 'e2e4');
  assert.deepEqual(g.abandon('b', 'win'), { type: 'ABANDON', ply: 1, outcome: 'win', by: 'b' });
  assert.deepEqual(g.result, { winner: 'b', reason: 'abandon' });
  assert.equal(g.move('e7e5'), null, '結束了');
  assert.match(g.pgn(), /\n\n1\. e4 0-1\n$/);

  const d = new Game();
  assert.ok(d.abandon('w', 'draw'));
  assert.deepEqual(d.result, { winner: null, reason: 'abandon' });
  assert.deepEqual(new Game({ events: g.events }).result, g.result);
  for (const bad of [
    { type: 'ABANDON', ply: 0, outcome: 'lose', by: 'w' },
    { type: 'ABANDON', ply: 1, outcome: 'win', by: 'w' },
    { type: 'ABANDON', ply: 0, outcome: 'win', by: 'x' },
  ]) assert.equal(new Game().apply(bad), false, JSON.stringify(bad));
});

const ev = (type, ply, by, extra = {}) => ({ type, ply, by, ...extra });
const mv = (ply, uci) => ev('MOVE', ply, ply % 2 ? 'w' : 'b', { uci, clock: null });

test('比較事件：缺的欄位當作 null，順序不同也算一樣', () => {
  assert.ok(sameEvent(mv(1, 'e2e4'), { by: 'w', uci: 'e2e4', ply: 1, type: 'MOVE' }));
  assert.ok(!sameEvent(mv(1, 'e2e4'), mv(1, 'd2d4')));
  assert.ok(!sameEvent(mv(1, 'e2e4'), null));
  assert.ok(sameLog([mv(1, 'e2e4')], [mv(1, 'e2e4')]));
  assert.ok(!sameLog([mv(1, 'e2e4')], [mv(1, 'e2e4'), mv(2, 'e7e5')]));
});

test('合併紀錄：一份是另一份的開頭，採用比較長的那份', () => {
  const short = [mv(1, 'e2e4')];
  const long = [mv(1, 'e2e4'), mv(2, 'e7e5')];
  assert.deepEqual(mergeLogs(short, long), long);
  assert.deepEqual(mergeLogs(long, short), long);
  assert.deepEqual(mergeLogs([], long), long);
  assert.deepEqual(mergeLogs(long, long), long);
  assert.notEqual(mergeLogs(long, short), long, '回傳新的陣列');
});

test('合併紀錄：分岔時 ply 小的優先，一樣就以房主的為準', () => {
  const base = [mv(1, 'e2e4'), mv(2, 'e7e5')];
  // 我投降（ply 2）的同時對方走了一步（ply 3）→ 投降優先
  const resign = [...base, ev('RESIGN', 2, 'b')];
  const move = [...base, mv(3, 'g1f3')];
  assert.deepEqual(mergeLogs(move, resign), resign, '加入者的投降 ply 比較小');
  assert.deepEqual(mergeLogs(resign, move), resign, '房主的投降 ply 比較小');
  // 同意悔棋（退回 ply 1）對上走子（ply 3）→ 悔棋優先
  const undo = [...base, ev('ACCEPT_UNDO', 1, 'w')];
  assert.deepEqual(mergeLogs(move, undo), undo);
  // 雙方同時投降（ply 一樣）→ 房主的
  const hostResign = [...base, ev('RESIGN', 2, 'w')];
  assert.deepEqual(mergeLogs(hostResign, resign), hostResign);
  assert.deepEqual(mergeLogs(resign, hostResign), resign, '這時候 resign 是房主的');
  // 勝出那方的整份紀錄：輸的一方分岔之後的事件全部作廢
  const longer = [...move, mv(4, 'b8c6'), mv(5, 'f1c4')];
  assert.deepEqual(mergeLogs(longer, resign), resign);
});
