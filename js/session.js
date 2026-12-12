// 一場連線對局的協定邏輯：HELLO、GAME_START、事件收送、ROOM_FULL、LEAVE（見架構文件第 4～8 節）。
// 不碰 DOM 也不碰 PeerJS：連線（link）由外面給，所以可以在 node 裡用假的連線測。
//
// link 要提供：
//   send(msg)        送出訊息物件
//   close(waitMs)    關閉連線，回傳 Promise。waitMs > 0 時先等對方關（對方收到 LEAVE、ROOM_FULL 會自己關），最多等這麼久
//   onMessage(fn)    收到訊息。msg 已經用 protocol.parseMessage 驗證過
//   onClose(fn)      連線被對方關掉或斷掉（自己呼叫 close 時不會觸發）
import { Game, opposite } from './game.js';
import {
  PROTO, APP_VERSION, EVENT_TYPES, randomBytes as defaultRandomBytes,
  newGameId, newToken, eventToMessage, messageToEvent,
} from './protocol.js';

/** 送出 LEAVE、ROOM_FULL 之後，等對方自己關掉連線的時間 */
export const GRACE_MS = 1500;

const EVENT_FIELDS = ['type', 'ply', 'uci', 'clock', 'reason', 'by'];
const sameEvent = (a, b) => !!a && !!b && EVENT_FIELDS.every(f => (a[f] ?? null) === (b[f] ?? null));

/**
 * status：
 *   waiting       房主等人加入；加入者連上了，等房主送 GAME_START
 *   playing       對局中（已經分出勝負也算，棋盤還留著）
 *   disconnected  對局中連線斷了（重連在里程碑 4）
 *   left          對手按了離開
 *   error         不能繼續，原因看 error：
 *                 room-full、old-version（自己版本舊）、peer-old-version（房主版本舊）、desync、protocol、closed
 *   closed        自己離開了
 */
export class Session {
  #role;
  #peerId;
  #proto;
  #color;
  #timeControl;
  #randomBytes;
  #onChange;
  #links = new Map();   // 連線 → 對方的 HELLO（還沒收到是 null）
  #link = null;         // 對手那條連線
  #peerPeerId = null;   // 對手的 peer id（里程碑 4 重連用）
  #game = null;
  #myColor = null;
  #gameId = null;
  #token = null;
  #status = 'waiting';
  #error = null;

  /**
   * @param {object} o
   * @param {'host' | 'guest'} o.role
   * @param {string} o.peerId 自己的 peer id，放進 HELLO
   * @param {'random' | 'w' | 'b'} [o.color] 房主執的顏色
   * @param {null | { initial: number, increment: number }} [o.timeControl] 房主選的時制，null 是不計時
   * @param {(n: number) => Uint8Array} [o.randomBytes] 測試時可以換成固定的亂數
   * @param {(session: Session) => void} [o.onChange] 狀態有變就呼叫，畫面據此重畫
   * @param {number} [o.proto] 協定版本，只有測試「對方版本比較舊」時才換
   */
  constructor({ role, peerId, color = 'random', timeControl = null, randomBytes = defaultRandomBytes, onChange = () => {}, proto = PROTO }) {
    if (role !== 'host' && role !== 'guest') throw new Error(`role 只能是 host 或 guest：${role}`);
    this.#role = role;
    this.#peerId = peerId;
    this.#proto = proto;
    this.#color = color;
    this.#timeControl = timeControl;
    this.#randomBytes = randomBytes;
    this.#onChange = onChange;
  }

  get role() { return this.#role; }
  get status() { return this.#status; }
  get error() { return this.#error; }
  get game() { return this.#game; }
  get myColor() { return this.#myColor; }
  get gameId() { return this.#gameId; }
  get token() { return this.#token; }
  get timeControl() { return this.#timeControl; }
  get peerPeerId() { return this.#peerPeerId; }

  /** 現在可以走棋：連線正常、輪到自己、棋局還沒結束 */
  get canMove() {
    return this.#status === 'playing' && !this.#game.over && this.#game.turn === this.#myColor;
  }

  /** 房主：每條連進來的連線都交給這裡。加入者：連上房主之後交給這裡 */
  attach(link) {
    if (this.#role === 'guest' && this.#link) throw new Error('加入者只會有一條連線');
    if (this.#status === 'error' || this.#status === 'closed') {
      link.close();
      return;
    }
    this.#links.set(link, null);
    if (this.#role === 'guest') this.#link = link;
    link.onMessage(msg => this.#receive(link, msg));
    link.onClose(() => this.#closed(link));
    link.send({ type: 'HELLO', proto: this.#proto, app: APP_VERSION, peerId: this.#peerId });
  }

  /** 自己走一步 */
  move(uci) {
    if (!this.canMove) return false;
    const e = this.#game.move(uci, null);   // 不計時：clock 是 null（棋鐘在里程碑 5）
    if (!e) return false;
    this.#sendEvent(e);
    return true;
  }

  /** 要求和棋（三次重複、50 回合） */
  claimDraw() {
    if (!this.canMove) return false;
    const e = this.#game.claimDraw();
    if (!e) return false;
    this.#sendEvent(e);
    return true;
  }

  /** 離開房間。對局還沒結束就先投降（第 8 節）。回傳的 Promise 在連線都關掉後完成 */
  leave() {
    const link = this.#link;
    const live = !!link && this.#links.has(link) && (this.#status === 'playing' || this.#status === 'waiting');
    if (live && this.#status === 'playing' && !this.#game.over) {
      const e = this.#game.resign(this.#myColor);
      if (e) link.send(eventToMessage(e, this.#game.v));
    }
    if (live) link.send({ type: 'LEAVE' });
    this.#status = 'closed';
    const closing = [...this.#links.keys()].map(l => l.close(l === link && live ? GRACE_MS : 0));
    this.#links.clear();
    this.#changed();
    return Promise.all(closing).then(() => {});
  }

  /* ─── 收訊息 ─── */

  #receive(link, msg) {
    if (!this.#links.has(link)) return;
    if (!this.#links.get(link)) return this.#hello(link, msg);
    if (link !== this.#link) return;   // 房主：沒被接受的連線，HELLO 之後送什麼都不理
    if (msg.type === 'GAME_START') return this.#gameStart(msg);
    if (msg.type === 'ROOM_FULL') return this.#role === 'guest' ? this.#fail('room-full', 0) : undefined;
    if (msg.type === 'LEAVE') return this.#peerLeft();
    if (EVENT_TYPES.has(msg.type)) return this.#event(msg);
    // 重複的 HELLO、這個版本還沒處理的訊息：忽略
  }

  #hello(link, msg) {
    if (msg.type !== 'HELLO') {
      if (msg.type === 'ROOM_FULL' && this.#role === 'guest') return this.#fail('room-full', 0);
      return this.#drop(link, 0);     // 第一則一定要是 HELLO
    }
    this.#links.set(link, msg);
    // 版本不同時雙方都會斷線，但先等一下，讓對方也收到我的 HELLO、知道是誰要重新整理
    if (msg.proto > this.#proto) return this.#fail('old-version');   // 自己比較舊：請重新整理
    if (msg.proto < this.#proto) {
      return this.#role === 'guest' ? this.#fail('peer-old-version') : this.#drop(link, GRACE_MS);
    }
    if (this.#role === 'guest') {
      this.#peerPeerId = msg.peerId;
      return;
    }
    if (this.#link) {
      // 已經有加入者：回 ROOM_FULL 再斷開（第 4 節）。帶 token 的重連在里程碑 4 處理
      link.send({ type: 'ROOM_FULL' });
      return this.#drop(link, GRACE_MS);
    }
    this.#startAsHost(link, msg);
  }

  #startAsHost(link, hello) {
    this.#link = link;
    this.#peerPeerId = hello.peerId;
    const guestColor = this.#color === 'random'
      ? (this.#randomBytes(1)[0] & 1 ? 'w' : 'b')
      : opposite(this.#color);
    this.#myColor = opposite(guestColor);
    this.#gameId = newGameId(this.#randomBytes);
    this.#token = newToken(this.#randomBytes);
    this.#game = new Game();
    this.#status = 'playing';
    link.send({ type: 'GAME_START', gameId: this.#gameId, color: guestColor, timeControl: this.#timeControl, token: this.#token });
    this.#changed();
  }

  #gameStart(msg) {
    if (this.#role !== 'guest' || this.#game) return this.#fail('protocol');   // 再來一局在里程碑 3
    this.#gameId = msg.gameId;
    this.#token = msg.token;
    this.#myColor = msg.color;
    this.#timeControl = msg.timeControl;
    this.#game = new Game();
    this.#status = 'playing';
    this.#changed();
  }

  #event(msg) {
    if (this.#status !== 'playing') return;
    const game = this.#game;
    if (!game) return this.#fail('protocol');
    const event = messageToEvent(msg, opposite(this.#myColor));
    if (msg.v <= game.v) {
      // 重複收到同一個事件：忽略。同一個編號卻不一樣：雙方同時送出事件，要進入同步（第 7 節，里程碑 4）
      return sameEvent(game.events[msg.v - 1], event) ? undefined : this.#fail('desync');
    }
    if (msg.v !== game.v + 1 || !game.apply(event)) return this.#fail('desync');   // 漏收，或事件不合法
    this.#changed();
  }

  #peerLeft() {
    this.#status = 'left';
    this.#drop(this.#link, 0);   // 對方送完 LEAVE 在等我們關
    this.#changed();
  }

  #closed(link) {
    if (!this.#links.delete(link) || link !== this.#link) return;
    if (this.#status === 'playing') {
      this.#status = 'disconnected';
      this.#changed();
    } else if (this.#status === 'waiting') {   // 加入者還沒開局就斷了
      this.#status = 'error';
      this.#error = 'closed';
      this.#changed();
    }
  }

  /* ─── 其他 ─── */

  #sendEvent(e) {
    this.#link.send(eventToMessage(e, this.#game.v));
    this.#changed();
  }

  /** 不再理這條連線，等 waitMs 讓對方先關 */
  #drop(link, waitMs) {
    this.#links.delete(link);
    link.close(waitMs);
  }

  /** 不能繼續了。waitMs：先等對方關的時間（對方還有訊息要處理時用；收到 ROOM_FULL 這種結束訊息就不用等） */
  #fail(code, waitMs = GRACE_MS) {
    if (this.#status === 'error' || this.#status === 'closed') return;
    this.#status = 'error';
    this.#error = code;
    for (const link of this.#links.keys()) link.close(waitMs);
    this.#links.clear();
    this.#changed();
  }

  #changed() {
    this.#onChange(this);
  }
}
