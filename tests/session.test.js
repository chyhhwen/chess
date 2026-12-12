import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../js/session.js';
import { PROTO, parseMessage } from '../js/protocol.js';

/**
 * 假的網路：訊息先排進佇列，flush() 時才依序送到，送之前跟真的一樣經過 JSON 和 parseMessage。
 * 一端關掉時，先前已經送出的訊息還是會送到，之後對方才知道斷線。
 */
function network() {
  const queue = [];
  const flush = () => { while (queue.length) queue.shift()(); };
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
  return { pair, flush };
}

const fixed = value => n => new Uint8Array(n).fill(value);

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
