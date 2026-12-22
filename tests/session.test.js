import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session, CHAT_LIMIT, ABANDON_MS } from '../js/session.js';
import { MAX_GAP_MS } from '../js/clock.js';
import { PROTO, MAX_CHAT_LENGTH, parseMessage } from '../js/protocol.js';
import { DEFAULT_LOOK } from '../js/look.js';

/**
 * 假的網路：訊息先排進佇列，flush() 時才依序送到，送之前跟真的一樣經過 JSON 和 parseMessage。
 * 一端關掉時，先前已經送出的訊息還是會送到，之後對方才知道斷線。
 * cut() 模擬網路斷掉：兩端都會收到斷線通知，還在路上的訊息都不見。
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
      cut() {
        for (const end of [me, other].filter(e => e.open)) {
          end.open = false;
          queue.push(() => end.onClose());
        }
      },
    });
    return [make(ends[0], ends[1]), make(ends[1], ends[0])];
  }
  return { pair, flush, step };
}

const fixed = value => n => new Uint8Array(n).fill(value);
/** 每次給不一樣的亂數，再來一局的 gameId 才會不同 */
const counting = () => { let i = 0; return n => Uint8Array.from({ length: n }, () => i++ & 255); };

/** 房主和加入者連好、開好局 */
function setup({ color = 'w', rand = fixed(1), now, timeControl = null, variant, looks = [] } = {}) {
  const net = network();
  const host = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', color, timeControl, variant, look: looks[0], randomBytes: rand, now });
  const guest = new Session({ role: 'guest', peerId: 'guest-1', look: looks[1], now });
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
  assert.deepEqual(hostEnd.sent[1], { type: 'GAME_START', gameId: host.gameId, color: 'b', timeControl: null, variant: 'standard', token: host.token });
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

test('收到對不上的事件（不合法、跳號、同一個編號內容不同）：雙方交換 SYNC，以實際的紀錄為準', () => {
  const cases = [
    { type: 'MOVE', v: 1, ply: 1, uci: 'e2e5', clock: null },   // 不合法
    { type: 'MOVE', v: 2, ply: 1, uci: 'e2e4', clock: null },   // 編號跳號
    { type: 'MOVE', v: 1, ply: 1, uci: 'g1f3', clock: null },   // 跟本地第 1 個事件不同（見下面先走了 e4）
  ];
  for (const [i, msg] of cases.entries()) {
    const { net, host, guest, hostEnd, guestEnd } = setup();
    if (i === 2) {
      host.move('e2e4');
      net.flush();
    }
    hostEnd.send(msg);   // 繞過 session 直接送：房主自己的紀錄裡沒有這個事件
    net.flush();
    assert.equal(guestEnd.sent.at(-1).type, 'SYNC', JSON.stringify(msg));
    assert.equal(hostEnd.sent.at(-1).type, 'SYNC', '房主收到 SYNC 時還沒送過，先回送一份');
    for (const s of [host, guest]) {
      assert.equal(s.status, 'playing');
      assert.equal(s.syncing, false);
    }
    assert.deepEqual(guest.game.history(), i === 2 ? ['e4'] : []);
    assert.deepEqual(guest.game.events, host.game.events);
  }
});

test('同步中操作鎖住，收到的事件一律忽略', () => {
  const t = setup();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4');
  hostEnd.send({ type: 'MOVE', v: 5, ply: 2, uci: 'e7e5', clock: null });
  net.step();   // 加入者收到跳號的事件，送出 SYNC
  assert.equal(guest.syncing, true);
  assert.equal(guest.canMove, false);
  assert.equal(guest.move('e7e5'), false);
  assert.equal(guest.canOfferDraw, false);
  assert.equal(guest.canChat, true, '聊天不受影響');
  hostEnd.send({ type: 'MOVE', v: 2, ply: 2, uci: 'd7d5', clock: null });
  net.flush();
  assert.equal(guest.syncing, false);
  assert.deepEqual(guest.game.history(), ['e4'], '同步時收到的事件不算');
  assert.equal(guest.canMove, true);
  assert.equal(host.game.v, guest.game.v);
});

test('不是輪到的那方送棋步：同步之後作廢', () => {
  const { net, host, guest, guestEnd } = setup();
  guestEnd.send({ type: 'MOVE', v: 1, ply: 1, uci: 'e7e5', clock: null });
  net.flush();
  assert.equal(host.status, 'playing');
  assert.equal(host.game.v, 0);
  assert.equal(guest.game.v, 0);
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

test('沒有提和卻收到同意和棋：兩邊對不上，同步之後以實際的紀錄為準', () => {
  const t = setup();
  const { net, host, guest, guestEnd } = t;
  play(t, 'e2e4');
  guestEnd.send({ type: 'ACCEPT_DRAW', v: 2, ply: 1 });   // 繞過 session 直接送：加入者自己的紀錄裡沒有
  net.flush();
  assert.equal(host.status, 'playing');
  assert.equal(host.game.over, false);
  assert.deepEqual(host.game.events, guest.game.events);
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
  hostEnd.send({ type: 'GAME_START', gameId: 'ab'.repeat(8), color: 'w', timeControl: null, variant: 'standard', token: host.token });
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

/* ─── 重連與同步（里程碑 4） ─── */

/** 把房主和加入者用一條新的連線接起來（加入者重連） */
function reconnect(net, host, guest, peerId = 'guest-2') {
  const [hostEnd, guestEnd] = net.pair();
  host.attach(hostEnd);
  guest.attach(guestEnd, peerId);
  net.flush();
  return { hostEnd, guestEnd };
}

test('網路斷掉後加入者重新連上：HELLO 帶 token，交換 SYNC 之後繼續下', () => {
  const t = setup();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4', 'e7e5');
  hostEnd.cut();
  net.flush();
  assert.equal(host.status, 'disconnected');
  assert.equal(guest.status, 'disconnected');
  assert.equal(guest.linked, false);
  const again = reconnect(net, host, guest);
  assert.deepEqual(again.guestEnd.sent[0], { type: 'HELLO', proto: PROTO, app: again.guestEnd.sent[0].app, peerId: 'guest-2', look: DEFAULT_LOOK, gameId: host.gameId, token: host.token });
  assert.deepEqual(again.hostEnd.sent.map(m => m.type), ['HELLO', 'SYNC']);
  assert.deepEqual(again.guestEnd.sent.map(m => m.type), ['HELLO', 'SYNC']);
  for (const s of [host, guest]) {
    assert.equal(s.status, 'playing');
    assert.equal(s.notice, 'reconnected');
    assert.equal(s.disconnectedAt, null);
  }
  assert.equal(host.peerPeerId, 'guest-2');
  play({ net, host, guest }, 'g1f3');
  assert.deepEqual(guest.game.history(), ['e4', 'e5', 'Nf3']);
  assert.equal(host.notice, null, '下一個事件就清掉提示');
});

test('斷線前送出、對方沒收到的棋步：重連後補上', () => {
  const t = setup();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4');
  guest.move('e7e5');
  hostEnd.cut();   // 加入者的 e5 還在路上就斷了
  net.flush();
  assert.deepEqual(host.game.history(), ['e4']);
  reconnect(net, host, guest);
  assert.deepEqual(host.game.history(), ['e4', 'e5']);
  assert.equal(host.notice, 'resynced', '房主的棋局有變動');
  assert.equal(guest.notice, 'reconnected');
  assert.equal(host.canMove, true);
});

test('交錯：同意悔棋的同時對方走了一步 → 悔棋優先（ply 比較小）', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5');
  assert.ok(host.requestUndo(), '輪到自己時要求：退兩步');
  net.flush();
  assert.ok(guest.acceptUndo());
  assert.ok(host.move('g1f3'), '要求悔棋之後還是可以走（走了請求就失效）');
  net.flush();
  for (const s of [host, guest]) {
    assert.equal(s.status, 'playing');
    assert.deepEqual(s.game.history(), []);
  }
  assert.deepEqual(host.game.events, guest.game.events);
  assert.equal(host.notice, 'resynced', '房主的 Nf3 作廢了');
});

test('交錯：投降的同時對方走了一步 → 投降優先；雙方同時投降 → 以房主的為準', () => {
  {
    const t = setup();
    const { net, host, guest } = t;
    play(t, 'e2e4', 'e7e5');
    guest.resign();
    host.move('g1f3');
    net.flush();
    assert.deepEqual(host.game.result, { winner: 'w', reason: 'resign' });
    assert.deepEqual(host.game.events, guest.game.events);
    assert.deepEqual(host.game.history(), ['e4', 'e5']);
  }
  {
    const t = setup();
    const { net, host, guest } = t;
    play(t, 'e2e4');
    guest.resign();
    host.resign();
    net.flush();
    assert.deepEqual(guest.game.result, { winner: 'b', reason: 'resign' }, '房主（白方）的投降');
    assert.deepEqual(host.game.events, guest.game.events);
  }
});

test('合併後的紀錄不合法：棋局不一致', () => {
  const { net, host, guestEnd } = setup();
  guestEnd.send({ type: 'SYNC', gameId: host.gameId, events: [{ type: 'MOVE', ply: 1, uci: 'e2e5', clock: null, by: 'w' }], clock: null });
  net.flush();
  assert.equal(host.status, 'error');
  assert.equal(host.error, 'desync');
});

test('加入者重新整理（從存檔恢復）：舊的連線還沒斷，房主換成新的那條', () => {
  const t = setup();
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5');
  const save = guest.snapshot();
  assert.deepEqual(save, { role: 'guest', gameId: host.gameId, myColor: 'b', token: host.token, timeControl: null, variant: 'standard', events: host.game.events, clocks: null, peerLook: DEFAULT_LOOK });
  const reloaded = new Session({ role: 'guest', peerId: 'guest-9', restore: save });
  assert.equal(reloaded.status, 'disconnected');
  assert.deepEqual(reloaded.game.history(), ['e4', 'e5']);
  assert.equal(reloaded.canMove, false);
  assert.equal(host.status, 'playing', '房主還沒發現舊的連線斷了');
  reconnect(net, host, reloaded, 'guest-9');
  assert.equal(host.status, 'playing');
  assert.equal(reloaded.status, 'playing');
  assert.equal(guest.status, 'disconnected', '舊的那條被房主關掉了');
  play({ net, host, guest: reloaded }, 'g1f3', 'b8c6');
  assert.deepEqual(reloaded.game.history(), host.game.history());
});

test('房主重新整理（從存檔恢復）：加入者重連後繼續', () => {
  const t = setup();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4');
  const reloaded = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', restore: host.snapshot() });
  hostEnd.cut();
  net.flush();
  reconnect(net, reloaded, guest);
  assert.equal(reloaded.status, 'playing');
  assert.equal(reloaded.myColor, 'w');
  assert.equal(guest.status, 'playing');
  play({ net, host: reloaded, guest }, 'e7e5');
  assert.deepEqual(reloaded.game.history(), ['e4', 'e5']);
});

test('重連時沒有 token：房間已滿；token 不對：找不到這盤棋', () => {
  const t = setup();
  const { net, host, guest, hostEnd } = t;
  hostEnd.cut();
  net.flush();
  const third = new Session({ role: 'guest', peerId: 'guest-3' });
  reconnect(net, host, third, 'guest-3');
  assert.equal(third.error, 'room-full');
  const fake = new Session({ role: 'guest', peerId: 'guest-4', restore: { ...guest.snapshot(), token: 'f'.repeat(32) } });
  reconnect(net, host, fake, 'guest-4');
  assert.equal(fake.error, 'gone');
  assert.equal(host.status, 'disconnected', '房主繼續等原本的加入者');
  reconnect(net, host, guest);
  assert.equal(host.status, 'playing');
});

test('房主那邊已經是新的房間（token 不同）：加入者顯示找不到這盤棋', () => {
  const t = setup();
  const { net, guest, hostEnd } = t;
  hostEnd.cut();
  net.flush();
  const fresh = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', color: 'w', randomBytes: fixed(7) });
  reconnect(net, fresh, guest);
  assert.equal(guest.status, 'error');
  assert.equal(guest.error, 'gone');
});

test('房主開了新局、加入者沒收到 GAME_START 就斷線：重連時補送，加入者跟著換到新局', () => {
  const t = setup({ rand: counting() });
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4');
  guest.resign();
  net.flush();
  guest.rematch();
  net.flush();
  const oldGameId = guest.gameId;
  host.rematch();          // 房主同意：直接開新局、送 GAME_START
  hostEnd.cut();           // 加入者還沒收到就斷了
  net.flush();
  assert.equal(guest.gameId, oldGameId);
  assert.ok(host.move('e7e5') === false && host.myColor === 'b', '房主換成黑方，等白方先走');
  const again = reconnect(net, host, guest);
  assert.deepEqual(again.hostEnd.sent.map(m => m.type), ['HELLO', 'GAME_START', 'SYNC']);
  assert.equal(guest.gameId, host.gameId);
  assert.equal(guest.myColor, 'w');
  assert.equal(guest.status, 'playing');
  assert.equal(guest.game.v, 0);
  assert.equal(guest.canMove, true);
  assert.equal(host.status, 'playing');
});

test(`對手斷線超過 ${ABANDON_MS / 60000} 分鐘：可以宣告勝利，對手回來同步時看到結果`, () => {
  let now = 1000;
  const t = setup({ now: () => now });
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4');
  guest.move('e7e5');
  hostEnd.cut();   // 加入者的 e5 沒送到
  net.flush();
  assert.equal(host.disconnectedAt, 1000);
  assert.equal(host.abandonIn, ABANDON_MS);
  assert.equal(host.canAbandon, false);
  assert.equal(host.abandon('win'), false);
  now += ABANDON_MS - 1;
  assert.equal(host.canAbandon, false);
  now += 1;
  assert.equal(host.canAbandon, true);
  assert.equal(host.abandon('win'), true);
  assert.deepEqual(host.game.result, { winner: 'w', reason: 'abandon' });
  assert.equal(host.canAbandon, false, '已經結束了');
  assert.equal(host.abandonIn, null);
  reconnect(net, host, guest);
  assert.deepEqual(guest.game.result, { winner: 'w', reason: 'abandon' }, 'ABANDON 的 ply 比加入者沒送到的 e5 小');
  assert.deepEqual(guest.game.history(), ['e4']);
  assert.equal(guest.notice, 'resynced');
  assert.deepEqual(guest.game.events, host.game.events);
});

test('和棋結束；斷線前已經結束的棋局不能宣告勝利', () => {
  let now = 0;
  {
    const t = setup({ now: () => now });
    t.hostEnd.cut();
    t.net.flush();
    now += ABANDON_MS;
    assert.ok(t.guest.abandon('draw'));
    assert.deepEqual(t.guest.game.result, { winner: null, reason: 'abandon' });
  }
  {
    const t = setup({ now: () => now });
    t.guest.resign();
    t.net.flush();
    t.hostEnd.cut();
    t.net.flush();
    now += ABANDON_MS;
    assert.equal(t.host.canAbandon, false);
  }
});

test('重連途中連線又斷了：回到 disconnected，斷線時間不變', () => {
  let now = 0;
  const t = setup({ now: () => now });
  const { net, host, guest, hostEnd } = t;
  hostEnd.cut();
  net.flush();
  now = 5000;
  const [hostEnd2, guestEnd2] = net.pair();
  host.attach(hostEnd2);
  guest.attach(guestEnd2, 'guest-2');
  net.step();   // 房主的 HELLO 到了，加入者送出 SYNC
  assert.equal(guest.linked, true);
  assert.equal(guest.syncing, true);
  hostEnd2.cut();
  net.flush();
  assert.equal(guest.status, 'disconnected');
  assert.equal(guest.syncing, false);
  assert.equal(guest.linked, false);
  assert.equal(guest.disconnectedAt, 0);
  reconnect(net, host, guest, 'guest-3');
  assert.equal(guest.status, 'playing');
});

test('斷線中離開：不送東西、直接關掉', async () => {
  const { net, host, hostEnd } = setup();
  hostEnd.cut();
  net.flush();
  const before = hostEnd.sent.length;
  await host.leave();
  assert.equal(host.status, 'closed');
  assert.equal(hostEnd.sent.length, before);
});

test('從存檔恢復：紀錄不合法就丟錯；snapshot 開局之後才有', () => {
  assert.equal(new Session({ role: 'host', peerId: 'p2pchess-K7M2QX' }).snapshot(), null);
  assert.throws(() => new Session({
    role: 'guest', peerId: 'g', restore: { gameId: '0123456789abcdef', myColor: 'b', token: 'a'.repeat(32), timeControl: null, events: [{ type: 'MOVE', ply: 1, uci: 'e2e5', clock: null, by: 'w' }] },
  }));
});

/* ─── 棋鐘（里程碑 5） ─── */

const BLITZ = { initial: 180000, increment: 2000 };

/** 有計時的對局。t.now 是雙方共用的時間；wait(ms) 讓時間過去，像真的一樣至少每秒更新一次棋鐘 */
function timed(options = {}) {
  const t = { now: 1000 };
  Object.assign(t, setup({ timeControl: BLITZ, now: () => t.now, ...options }));
  t.wait = ms => {
    for (let left = ms; left > 0; left -= 1000) {
      t.now += Math.min(left, 1000);
      t.host.tick();
      t.guest.tick();
    }
  };
  return t;
}

test('計時：GAME_START 帶時制，雙方各走一步之後才開始跑，走子時帶上剩下的時間', () => {
  const t = timed();
  const { net, host, guest, hostEnd } = t;
  assert.deepEqual(hostEnd.sent[1].timeControl, BLITZ);
  assert.deepEqual(guest.timeControl, BLITZ);
  for (const s of [host, guest]) {
    assert.deepEqual(s.clocks, { w: 180000, b: 180000 });
    assert.equal(s.ticking, null);
  }
  t.wait(5000);
  play(t, 'e2e4');
  assert.deepEqual(hostEnd.sent.at(-1), { type: 'MOVE', v: 1, ply: 1, uci: 'e2e4', clock: 180000 }, '第一步不扣時間也不加秒');
  t.wait(5000);
  play(t, 'e7e5');
  for (const s of [host, guest]) assert.equal(s.ticking, 'w');
  t.wait(7000);
  assert.deepEqual(guest.clocks, { w: 173000, b: 180000 }, '對手那邊照樣估計');
  play(t, 'g1f3');
  assert.deepEqual(hostEnd.sent.at(-1), { type: 'MOVE', v: 3, ply: 3, uci: 'g1f3', clock: 175000 }, '用了 7 秒、加 2 秒');
  for (const s of [host, guest]) {
    assert.deepEqual(s.clocks, { w: 175000, b: 180000 });
    assert.equal(s.ticking, 'b');
  }
  assert.deepEqual(guest.game.events, host.game.events);
});

test('計時：網路延遲不算在任何人頭上，收到棋步時照對方回報的校正', () => {
  const t = timed();
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5');
  t.wait(3000);
  host.move('g1f3');            // 還在路上
  t.wait(400);
  assert.equal(guest.ticking, 'w', '加入者還沒收到，畫面上還在扣白方的');
  assert.equal(guest.clocks.w, 176600);
  assert.equal(host.clocks.b, 179600, '房主這邊已經在扣黑方的（估計）');
  net.flush();
  assert.deepEqual(guest.clocks, { w: 179000, b: 180000 }, '白方的時間往回跳，黑方從收到才開始扣');
  t.wait(1000);
  guest.move('b8c6');
  net.flush();
  assert.equal(host.clocks.b, 181000, '房主原本估的 178600 換成黑方回報的');
  assert.deepEqual(host.clocks, guest.clocks);
});

test('超時：時間用完的一方自己送 FLAG；對手估計倒數到 0 也不判', () => {
  const t = timed();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4', 'e7e5');
  // 只有加入者那邊的時間在走（房主的網頁停住了）
  for (let i = 0; i < 200; i++) {
    t.now += 1000;
    guest.tick();
  }
  assert.equal(guest.clocks.w, 0);
  assert.equal(guest.game.over, false, '對手的時間只是估計，等對方自己送');
  t.now -= 200000;
  t.wait(179999);
  assert.equal(host.game.over, false);
  assert.equal(host.clocks.w, 1);
  t.wait(1);
  assert.deepEqual(hostEnd.sent.at(-1), { type: 'FLAG', v: 3, ply: 2 });
  net.flush();
  for (const s of [host, guest]) {
    assert.deepEqual(s.game.result, { winner: 'b', reason: 'timeout' });
    assert.equal(s.ticking, null);
    assert.deepEqual(s.clocks, { w: 0, b: 180000 });
    assert.equal(s.status, 'playing');
    assert.equal(s.canRematch, true);
  }
});

test('時間用完的瞬間才走、才同意和棋或悔棋：判超時，按的不算', () => {
  for (const act of ['move', 'acceptDraw', 'acceptUndo']) {
    const t = timed();
    const { net, host, guest } = t;
    play(t, 'e2e4', 'e7e5');
    guest.offerDraw();
    guest.requestUndo();
    net.flush();
    t.wait(179500);
    t.now += 600;               // 還沒輪到更新棋鐘
    assert.equal(host.canMove, true);
    assert.equal(host[act]('g1f3'), false, act);
    net.flush();
    assert.deepEqual(guest.game.result, { winner: 'b', reason: 'timeout' }, act);
    assert.deepEqual(guest.game.history(), ['e4', 'e5']);
  }
});

test('對方送來超時，這邊估計還沒用完：照對方說的', () => {
  const t = timed();
  const { net, host, guest, guestEnd } = t;
  play(t, 'e2e4', 'e7e5', 'g1f3');
  guestEnd.send({ type: 'FLAG', v: 4, ply: 3 });
  net.flush();
  assert.deepEqual(host.game.result, { winner: 'w', reason: 'timeout' });
  assert.equal(host.clocks.b, 0);
});

test('回報的時間比上次還多：紀錄不合法，同步之後也救不回來就是棋局不一致', () => {
  const t = timed();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4', 'e7e5');
  hostEnd.send({ type: 'MOVE', v: 3, ply: 3, uci: 'g1f3', clock: 182001 });   // 繞過 session 直接送
  net.flush();
  assert.equal(guest.status, 'playing');
  assert.deepEqual(guest.game.history(), ['e4', 'e5'], '房主自己的紀錄裡沒有這一步，同步之後照常');
  assert.deepEqual(guest.clocks, host.clocks);
  hostEnd.send({
    type: 'SYNC', gameId: host.gameId, clock: 999999,
    events: [...host.game.events, { type: 'MOVE', ply: 3, uci: 'g1f3', clock: 182001, by: 'w' }],
  });
  net.flush();
  assert.equal(guest.error, 'desync');
});

test('悔棋不退還時間', () => {
  const t = timed();
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5');
  t.wait(30000);
  play(t, 'g1f3');
  t.wait(10000);
  host.requestUndo();
  net.flush();
  guest.acceptUndo();
  net.flush();
  assert.deepEqual(host.game.history(), ['e4', 'e5']);
  for (const s of [host, guest]) {
    assert.equal(s.ticking, 'w', '換白方重走');
    assert.deepEqual(s.clocks, { w: 152000, b: 170000 });
  }
});

test('斷線時雙方的棋鐘都停，重新連上、同步完從原本的時間接著跑', () => {
  const t = timed();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4', 'e7e5');
  t.wait(10000);
  hostEnd.cut();
  net.flush();
  for (const s of [host, guest]) assert.equal(s.ticking, null);
  t.wait(60000);
  assert.deepEqual(host.clocks, { w: 170000, b: 180000 });
  const again = reconnect(net, host, guest);
  assert.equal(again.hostEnd.sent.find(m => m.type === 'SYNC').clock, 170000);
  assert.equal(again.guestEnd.sent.find(m => m.type === 'SYNC').clock, 180000);
  for (const s of [host, guest]) {
    assert.equal(s.ticking, 'w');
    assert.deepEqual(s.clocks, { w: 170000, b: 180000 });
  }
  t.wait(1000);
  play(t, 'g1f3');
  assert.deepEqual(guest.clocks, { w: 171000, b: 180000 });
});

test('同步途中棋鐘停著：等對方的 SYNC 不扣時間', () => {
  const t = timed();
  const { net, host, guest, guestEnd } = t;
  play(t, 'e2e4', 'e7e5');
  t.wait(2000);
  guestEnd.send({ type: 'RESIGN', v: 9, ply: 2 });   // 編號跳號：房主以為漏收，送出 SYNC
  net.step();
  assert.equal(host.syncing, true);
  assert.equal(host.ticking, null);
  t.wait(5000);
  assert.deepEqual(host.clocks, { w: 178000, b: 180000 });
  net.flush();
  for (const s of [host, guest]) {
    assert.equal(s.syncing, false);
    assert.equal(s.ticking, 'w');
    assert.deepEqual(s.clocks, { w: 178000, b: 180000 });
  }
});

test('加入者換成新的連線（舊的還沒發現斷了）：同步完之前棋鐘停著', () => {
  const t = timed();
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5');
  t.wait(1000);
  const [hostEnd, guestEnd] = net.pair();
  host.attach(hostEnd);
  guest.attach(guestEnd, 'guest-2');
  assert.equal(guest.status, 'disconnected');
  assert.equal(guest.ticking, null);
  net.flush();
  for (const s of [host, guest]) {
    assert.equal(s.status, 'playing');
    assert.equal(s.ticking, 'w');
    assert.deepEqual(s.clocks, { w: 179000, b: 180000 });
  }
});

test('同步時對方報的時間比紀錄裡最後回報的多：照紀錄的；沒報就當作沒用到時間', () => {
  for (const [clock, expected] of [[999999, 182000], [150000, 150000], [null, 182000]]) {
    const t = timed();
    const { net, host, guest, guestEnd } = t;
    play(t, 'e2e4', 'e7e5', 'g1f3', 'b8c6');
    guestEnd.send({ type: 'SYNC', gameId: host.gameId, events: guest.game.events, clock });
    net.step();                 // 房主收到：回送自己的 SYNC，合併
    assert.equal(host.status, 'playing');
    assert.equal(host.clocks.b, expected, String(clock));
  }
});

test('交錯作廢的棋步：時間不會因為那步的加秒變多', () => {
  const t = timed();
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5', 'g1f3', 'b8c6');
  t.wait(500);
  host.requestUndo();
  net.flush();
  guest.acceptUndo();
  host.move('f1c4');            // 跟同意悔棋在路上交錯：悔棋優先，這步作廢
  net.flush();
  assert.deepEqual(host.game.history(), ['e4', 'e5']);
  for (const s of [host, guest]) {
    assert.equal(s.ticking, 'w');
    assert.deepEqual(s.clocks, { w: 182000, b: 182000 }, '白方走 Bc4 時是 183500，不能比上次回報的 182000 多');
  }
});

test('重新整理（從存檔恢復）：接著用存檔裡的時間，對手那邊以自己的為準', () => {
  const t = timed();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4', 'e7e5');
  t.wait(25000);
  const save = JSON.parse(JSON.stringify(host.snapshot()));
  assert.deepEqual(save.clocks, { w: 155000, b: 180000 });
  hostEnd.cut();
  net.flush();
  t.now += 40000;
  const reloaded = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', restore: save, now: () => t.now });
  assert.equal(reloaded.ticking, null);
  assert.deepEqual(reloaded.clocks, { w: 155000, b: 180000 });
  reconnect(net, reloaded, guest);
  for (const s of [reloaded, guest]) {
    assert.deepEqual(s.clocks, { w: 155000, b: 180000 });
    assert.equal(s.ticking, 'w');
  }
  // 存檔裡沒有時間、看不懂、比紀錄裡最後回報的多：照紀錄的
  for (const clocks of [undefined, null, { w: 'x', b: -5 }, { w: 999999, b: 999999 }]) {
    const s = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', restore: { ...save, clocks } });
    assert.deepEqual(s.clocks, { w: 180000, b: 180000 }, JSON.stringify(clocks));
  }
});

test('網頁停住很久才醒來（手機鎖螢幕）：最多只扣 10 秒，不會馬上超時', () => {
  const t = timed();
  const { host } = t;
  play(t, 'e2e4', 'e7e5');
  t.now += 10 * 60 * 1000;
  host.tick();
  assert.equal(host.game.over, false);
  assert.equal(host.clocks.w, 180000 - MAX_GAP_MS);
});

test('再來一局：時制一樣，時間重新算', () => {
  const t = timed({ rand: counting() });
  const { net, host, guest } = t;
  play(t, 'e2e4', 'e7e5');
  t.wait(50000);
  host.resign();
  net.flush();
  host.rematch();
  guest.rematch();
  net.flush();
  for (const s of [host, guest]) {
    assert.deepEqual(s.timeControl, BLITZ);
    assert.deepEqual(s.clocks, { w: 180000, b: 180000 });
    assert.equal(s.ticking, null);
  }
});

test('加入者沒收到再來一局的 GAME_START 就斷線：重連後用新局的時間，不會帶到上一局剩下的', () => {
  const t = timed({ rand: counting() });
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4', 'e7e5', 'g1f3');
  t.wait(100000);
  guest.resign();
  net.flush();
  assert.equal(guest.clocks.b, 80000);
  guest.rematch();
  net.flush();
  host.rematch();
  hostEnd.cut();
  net.flush();
  reconnect(net, host, guest);
  for (const s of [host, guest]) {
    assert.equal(s.game.v, 0);
    assert.deepEqual(s.clocks, { w: 180000, b: 180000 });
  }
});

test('不計時的對局：沒有棋鐘，SYNC 的時間是 null', () => {
  const t = setup();
  const { net, host, guest, hostEnd } = t;
  play(t, 'e2e4', 'e7e5');
  assert.equal(host.clocks, null);
  assert.equal(host.ticking, null);
  host.tick();
  assert.equal(host.game.over, false);
  hostEnd.cut();
  net.flush();
  const again = reconnect(net, host, guest);
  assert.equal(again.hostEnd.sent.find(m => m.type === 'SYNC').clock, null);
  assert.equal(host.clocks, null);
  const { clocks, ...old } = host.snapshot();   // 里程碑 4 的存檔沒有 clocks
  const restored = new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', restore: old });
  assert.equal(restored.clocks, null);
  assert.deepEqual(restored.game.history(), ['e4', 'e5']);
});

/* ─── 玩法 ─── */

test('三滴血：玩法隨 GAME_START 給加入者，再來一局、存檔、重連同步都留著', () => {
  const { net, host, guest, hostEnd } = setup({ variant: 'hearts', rand: counting() });
  assert.equal(hostEnd.sent[1].variant, 'hearts');
  assert.equal(guest.variant, 'hearts');
  const go = (...ucis) => ucis.forEach(uci => {
    assert.ok((host.canMove ? host : guest).move(uci), uci);
    net.flush();
  });
  go('e2e4', 'f7f6', 'd1h5');
  assert.deepEqual(guest.game.hearts, { w: 3, b: 2 });

  // 存檔接回去：心照紀錄重算
  const save = JSON.parse(JSON.stringify(guest.snapshot()));
  assert.equal(save.variant, 'hearts');
  assert.deepEqual(new Session({ role: 'guest', peerId: 'g2', restore: save }).game.hearts, { w: 3, b: 2 });
  const { variant, ...old } = save;
  assert.equal(new Session({ role: 'guest', peerId: 'g3', restore: old }).variant, 'standard', '以前的存檔都是一般玩法');

  // 斷線重連：合併之後還是三滴血
  hostEnd.cut();
  net.flush();
  const [h2, g2] = net.pair();
  host.attach(h2);
  guest.attach(g2);
  net.flush();
  assert.equal(guest.status, 'playing');
  assert.deepEqual(guest.game.hearts, { w: 3, b: 2 });

  // 扣完三顆：兩邊都結束，再來一局也是三滴血
  go('g7g6', 'h5g6', 'h7g6', 'f1b5', 'a7a6', 'b5d7');
  assert.deepEqual(host.game.result, { winner: 'w', reason: 'hearts' });
  assert.deepEqual(guest.game.result, host.game.result);
  host.rematch();
  net.flush();
  guest.rematch();
  net.flush();
  assert.equal(guest.game.ply, 0);
  assert.deepEqual(guest.game.hearts, { w: 3, b: 3 });
});

/* ─── 自定義的隊伍 ─── */

const DOGS = { ...DEFAULT_LOOK, pet: 'dog', fur: '#ffaa55' }, PINK = { ...DEFAULT_LOOK, fur: '#ff88cc' };

test('造型：隨 HELLO 交換，開局時就知道對手的；再來一局換顏色，造型還是跟著人', () => {
  const { net, host, guest } = setup({ looks: [DOGS, PINK], rand: counting() });
  const check = () => {
    assert.deepEqual([host.look, host.peerLook], [DOGS, PINK]);
    assert.deepEqual([guest.look, guest.peerLook], [PINK, DOGS]);
  };
  assert.equal(host.myColor, 'w');
  check();
  host.resign();
  host.rematch();
  net.flush();
  guest.rematch();
  net.flush();
  assert.equal(host.myColor, 'b');
  check();
});

test('造型：沒帶的當作原本的貓；重連時換了就跟著換', () => {
  const t = setup(), { net, host, guest, hostEnd } = t;
  assert.deepEqual([host.peerLook, guest.peerLook], [DEFAULT_LOOK, DEFAULT_LOOK]);
  play(t, 'e2e4');
  hostEnd.cut();
  net.flush();
  const back = new Session({ role: 'guest', peerId: 'guest-9', restore: guest.snapshot(), look: DOGS });   // 重新整理前在大廳改過
  reconnect(net, host, back, 'guest-9');
  assert.equal(host.status, 'playing');
  assert.deepEqual(host.peerLook, DOGS);
});

test('造型：跟著存檔，重新連上之前就看得到對手的隊伍；以前的存檔、壞掉的當作原本的貓', () => {
  const { host } = setup({ looks: [DOGS, PINK] });
  const save = JSON.parse(JSON.stringify(host.snapshot()));
  const restored = peerLook => new Session({ role: 'host', peerId: 'p2pchess-K7M2QX', restore: { ...save, peerLook } }).peerLook;
  assert.deepEqual(restored(save.peerLook), PINK);
  assert.deepEqual(restored(undefined), DEFAULT_LOOK);
  assert.deepEqual(restored({ ...PINK, fur: 'red' }), DEFAULT_LOOK);
});
