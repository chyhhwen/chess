import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { saveGame, loadGame, removeGame, listGames, getTab, setTab, clearTab, getView, setView, getCinematic, setCinematic, getMusic, setMusic, getSound, setSound, getLook, setLook, EXPIRE_MS } from '../js/storage.js';
import { DEFAULT_LOOK } from '../js/look.js';

/** 跟瀏覽器的 Storage 一樣的介面，存在 Map 裡 */
class FakeStorage {
  #m = new Map();
  get length() { return this.#m.size; }
  key(i) { return [...this.#m.keys()][i] ?? null; }
  getItem(k) { return this.#m.has(k) ? this.#m.get(k) : null; }
  setItem(k, v) { this.#m.set(k, String(v)); }
  removeItem(k) { this.#m.delete(k); }
  keys() { return [...this.#m.keys()]; }
}

const setGlobal = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

beforeEach(() => {
  setGlobal('localStorage', new FakeStorage());
  setGlobal('sessionStorage', new FakeStorage());
});

const save = (over = {}) => ({
  roomCode: 'K7M2QX', role: 'guest', gameId: '0123456789abcdef', myColor: 'b', token: 'a'.repeat(32),
  timeControl: null, events: [{ type: 'MOVE', ply: 1, uci: 'e2e4', clock: null, by: 'w' }], ...over,
});

test('存檔：照房間碼和角色分開存，讀回來一樣', () => {
  assert.equal(saveGame(save(), 1000), true);
  assert.equal(saveGame(save({ role: 'host', myColor: 'w' }), 2000), true);
  assert.deepEqual(localStorage.keys().sort(), ['p2pchess:K7M2QX:guest', 'p2pchess:K7M2QX:host']);
  assert.deepEqual(loadGame('K7M2QX', 'guest'), { ...save(), version: 1, savedAt: 1000 });
  assert.equal(loadGame('K7M2QX', 'host').myColor, 'w');
  assert.equal(loadGame('ABCDEF', 'guest'), null);
  removeGame('K7M2QX', 'guest');
  assert.equal(loadGame('K7M2QX', 'guest'), null);
  assert.ok(loadGame('K7M2QX', 'host'), '另一個角色的存檔還在');
});

test('有計時的棋局：時制和雙方剩下的時間一起存', () => {
  const timed = save({ timeControl: { initial: 180000, increment: 2000 }, clocks: { w: 175000, b: 180000 } });
  saveGame(timed, 1000);
  assert.deepEqual(loadGame('K7M2QX', 'guest'), { ...timed, version: 1, savedAt: 1000 });
});

test('玩法一起存；以前的存檔沒有這個欄位也讀得回來，不認得的玩法當作沒有', () => {
  saveGame(save({ variant: 'hearts' }), 1000);
  assert.equal(loadGame('K7M2QX', 'guest').variant, 'hearts');
  saveGame(save(), 1000);
  assert.ok(loadGame('K7M2QX', 'guest'));
  saveGame(save({ variant: 'nope' }), 1000);
  assert.equal(loadGame('K7M2QX', 'guest'), null);
});

test('看不懂、版本不對、跟 key 對不上的存檔都當作沒有', () => {
  localStorage.setItem('p2pchess:K7M2QX:guest', '{壞掉的');
  assert.equal(loadGame('K7M2QX', 'guest'), null);
  localStorage.setItem('p2pchess:K7M2QX:guest', JSON.stringify({ ...save(), version: 99, savedAt: 1 }));
  assert.equal(loadGame('K7M2QX', 'guest'), null);
  localStorage.setItem('p2pchess:K7M2QX:guest', JSON.stringify({ ...save({ roomCode: 'ABCDEF' }), version: 1, savedAt: 1 }));
  assert.equal(loadGame('K7M2QX', 'guest'), null);
  localStorage.setItem('p2pchess:K7M2QX:guest', JSON.stringify({ ...save({ myColor: 'x' }), version: 1, savedAt: 1 }));
  assert.equal(loadGame('K7M2QX', 'guest'), null);
  localStorage.setItem('p2pchess:K7M2QX:guest', JSON.stringify({ ...save({ timeControl: { initial: '5' } }), version: 1, savedAt: 1 }));
  assert.equal(loadGame('K7M2QX', 'guest'), null);
});

test('列出存檔：新的在前，順便刪掉太舊和看不懂的，不碰別人的資料', () => {
  const now = 10 * EXPIRE_MS;
  saveGame(save({ roomCode: 'AAAAAA' }), now - 5000);
  saveGame(save({ roomCode: 'BBBBBB', role: 'host', myColor: 'w' }), now - 1000);
  saveGame(save({ roomCode: 'CCCCCC' }), now - EXPIRE_MS - 1);
  localStorage.setItem('p2pchess:DDDDDD:guest', 'null');
  localStorage.setItem('p2pchess:tab', '{}');
  localStorage.setItem('other-app', 'x');
  const list = listGames(now);
  assert.deepEqual(list.map(s => `${s.roomCode}:${s.role}`), ['BBBBBB:host', 'AAAAAA:guest']);
  assert.deepEqual(localStorage.keys().sort(), ['other-app', 'p2pchess:AAAAAA:guest', 'p2pchess:BBBBBB:host', 'p2pchess:tab']);
});

test('分頁記號：存在 sessionStorage，格式不對就當作沒有', () => {
  assert.equal(getTab(), null);
  setTab('K7M2QX', 'host');
  assert.deepEqual(getTab(), { code: 'K7M2QX', role: 'host' });
  assert.equal(localStorage.length, 0, '不是存在 localStorage');
  clearTab();
  assert.equal(getTab(), null);
  sessionStorage.setItem('p2pchess:tab', JSON.stringify({ code: 'k7m2qx', role: 'host' }));
  assert.equal(getTab(), null);
  sessionStorage.setItem('p2pchess:tab', JSON.stringify({ code: 'K7M2QX', role: 'boss' }));
  assert.equal(getTab(), null);
});

test('2D／3D 棋盤：沒存過是 2D，看不懂的值也當 2D，列存檔時不會被刪', () => {
  assert.equal(getView(), '2d');
  setView('3d');
  assert.equal(getView(), '3d');
  assert.equal(listGames().length, 0);
  assert.equal(localStorage.getItem('p2pchess:view'), '3d', '列存檔不會刪掉它');
  setView('4d');
  assert.equal(getView(), '2d');
  localStorage.setItem('p2pchess:view', 'xyz');
  assert.equal(getView(), '2d');
});

for (const [name, key, get, set] of [['過場', 'cine', getCinematic, setCinematic], ['背景音樂', 'music', getMusic, setMusic], ['音效', 'sound', getSound, setSound]]) {
  test(`${name}：沒存過是開，關掉會記住，存不了的時候當作開`, () => {
    assert.equal(get(), true);
    set(false);
    assert.equal(get(), false);
    assert.equal(localStorage.getItem(`p2pchess:${key}`), 'off');
    set(true);
    assert.equal(get(), true);
    assert.equal(listGames().length, 0);
    assert.equal(localStorage.getItem(`p2pchess:${key}`), 'on', '列存檔不會刪掉它');
    Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('SecurityError'); }, configurable: true });
    set(false);
    assert.equal(get(), true);
  });
}

test('自定義的隊伍：沒存過、看不懂的都是原本的貓；存了讀回來一樣，列存檔時不會被刪', () => {
  assert.deepEqual(getLook(), DEFAULT_LOOK);
  const mine = { ...DEFAULT_LOOK, pet: 'dog', eyes: '#123456' };
  setLook(mine);
  assert.deepEqual(getLook(), mine);
  assert.equal(listGames().length, 0);
  assert.deepEqual(getLook(), mine);
  for (const bad of ['{壞掉的', 'null', JSON.stringify({ ...mine, pet: 'dragon' })]) {
    localStorage.setItem('p2pchess:look', bad);
    assert.deepEqual(getLook(), DEFAULT_LOOK);
  }
  Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('SecurityError'); }, configurable: true });
  setLook(mine);
  assert.deepEqual(getLook(), DEFAULT_LOOK);
});

test('存不了（空間滿了、被停用、沒有 storage）也不會丟錯', () => {
  const full = new FakeStorage();
  full.setItem = () => { throw new Error('QuotaExceededError'); };
  setGlobal('localStorage', full);
  assert.equal(saveGame(save()), false);
  Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('SecurityError'); }, configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { get() { throw new Error('SecurityError'); }, configurable: true });
  assert.equal(saveGame(save()), false);
  assert.equal(loadGame('K7M2QX', 'guest'), null);
  assert.deepEqual(listGames(), []);
  removeGame('K7M2QX', 'guest');
  setTab('K7M2QX', 'guest');
  assert.equal(getTab(), null);
  clearTab();
  setView('3d');
  assert.equal(getView(), '2d');
  setGlobal('localStorage', undefined);
  assert.equal(saveGame(save()), false);
  assert.deepEqual(listGames(), []);
});
