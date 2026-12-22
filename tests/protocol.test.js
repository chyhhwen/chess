import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROTO, VARIANTS, MAX_MESSAGE_LENGTH, MAX_CHAT_LENGTH, EVENT_TYPES, newRoomCode, parseRoomCode, hostPeerId, newGameId, newToken,
  parseMessage, eventToMessage, messageToEvent, cleanEvent, isTimeControl, MAX_EVENTS,
} from '../js/protocol.js';
import { TIME_CONTROLS } from '../js/clock.js';
import { DEFAULT_LOOK } from '../js/look.js';

const bytes = (...values) => {
  let i = 0;
  return n => Uint8Array.from({ length: n }, () => values[i++ % values.length]);
};

test('房間碼：6 碼，只用排除 0/O、1/I/L 之後的字', () => {
  for (let i = 0; i < 200; i++) assert.match(newRoomCode(), /^[2-9A-HJKMNP-Z]{6}$/);
});

test('房間碼：亂數 248～255 會丟掉重抽，每個字的機率才一樣', () => {
  assert.equal(newRoomCode(bytes(248, 255, 0, 1, 30, 31, 32, 247)), '23Z23Z');
});

test('輸入房間碼：不分大小寫、可以夾空白和連字號、可以貼整個邀請連結', () => {
  assert.equal(parseRoomCode('k7m2qx'), 'K7M2QX');
  assert.equal(parseRoomCode(' K7M-2QX '), 'K7M2QX');
  assert.equal(parseRoomCode('https://example.github.io/chess/#K7M2QX'), 'K7M2QX');
  assert.equal(parseRoomCode('#k7m2qx'), 'K7M2QX');
  for (const bad of ['', 'K7M2Q', 'K7M2QXX', 'K7M2QO', 'K7M2Q1', 'K7M2QI', 'K7M2QL', null, undefined]) {
    assert.equal(parseRoomCode(bad), null, String(bad));
  }
});

test('peer id 和隨機 id 的格式', () => {
  assert.equal(hostPeerId('K7M2QX'), 'p2pchess-K7M2QX');
  assert.match(newGameId(), /^[0-9a-f]{16}$/);
  assert.match(newToken(), /^[0-9a-f]{32}$/);
  assert.notEqual(newToken(), newToken());
});

test('訊息驗證：格式正確就收，只留認得的欄位', () => {
  const raw = JSON.stringify({ type: 'MOVE', v: 3, ply: 3, uci: 'e7e8q', clock: null, extra: '<img>' });
  assert.deepEqual(parseMessage(raw), { type: 'MOVE', v: 3, ply: 3, uci: 'e7e8q', clock: null });
  assert.deepEqual(parseMessage('{"type":"LEAVE","__proto__":{"polluted":true}}'), { type: 'LEAVE' });
  assert.equal({}.polluted, undefined);
});

test('訊息驗證：格式不對一律丟掉', () => {
  const bad = [
    'not json', '[]', 'null', '"MOVE"', '{}', '{"type":"NOPE"}', '{"type":"constructor"}',
    '{"type":"MOVE","v":1,"ply":1,"uci":"e2e9","clock":null}',
    '{"type":"MOVE","v":1,"ply":1,"uci":"e2e4"}',
    '{"type":"MOVE","v":0,"ply":1,"uci":"e2e4","clock":null}',
    '{"type":"MOVE","v":1.5,"ply":1,"uci":"e2e4","clock":null}',
    '{"type":"MOVE","v":1,"ply":1,"uci":"e2e4","clock":-1}',
    '{"type":"CLAIM_DRAW","v":1,"ply":0,"reason":"bored"}',
    '{"type":"GAME_START","gameId":"xyz","color":"w","timeControl":null,"token":"00"}',
    `{"type":"HELLO","proto":${PROTO},"app":"0.2.0","peerId":"<script>"}`,
  ];
  for (const raw of bad) assert.equal(parseMessage(raw), null, raw);
  assert.equal(parseMessage(123), null);
  assert.equal(parseMessage(`{"type":"LEAVE","pad":"${'x'.repeat(MAX_MESSAGE_LENGTH)}"}`), null, '太長');
});

test('訊息驗證：版本不同的 HELLO 只取版本號，才能提示重新整理', () => {
  assert.deepEqual(parseMessage(JSON.stringify({ type: 'HELLO', proto: PROTO + 1, whatever: [1, 2] })), { type: 'HELLO', proto: PROTO + 1 });
  assert.deepEqual(
    parseMessage(JSON.stringify({ type: 'HELLO', proto: PROTO, app: '0.2.0', peerId: 'abc-123' })),
    { type: 'HELLO', proto: PROTO, app: '0.2.0', peerId: 'abc-123', look: null },
  );
});

test('訊息驗證：HELLO 的造型只留認得的欄位；看不懂的當作沒有，不會整則不收', () => {
  const hello = look => parseMessage(JSON.stringify({ type: 'HELLO', proto: PROTO, app: '0.7.0', peerId: 'abc-123', look }));
  const mine = { ...DEFAULT_LOOK, pet: 'dog', fur: '#ff88cc' };
  assert.deepEqual(hello({ ...mine, extra: '<img>' }).look, mine);
  for (const bad of [undefined, null, 'dog', { ...mine, pet: 'dragon' }, { ...mine, fur: '#fff" onload="alert(1)' }]) {
    const msg = hello(bad);
    assert.equal(msg.peerId, 'abc-123');
    assert.equal(msg.look, null);
  }
});

test('訊息驗證：時制只留 initial、increment', () => {
  const raw = JSON.stringify({
    type: 'GAME_START', gameId: '0123456789abcdef', color: 'b', token: 'ab'.repeat(16), variant: 'standard',
    timeControl: { initial: 180000, increment: 2000, hack: true },
  });
  assert.deepEqual(parseMessage(raw).timeControl, { initial: 180000, increment: 2000 });
});

test('訊息驗證：開局要帶認得的玩法', () => {
  const start = variant => parseMessage(JSON.stringify({ type: 'GAME_START', gameId: '0123456789abcdef', color: 'b', token: 'ab'.repeat(16), timeControl: null, variant }));
  for (const v of VARIANTS) assert.equal(start(v).variant, v);
  for (const bad of [undefined, null, 'chess960', 'toString', 3]) assert.equal(start(bad), null, String(bad));
});

test('訊息驗證：時制要是 null 或合理的毫秒數', () => {
  for (const tc of TIME_CONTROLS) assert.ok(isTimeControl(tc), JSON.stringify(tc));
  for (const bad of [undefined, 0, '3+2', [], {}, { initial: 0, increment: 0 }, { initial: 1.5, increment: 0 }, { initial: 1000, increment: -1 }, { initial: 1000 }]) {
    assert.equal(isTimeControl(bad), false, JSON.stringify(bad));
  }
});

test('訊息驗證：超時（FLAG）是事件', () => {
  assert.deepEqual(parseMessage('{"type":"FLAG","v":9,"ply":8,"x":1}'), { type: 'FLAG', v: 9, ply: 8 });
  assert.equal(parseMessage('{"type":"FLAG","ply":8}'), null, '事件要帶 v');
  assert.ok(EVENT_TYPES.has('FLAG'));
});

test('事件和訊息互轉：送出時拿掉 by、加上 v；收到時拿掉 v、加上 by', () => {
  const event = { type: 'MOVE', ply: 9, uci: 'b7a8q', clock: 183200, by: 'w' };
  const msg = eventToMessage(event, 11);
  assert.deepEqual(msg, { type: 'MOVE', v: 11, ply: 9, uci: 'b7a8q', clock: 183200 });
  assert.deepEqual(parseMessage(JSON.stringify(msg)), msg);
  assert.deepEqual(messageToEvent(msg, 'w'), event);
});

test('訊息驗證：提和、悔棋、再來一局', () => {
  assert.deepEqual(parseMessage('{"type":"OFFER_DRAW","ply":0}'), { type: 'OFFER_DRAW', ply: 0 });
  assert.deepEqual(parseMessage('{"type":"ACCEPT_UNDO","v":5,"ply":2}'), { type: 'ACCEPT_UNDO', v: 5, ply: 2 });
  assert.deepEqual(parseMessage('{"type":"DECLINE_UNDO","ply":4}'), { type: 'DECLINE_UNDO', ply: 4 });
  assert.deepEqual(parseMessage('{"type":"REMATCH_OFFER","x":1}'), { type: 'REMATCH_OFFER' });
  assert.equal(parseMessage('{"type":"REQUEST_UNDO","ply":0}'), null, '還沒走過不能悔棋');
  assert.equal(parseMessage('{"type":"ACCEPT_DRAW","ply":3}'), null, '事件要帶 v');
  assert.ok(EVENT_TYPES.has('ACCEPT_DRAW') && EVENT_TYPES.has('ACCEPT_UNDO'), '同意和棋、同意悔棋是事件');
  assert.ok(!EVENT_TYPES.has('OFFER_DRAW') && !EVENT_TYPES.has('REQUEST_UNDO'), '請求不是事件');
});

test('訊息驗證：聊天是 1～200 字的文字或認得的表情，剛好帶一種', () => {
  assert.deepEqual(parseMessage('{"type":"CHAT","text":"<b>好棋</b>"}'), { type: 'CHAT', text: '<b>好棋</b>' }, '文字原樣保留，畫面用 textContent 顯示');
  assert.deepEqual(parseMessage('{"type":"CHAT","emote":"love"}'), { type: 'CHAT', emote: 'love' });
  assert.ok(parseMessage(JSON.stringify({ type: 'CHAT', text: '喵'.repeat(MAX_CHAT_LENGTH) })));
  for (const bad of [
    { type: 'CHAT' },
    { type: 'CHAT', text: '   ' },
    { type: 'CHAT', text: '喵'.repeat(MAX_CHAT_LENGTH + 1) },
    { type: 'CHAT', emote: 'dance' },
    { type: 'CHAT', emote: 'toString' },
    { type: 'CHAT', text: 'hi', emote: 'happy' },
    { type: 'CHAT', text: 42 },
  ]) assert.equal(parseMessage(JSON.stringify(bad)), null, JSON.stringify(bad).slice(0, 60));
});

test('訊息驗證：SYNC 帶整份事件紀錄，每個事件只留認得的欄位', () => {
  const events = [
    { type: 'MOVE', ply: 1, uci: 'e2e4', clock: null, by: 'w', extra: 1 },
    { type: 'ACCEPT_UNDO', ply: 0, by: 'b' },
    { type: 'ABANDON', ply: 0, outcome: 'win', by: 'w' },
    { type: 'FLAG', ply: 4, by: 'b' },
  ];
  const msg = parseMessage(JSON.stringify({ type: 'SYNC', gameId: '0123456789abcdef', events, clock: null }));
  assert.deepEqual(msg, {
    type: 'SYNC', gameId: '0123456789abcdef', clock: null,
    events: [{ type: 'MOVE', ply: 1, uci: 'e2e4', clock: null, by: 'w' }, events[1], events[2], events[3]],
  });
  assert.deepEqual(parseMessage('{"type":"SYNC","gameId":"0123456789abcdef","events":[],"clock":null}').events, []);
  for (const bad of [
    { type: 'MOVE', ply: 1, uci: 'e2e4', clock: null },                 // 沒有 by
    { type: 'MOVE', ply: 0, uci: 'e2e4', clock: null, by: 'w' },
    { type: 'ABANDON', ply: 3, outcome: 'lose', by: 'b' },
    { type: 'CLAIM_DRAW', ply: 3, reason: 'bored', by: 'b' },
    { type: 'FLAG', ply: 3 },
    { type: 'OFFER_DRAW', ply: 3, by: 'b' },                           // 請求不是事件，不會在紀錄裡
    'MOVE',
  ]) {
    assert.equal(cleanEvent(bad), null, JSON.stringify(bad));
    assert.equal(parseMessage(JSON.stringify({ type: 'SYNC', gameId: '0123456789abcdef', events: [bad], clock: null })), null);
  }
  const many = Array.from({ length: MAX_EVENTS + 1 }, () => ({ type: 'RESIGN', ply: 0, by: 'w' }));
  assert.equal(parseMessage(JSON.stringify({ type: 'SYNC', gameId: '0123456789abcdef', events: many, clock: null })), null);
  assert.ok(!EVENT_TYPES.has('ABANDON') && !EVENT_TYPES.has('SYNC'), 'ABANDON 只會出現在 SYNC 的紀錄裡');
});

test('訊息驗證：PING、PONG 帶時間', () => {
  assert.deepEqual(parseMessage('{"type":"PING","t":123}'), { type: 'PING', t: 123 });
  assert.deepEqual(parseMessage('{"type":"PONG","t":0}'), { type: 'PONG', t: 0 });
  assert.equal(parseMessage('{"type":"PING"}'), null);
});
