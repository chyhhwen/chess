import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROTO, MAX_MESSAGE_LENGTH, newRoomCode, parseRoomCode, hostPeerId, newGameId, newToken,
  parseMessage, eventToMessage, messageToEvent,
} from '../js/protocol.js';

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
    '{"type":"HELLO","proto":1,"app":"0.2.0","peerId":"<script>"}',
  ];
  for (const raw of bad) assert.equal(parseMessage(raw), null, raw);
  assert.equal(parseMessage(123), null);
  assert.equal(parseMessage(`{"type":"LEAVE","pad":"${'x'.repeat(MAX_MESSAGE_LENGTH)}"}`), null, '太長');
});

test('訊息驗證：版本不同的 HELLO 只取版本號，才能提示重新整理', () => {
  assert.deepEqual(parseMessage(JSON.stringify({ type: 'HELLO', proto: PROTO + 1, whatever: [1, 2] })), { type: 'HELLO', proto: PROTO + 1 });
  assert.deepEqual(
    parseMessage(JSON.stringify({ type: 'HELLO', proto: PROTO, app: '0.2.0', peerId: 'abc-123' })),
    { type: 'HELLO', proto: PROTO, app: '0.2.0', peerId: 'abc-123' },
  );
});

test('訊息驗證：時制只留 initial、increment', () => {
  const raw = JSON.stringify({
    type: 'GAME_START', gameId: '0123456789abcdef', color: 'b', token: 'ab'.repeat(16),
    timeControl: { initial: 180000, increment: 2000, hack: true },
  });
  assert.deepEqual(parseMessage(raw).timeControl, { initial: 180000, increment: 2000 });
});

test('事件和訊息互轉：送出時拿掉 by、加上 v；收到時拿掉 v、加上 by', () => {
  const event = { type: 'MOVE', ply: 9, uci: 'b7a8q', clock: 183200, by: 'w' };
  const msg = eventToMessage(event, 11);
  assert.deepEqual(msg, { type: 'MOVE', v: 11, ply: 9, uci: 'b7a8q', clock: 183200 });
  assert.deepEqual(parseMessage(JSON.stringify(msg)), msg);
  assert.deepEqual(messageToEvent(msg, 'w'), event);
});
