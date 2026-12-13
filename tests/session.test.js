import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session, CHAT_LIMIT } from '../js/session.js';
import { PROTO, MAX_CHAT_LENGTH, parseMessage } from '../js/protocol.js';

/**
 * 假的網路：訊息先排進佇列，flush() 時才依序送到，送之前跟真的一樣經過 JSON 和 parseMessage。
 * 一端關掉時，先前已經送出的訊息還是會送到，之後對方才知道斷線。
 */
function network() {
  const queue = [];
  const flush = () => { while (queue.length) queue.shift()(); };
  const step = () => { if (queue.length) queue.shift()(); };   // 只送到一則
  function pair() {
    const ends = [0, 1].map(() => ({ open: true, onMessage: () => {}, onClose: () => {}, sent: [] }));
    const make = (me, other) => ({
      sent: me.sent,
      get open() { return me.open; },
      send(msg) {
        if (!me.open) return;
        me.sent.push(msg);
        const raw = JSON.stringify(msg);
        queue.push(() => {
          const parsed = parseMessage(raw);
          if (other.open && parsed) other.onMessage(parsed);
        });
      },
      close() {
        if (me.open) {
          me.open = false;
          queue.push(() => {
            if (!other.open) return;
            other.open = false;
            other.onClose();
          });
        }
        return Promise.resolve();
      },
      onMessage(fn) { me.onMessage = fn; },
      onClose(fn) { me.onClose = fn; },
    });
    return [make(ends[0], ends[1]), make(ends[1], ends[0])];
  }
  return { pair, flush, step };
}

const fixed = value => n => new Uint8Array(n).fill(value);
/** 每次給不一樣的亂數，再來一局的 gameId 才會不同 */
const counting = () => { let i = 0; return n => Uint8Array.from({ length: n }, () => i++ & 255); };

/** 房主和加入者連好、開好局 */
function setup({ color = 'w', rand = fixed(1) } = {}) {
  const net = network();
  const host = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', color, randomBytes: rand });
  const guest = new Session({ role: 'guest', peerId: 'guest-1' });
  const [hostEnd, guestEnd] = net.pair();
  host.attach(hostEnd);
  guest.attach(guestEnd);
  net.flush();
  return { net, host, guest, hostEnd, guestEnd };
}

test('互換 HELLO 之後，房主送 GAME_START 開局', () => {
  const { host, guest, hostEnd } = setup({ color: 'w' });
  assert.equal(host.status, 'playing');
  assert.equal(guest.status, 'playing');
  assert.equal(host.myColor, 'w');
  assert.equal(guest.myColor, 'b');
  assert.equal(guest.gameId, host.gameId);
  assert.equal(guest.token, host.token);
  assert.match(host.token, /^[0-9a-f]{32}$/);
  assert.equal(guest.peerPeerId, 'p2pchess-K7M2QX');
  assert.equal(host.peerPeerId, 'guest-1');
  assert.deepEqual(hostEnd.sent.map(m => m.type), ['HELLO', 'GAME_START']);
  assert.deepEqual(hostEnd.sent[1], { type: 'GAME_START', gameId: host.gameId, color: 'b', timeControl: null, token: host.token });
});

test('房主選「隨機」時由亂數決定顏色', () => {
  assert.equal(setup({ color: 'random', rand: fixed(1) }).guest.myColor, 'w');
  assert.equal(setup({ color: 'random', rand: fixed(0) }).guest.myColor, 'b');
  assert.equal(setup({ color: 'b' }).host.myColor, 'b');
});

test('雙方輪流走，兩邊的棋局一致', () => {
  const { net, host, guest, hostEnd } = setup();
  assert.equal(host.canMove, true);
  assert.equal(guest.canMove, false);
  assert.equal(guest.move('e7e5'), false, '還沒輪到黑方');
  assert.equal(host.move('e2e4'), true);
  assert.deepEqual(hostEnd.sent.at(-1), { type: 'MOVE', v: 1, ply: 1, uci: 'e2e4', clock: null });
  assert.equal(host.canMove, false);
  net.flush();
  assert.equal(guest.canMove, true);
  assert.equal(guest.move('e7e5'), true);
  net.flush();
  assert.equal(host.game.fen, guest.game.fen);
  assert.deepEqual(host.game.history(), ['e4', 'e5']);
  assert.deepEqual(guest.game.events, host.game.events);
});

test('不合法的走法不送出', () => {
  const { host, hostEnd } = setup();
  const before = hostEnd.sent.length;
  assert.equal(host.move('e2e5'), false);
  assert.equal(hostEnd.sent.length, before);
});

test('重複收到同一個事件會忽略', () => {
  const { net, host, guest, hostEnd } = setup();
  host.move('e2e4');
  hostEnd.send(hostEnd.sent.at(-1));
  net.flush();
  assert.equal(guest.status, 'playing');
  assert.equal(guest.game.v, 1);
});

test('對方送來不合法的棋步、漏了編號、同一個編號卻不一樣：都算不同步', () => {
  const cases = [
    { type: 'MOVE', v: 1, ply: 1, uci: 'e2e5', clock: null },   // 不合法
    { type: 'MOVE', v: 2, ply: 1, uci: 'e2e4', clock: null },   // 編號跳號
    { type: 'MOVE', v: 1, ply: 1, uci: 'g1f3', clock: null },   // 跟本地第 1 個事件不同（見下面先走了 e4）
  ];
  for (const [i, msg] of cases.entries()) {
    const { net, host, guest, hostEnd } = setup();
    if (i === 2) {
      host.move('e2e4');
      net.flush();
    }
    hostEnd.send(msg);
    net.flush();
    assert.equal(guest.status, 'error', JSON.stringify(msg));
    assert.equal(guest.error, 'desync');
    assert.equal(host.status, 'disconnected', '不同步的一方會斷線');
  }
});

test('不是輪到的那方送棋步也算不同步', () => {
  const { net, host, guestEnd } = setup();
  guestEnd.send({ type: 'MOVE', v: 1, ply: 1, uci: 'e7e5', clock: null });
  net.flush();
  assert.equal(host.error, 'desync');
});

test('已經有加入者，第三人連進來會收到 ROOM_FULL，原本的對局不受影響', () => {
  const { net, host, guest } = setup();
  const third = new Session({ role: 'guest', peerId: 'guest-2' });
  const [hostEnd2, thirdEnd] = net.pair();
  host.attach(hostEnd2);
  third.attach(thirdEnd);
  net.flush();
  assert.equal(third.status, 'error');
  assert.equal(third.error, 'room-full');
  assert.equal(host.status, 'playing');
  assert.equal(host.move('e2e4'), true);
  net.flush();
  assert.deepEqual(guest.game.history(), ['e4']);
});

test('加入者斷線之後，沒有 token 的連線一樣收到 ROOM_FULL', () => {
  const { net, host, guestEnd } = setup();
  guestEnd.close();
  net.flush();
  assert.equal(host.status, 'disconnected');
  const again = new Session({ role: 'guest', peerId: 'guest-1b' });
  const [hostEnd2, againEnd] = net.pair();
  host.attach(hostEnd2);
  again.attach(againEnd);
  net.flush();
  assert.equal(again.error, 'room-full');
});

test('房主在等人時，第一則不是 HELLO 的連線會被斷開，不影響之後的人加入', () => {
  const net = network();
  const host = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', color: 'w' });
  const [badHost, badRemote] = net.pair();
  host.attach(badHost);
  badRemote.send({ type: 'MOVE', v: 1, ply: 1, uci: 'e2e4', clock: null });
  net.flush();
  assert.equal(badRemote.open, false);
  assert.equal(host.status, 'waiting');
  const guest = new Session({ role: 'guest', peerId: 'guest-1' });
  const [hostEnd, guestEnd] = net.pair();
  host.attach(hostEnd);
  guest.attach(guestEnd);
  net.flush();
  assert.equal(guest.status, 'playing');
});

/** 用指定的協定版本連一場 */
function versions(hostProto, guestProto) {
  const net = network();
  const host = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', proto: hostProto });
  const guest = new Session({ role: 'guest', peerId: 'guest-1', proto: guestProto });
  const [a, b] = net.pair();
  host.attach(a);
  guest.attach(b);
  net.flush();
  return { host, guest };
}

test('版本不同：房主比較舊，房主提示重新整理，加入者顯示房主版本舊', () => {
  const { host, guest } = versions(PROTO, PROTO + 1);
  assert.equal(host.error, 'old-version');
  assert.equal(guest.error, 'peer-old-version');
});

test('版本不同：加入者比較舊，加入者提示重新整理，房主繼續等人', () => {
  const { host, guest } = versions(PROTO + 1, PROTO);
  assert.equal(guest.error, 'old-version');
  assert.equal(host.status, 'waiting');
});

test('要求和棋：輪到的一方送 CLAIM_DRAW，雙方都和棋', () => {
  const { net, host, guest } = setup();
  const dance = [[host, 'g1f3'], [guest, 'g8f6'], [host, 'f3g1'], [guest, 'f6g8']];
  for (let round = 0; round < 2; round++) {
    for (const [side, uci] of dance) {
      assert.equal(side.move(uci), true, uci);
      net.flush();
    }
  }
  assert.equal(guest.claimDraw(), false, '還沒輪到黑方');
  assert.equal(host.claimDraw(), true);
  net.flush();
  assert.deepEqual(guest.game.result, { winner: null, reason: 'threefold' });
  assert.equal(host.canMove, false);
});

test('對局中離開視同投降：先送 RESIGN 再送 LEAVE', async () => {
  const { net, host, guest, guestEnd } = setup();
  host.move('e2e4');
  net.flush();
  const leaving = guest.leave();
  assert.deepEqual(guestEnd.sent.slice(-2).map(m => m.type), ['RESIGN', 'LEAVE']);
  assert.equal(guest.status, 'closed');
  net.flush();
  await leaving;
  assert.deepEqual(host.game.result, { winner: 'w', reason: 'resign' });
  assert.equal(host.status, 'left');
});

test('棋局結束後離開，只送 LEAVE', () => {
  const { net, host, guest, guestEnd } = setup();
  for (const [side, uci] of [[host, 'f2f3'], [guest, 'e7e5'], [host, 'g2g4'], [guest, 'd8h4']]) {
    side.move(uci);
    net.flush();
  }
  assert.deepEqual(host.game.result, { winner: 'b', reason: 'checkmate' });
  guest.leave();
  assert.deepEqual(guestEnd.sent.at(-1), { type: 'LEAVE' });
  assert.equal(guestEnd.sent.filter(m => m.type === 'RESIGN').length, 0);
  net.flush();
  assert.equal(host.status, 'left');
});

test('對局中連線斷了：狀態變成 disconnected，不能再走', () => {
  const { net, host, guestEnd } = setup();
  guestEnd.close();
  net.flush();
  assert.equal(host.status, 'disconnected');
  assert.equal(host.canMove, false);
  assert.equal(host.move('e2e4'), false);
});

test('加入者還沒等到 GAME_START 就斷線：顯示連線中斷', () => {
  const net = network();
  const guest = new Session({ role: 'guest', peerId: 'guest-1' });
  const [hostEnd, guestEnd] = net.pair();
  guest.attach(guestEnd);
  hostEnd.close();
  net.flush();
  assert.equal(guest.status, 'error');
  assert.equal(guest.error, 'closed');
});

test('房主還在等人時離開：關掉所有連線', async () => {
  const net = network();
  const host = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX' });
  const [pending] = net.pair();
  host.attach(pending);
  await host.leave();
  assert.equal(host.status, 'closed');
  assert.equal(pending.open, false);
});

test('onChange 在狀態改變時呼叫', () => {
  const net = network();
  const seen = [];
  const host = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', color: 'w', onChange: s => seen.push(s.status) });
  const guest = new Session({ role: 'guest', peerId: 'guest-1' });
  const [a, b] = net.pair();
  host.attach(a);
  guest.attach(b);
  net.flush();
  host.move('e2e4');
  assert.deepEqual(seen, ['playing', 'playing']);
});

/** 輪流走：輪到誰就由誰走，每步都送到對方 */
function play({ net, host, guest }, ...ucis) {
  for (const u of ucis) {
    assert.ok((host.canMove ? host : guest).move(u), `走不了 ${u}`);
    net.flush();
  }
}

const NONE = { me: false, peer: false };

test('提和：對方同意就和棋，同意和棋是事件', () => {
  const t = setup();
  const { net, host, guest, hostEnd, guestEnd } = t;
  play(t, 'e2e4');
  assert.equal(guest.canOfferDraw, true);
  assert.equal(guest.offerDraw(), true);
  assert.deepEqual(guestEnd.sent.at(-1), { type: 'OFFER_DRAW', ply: 1 });
  assert.deepEqual(guest.requests.draw, { me: true, peer: false });
  assert.equal(guest.canOfferDraw, false, '已經提了');
  net.flush();
  assert.deepEqual(host.requests.draw, { me: false, peer: true });
  assert.equal(host.canOfferDraw, false, '要先回應對方的提和');
  assert.equal(host.acceptDraw(), true);
  assert.deepEqual(hostEnd.sent.at(-1), { type: 'ACCEPT_DRAW', v: 2, ply: 1 });
  net.flush();
  for (const s of [host, guest]) {
    assert.deepEqual(s.game.result, { winner: null, reason: 'agreement' });
    assert.deepEqual(s.requests.draw, NONE);
  }
  assert.deepEqual(guest.game.events, host.game.events);
});

test('提和被拒絕：提和方看到提示，棋局有新的事件之前不能再提', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4');
  guest.offerDraw();
  net.flush();
  assert.equal(host.declineDraw(), true);
  assert.deepEqual(host.requests.draw, NONE);
  net.flush();
  assert.equal(guest.notice, 'draw-declined');
  assert.deepEqual(guest.requests.draw, NONE);
  assert.equal(guest.canOfferDraw, false, '同一個局面不能馬上再提');
  assert.equal(guest.offerDraw(), false);
  play(t, 'e7e5');
  assert.equal(guest.notice, null, '有新的事件，提示就清掉');
  assert.equal(guest.canOfferDraw, true);
});

test('提和：被提和的一方走子就失效，提和方自己走子不影響', () => {
  const t = setup();
  const { host, guest } = t;
  assert.equal(host.offerDraw(), true, '白方提和後再走');
  play(t, 'e2e4');
  assert.equal(host.requests.draw.me, true, '提和方自己走子，提和還在');
  assert.equal(guest.requests.draw.peer, true);
  play(t, 'e7e5');                                    // 黑方不理、直接走：等於拒絕
  assert.deepEqual(host.requests.draw, NONE);
  assert.deepEqual(guest.requests.draw, NONE);
  assert.equal(host.notice, null, '走子失效不算拒絕，沒有提示');
  assert.equal(host.canOfferDraw, true);
});

test('提和：對方提和時自己按提和，就是同意', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4');
  guest.offerDraw();
  net.flush();
  assert.equal(host.offerDraw(), true);
  net.flush();
  assert.deepEqual(guest.game.result, { winner: null, reason: 'agreement' });
});

test('雙方同時提和：房主直接同意，加入者等著收，兩邊的紀錄一樣', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4');
  host.offerDraw();
  guest.offerDraw();                                  // 兩則提和在路上交錯
  net.step();                                         // 加入者先收到房主的提和
  assert.deepEqual(guest.requests.draw, { me: true, peer: true });
  assert.equal(guest.acceptDraw(), false, '加入者要等房主的 ACCEPT_DRAW，自己同意的話兩個事件會撞在一起');
  net.flush();
  for (const s of [host, guest]) assert.deepEqual(s.game.result, { winner: null, reason: 'agreement' });
  assert.deepEqual(guest.game.events, host.game.events);
  assert.equal(host.game.events.at(-1).by, host.myColor, '用的是房主的 ACCEPT_DRAW');
});

test('沒有提和卻收到同意和棋：不同步', () => {
  const t = setup();
  const { net, host, guestEnd } = t;
  play(t, 'e2e4');
  guestEnd.send({ type: 'ACCEPT_DRAW', v: 2, ply: 1 });   // 繞過 session 直接送
  net.flush();
  assert.equal(host.status, 'error');
  assert.equal(host.error, 'desync');
});

test('對方被拒絕後馬上又提和：收到的一方也會擋下來', () => {
  const t = setup();
  const { net, host, guest, guestEnd } = t;
  play(t, 'e2e4');
  guest.offerDraw();
  net.flush();
  host.declineDraw();
  net.flush();
  guestEnd.send({ type: 'OFFER_DRAW', ply: 1 });          // 繞過自己這邊的限制直接送
  net.flush();
  assert.deepEqual(host.requests.draw, NONE);
});

test('悔棋：對方同意就退回，要求的一方看到提示', () => {
  const t = setup();
  const { net, host, guest, hostEnd } = t;
  assert.equal(host.canRequestUndo, false, '還沒走過');
  play(t, 'e2e4');
  assert.equal(guest.canRequestUndo, false, '黑方還沒走過');
  assert.equal(host.requestUndo(), true);
  assert.deepEqual(hostEnd.sent.at(-1), { type: 'REQUEST_UNDO', ply: 1 });
  assert.equal(host.canRequestUndo, false, '已經要求了');
  net.flush();
  assert.deepEqual(guest.requests.undo, { me: false, peer: true });
  assert.equal(guest.undoSteps, 1, '輪到黑方時白方要求：收回 1 步');
  assert.equal(guest.acceptUndo(), true);
  net.flush();
  for (const s of [host, guest]) {
    assert.equal(s.game.ply, 0);
    assert.deepEqual(s.requests.undo, NONE);
  }
  assert.deepEqual(guest.game.events, host.game.events);
  assert.equal(host.notice, 'undo-accepted');
  assert.equal(guest.notice, null);
  assert.equal(host.canMove, true, '退回後輪到白方重走');
});

test('悔棋：輪到自己時要求，連對方剛走的那步一起退', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5');
  host.requestUndo();
  net.flush();
  assert.equal(guest.undoSteps, 2);
  guest.acceptUndo();
  net.flush();
  assert.equal(host.game.ply, 0);
  assert.equal(guest.game.ply, 0);
  assert.equal(host.game.v, 3);
});

test('悔棋被拒絕後不能馬上再要求；有人走子，請求就失效', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4');
  host.requestUndo();
  net.flush();
  assert.equal(guest.declineUndo(), true);
  net.flush();
  assert.equal(host.notice, 'undo-declined');
  assert.equal(host.canRequestUndo, false);
  play(t, 'e7e5');
  assert.equal(host.canRequestUndo, true, '有新的事件之後可以再要求');
  assert.equal(guest.requestUndo(), true);
  net.flush();
  assert.equal(host.requests.undo.peer, true);
  play(t, 'g1f3');                                    // 白方不理、直接走
  assert.deepEqual(host.requests.undo, NONE);
  assert.deepEqual(guest.requests.undo, NONE);
});

test('雙方同時要求悔棋：留下房主的請求，加入者取消自己的', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5');
  host.requestUndo();                                 // 輪到白方：退 2 步
  guest.requestUndo();                                // 黑方：退 1 步
  net.flush();
  assert.deepEqual(host.requests.undo, { me: true, peer: false });
  assert.deepEqual(guest.requests.undo, { me: false, peer: true });
  assert.equal(guest.undoSteps, 2);
  guest.acceptUndo();
  net.flush();
  assert.equal(host.game.ply, 0);
  assert.deepEqual(guest.game.events, host.game.events);
});

test('過期的請求直接忽略：對方還沒收到就已經走了', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4');
  host.offerDraw();
  host.requestUndo();
  guest.move('e7e5');                                 // 黑方還沒收到提和、悔棋就走了
  net.flush();
  for (const s of [host, guest]) {
    assert.deepEqual(s.requests.draw, NONE);
    assert.deepEqual(s.requests.undo, NONE);
  }
  assert.equal(host.game.ply, 2);
  assert.equal(host.status, 'playing');
});

test('投降：不必輪到自己，雙方都看到結果', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4');
  assert.equal(host.resign(), true, '輪到黑方時白方也能投降');
  net.flush();
  for (const s of [host, guest]) assert.deepEqual(s.game.result, { winner: 'b', reason: 'resign' });
  assert.equal(host.canResign, false);
  assert.equal(host.resign(), false);
  assert.equal(guest.canOfferDraw, false, '結束後不能提和');
});

test('再來一局：一方提出、另一方同意後由房主開新局，顏色互換、聊天留著', () => {
  const t = setup({ rand: counting() });
  const { net, host, guest, hostEnd } = t;
  guest.sendChat('再一局？');
  net.flush();
  assert.equal(host.canRematch, false, '還沒結束');
  host.resign();
  net.flush();
  const oldGameId = host.gameId;
  assert.equal(guest.rematch(), true);
  net.flush();
  assert.deepEqual(host.requests.rematch, { me: false, peer: true });
  assert.deepEqual(guest.requests.rematch, { me: true, peer: false });
  assert.equal(guest.canRematch, false, '已經提了');
  assert.equal(host.rematch(), true, '對方提了，按下去就是同意');
  assert.equal(hostEnd.sent.at(-1).type, 'GAME_START', '房主同意時直接開局，不必送 REMATCH_ACCEPT');
  net.flush();
  for (const s of [host, guest]) {
    assert.equal(s.status, 'playing');
    assert.equal(s.game.v, 0);
    assert.deepEqual(s.requests.rematch, NONE);
    assert.equal(s.chat.length, 1, '聊天留著');
  }
  assert.equal(host.myColor, 'b');
  assert.equal(guest.myColor, 'w');
  assert.notEqual(host.gameId, oldGameId);
  assert.equal(guest.gameId, host.gameId);
  assert.equal(guest.token, host.token, 'token 整個房間都一樣');
  assert.equal(guest.canMove, true, '換加入者執白先走');
});

test('再來一局：房主先提、加入者同意', () => {
  const t = setup({ rand: counting() });
  const { net, host, guest, guestEnd } = t;
  host.resign();
  net.flush();
  host.rematch();
  net.flush();
  assert.equal(guest.rematch(), true);
  assert.equal(guestEnd.sent.at(-1).type, 'REMATCH_ACCEPT');
  net.flush();
  assert.equal(guest.game.v, 0);
  assert.equal(guest.myColor, 'w');
});

test('再來一局：雙方同時提出，房主直接開新局', () => {
  const t = setup({ rand: counting() });
  const { net, host, guest } = t;
  host.resign();
  net.flush();
  host.rematch();
  guest.rematch();
  net.flush();
  assert.equal(host.game.v, 0);
  assert.equal(guest.game.v, 0);
  assert.equal(guest.gameId, host.gameId);
  assert.equal(host.myColor, 'b');
  assert.equal(guest.myColor, 'w');
});

test('加入者沒有同意再來一局就收到 GAME_START：協定錯誤', () => {
  const t = setup({ rand: counting() });
  const { net, host, guest, hostEnd } = t;
  host.resign();
  net.flush();
  hostEnd.send({ type: 'GAME_START', gameId: 'ab'.repeat(8), color: 'w', timeControl: null, token: host.token });
  net.flush();
  assert.equal(guest.status, 'error');
  assert.equal(guest.error, 'protocol');
});

test('對手離開後不能再來一局，請求也都取消', () => {
  const t = setup();
  const { net, host, guest } = t;
  host.resign();
  net.flush();
  guest.rematch();
  net.flush();
  assert.equal(host.requests.rematch.peer, true);
  guest.leave();
  net.flush();
  assert.equal(host.status, 'left');
  assert.equal(host.canRematch, false);
  assert.deepEqual(host.requests.rematch, NONE);
});

test('斷線時所有請求取消', () => {
  const t = setup();
  const { net, host, guest, guestEnd } = t;
  play(t, 'e2e4');
  guest.offerDraw();
  net.flush();
  assert.equal(host.requests.draw.peer, true);
  guestEnd.close();
  net.flush();
  assert.equal(host.status, 'disconnected');
  assert.deepEqual(host.requests.draw, NONE);
  assert.equal(host.canOfferDraw, false);
  assert.equal(host.canChat, false);
});

test('聊天：文字和表情兩邊都看得到，記下是誰、執哪一色送的', () => {
  const t = setup();
  const { net, host, guest, hostEnd } = t;
  assert.equal(host.sendChat('  你好 <b>  '), true);
  assert.deepEqual(hostEnd.sent.at(-1), { type: 'CHAT', text: '你好 <b>' });
  assert.equal(guest.sendEmote('love'), true);
  net.flush();
  const strip = list => list.map(({ id, ...m }) => m);
  assert.deepEqual(strip(host.chat), [
    { from: 'me', color: 'w', text: '你好 <b>' },
    { from: 'peer', color: 'b', emote: 'love' },
  ]);
  assert.deepEqual(strip(guest.chat), [
    { from: 'me', color: 'b', emote: 'love' },
    { from: 'peer', color: 'w', text: '你好 <b>' },
  ]);
  const ids = host.chat.map(m => m.id);
  assert.ok(ids[1] > ids[0], 'id 遞增，畫面用來找新的訊息');
});

test('聊天：空白、太長、不認得的表情都不送；斷線後不能聊，紀錄還在', () => {
  const t = setup();
  const { net, host, hostEnd, guestEnd } = t;
  const before = hostEnd.sent.length;
  assert.equal(host.sendChat('   '), false);
  assert.equal(host.sendChat('喵'.repeat(MAX_CHAT_LENGTH + 1)), false);
  assert.equal(host.sendEmote('dance'), false);
  assert.equal(hostEnd.sent.length, before);
  assert.equal(host.sendChat('喵'.repeat(MAX_CHAT_LENGTH)), true);
  guestEnd.close();
  net.flush();
  assert.equal(host.sendChat('還在嗎'), false);
  assert.equal(host.chat.length, 1);
});

test(`聊天紀錄最多留 ${CHAT_LIMIT} 則`, () => {
  const { host } = setup();
  for (let i = 0; i < CHAT_LIMIT + 5; i++) host.sendChat(`#${i}`);
  assert.equal(host.chat.length, CHAT_LIMIT);
  assert.equal(host.chat[0].text, '#5');
});
