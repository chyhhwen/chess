// 一場連線對局的協定邏輯（見架構文件第 4～8 節）：HELLO、GAME_START、事件收送、
// 提和、悔棋、投降、再來一局、聊天、ROOM_FULL、LEAVE。
// 不碰 DOM 也不碰 PeerJS：連線（link）由外面給，所以可以在 node 裡用假的連線測。
//
// link 要提供：
//   send(msg)        送出訊息物件
//   close(waitMs)    關閉連線，回傳 Promise。waitMs > 0 時先等對方關（對方收到 LEAVE、ROOM_FULL 會自己關），最多等這麼久
//   onMessage(fn)    收到訊息。msg 已經用 protocol.parseMessage 驗證過
//   onClose(fn)      連線被對方關掉或斷掉（自己呼叫 close 時不會觸發）
//
// 提和、悔棋、再來一局是「請求」，不改變棋局（第 7 節）：
// - 請求帶送出當下的 ply；收到時 ply 對不上（中間有人走過、悔過棋）就是過期的，直接忽略
// - 提和：被提和的一方走子或拒絕就失效，提和方自己走子不影響。悔棋：任何一方走子就失效
// - 被拒絕之後，棋局有新的事件之前不能再提同一種請求；收到的一方也照這個規則擋，免得被洗版
// - 雙方同時提出（訊息在路上交錯）時以房主為準，不必等 SYNC（里程碑 4），兩邊的紀錄也會一樣：
//   提和 → 房主直接送 ACCEPT_DRAW，加入者等著收；悔棋 → 留下房主的請求，加入者取消自己的；
//   再來一局 → 房主直接開新局
// - 斷線、對手離開時，所有請求都取消
import { Game, opposite } from './game.js';
import {
  PROTO, APP_VERSION, EVENT_TYPES, EMOTES, MAX_CHAT_LENGTH, randomBytes as defaultRandomBytes,
  newGameId, newToken, eventToMessage, messageToEvent,
} from './protocol.js';

/** 送出 LEAVE、ROOM_FULL 之後，等對方自己關掉連線的時間 */
export const GRACE_MS = 1500;
/** 聊天紀錄最多留幾則 */
export const CHAT_LIMIT = 200;

const EVENT_FIELDS = ['type', 'ply', 'uci', 'clock', 'reason', 'by'];
const sameEvent = (a, b) => !!a && !!b && EVENT_FIELDS.every(f => (a[f] ?? null) === (b[f] ?? null));

/** 一種請求的狀態：me 是自己送出的、peer 是對方送來的，值是送出當下的 ply，沒有是 null */
const noRequest = () => ({ me: null, peer: null });

/**
 * status：
 *   waiting       房主等人加入；加入者連上了，等房主送 GAME_START
 *   playing       對局中（已經分出勝負也算，棋盤還留著，可以聊天、再來一局）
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
  #offer = noRequest();                    // 提和
  #undo = noRequest();                     // 悔棋
  #rematch = { me: false, peer: false };   // 再來一局
  #blocked = {};                           // 請求被拒絕時的事件數 v：draw、undo 是自己不能再提，peerDraw、peerUndo 是不收對方的
  #notice = null;
  #chat = [];
  #chatSeq = 0;

  /**
   * @param {object} o
   * @param {'host' | 'guest'} o.role
   * @param {string} o.peerId 自己的 peer id，放進 HELLO
   * @param {'random' | 'w' | 'b'} [o.color] 房主執的顏色（第一局；再來一局時顏色互換）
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

  /** 還沒回應的請求：me 是自己提的、peer 是對方提的 */
  get requests() {
    return {
      draw: { me: this.#offer.me !== null, peer: this.#offer.peer !== null },
      undo: { me: this.#undo.me !== null, peer: this.#undo.peer !== null },
      rematch: { ...this.#rematch },
    };
  }

  /** 對方要求悔棋的話，同意後會退幾個半回合（1 或 2）；沒有請求是 0 */
  get undoSteps() {
    return this.#undo.peer === null ? 0 : this.#game.ply - this.#game.undoTarget(opposite(this.#myColor));
  }

  /** 最近一則提示：'draw-declined'、'undo-declined'、'undo-accepted' 或 null。棋局有新的事件就清掉 */
  get notice() { return this.#notice; }

  /** 聊天紀錄（複本）：{ id, from: 'me' | 'peer', color: 送出時執的顏色, text 或 emote } */
  get chat() { return this.#chat.map(m => ({ ...m })); }

  /** 現在可以走棋：連線正常、輪到自己、棋局還沒結束 */
  get canMove() { return this.#inGame && this.#game.turn === this.#myColor; }
  /** 可以提和：對方提和時不行，要回應對方的（同意或拒絕） */
  get canOfferDraw() {
    return this.#inGame && this.#offer.me === null && this.#offer.peer === null && this.#blocked.draw !== this.#game.v;
  }
  get canRequestUndo() {
    return this.#inGame && this.#undo.me === null && this.#undo.peer === null
      && this.#blocked.undo !== this.#game.v && this.#game.undoTarget(this.#myColor) !== null;
  }
  get canResign() { return this.#inGame; }
  /** 可以按「再來一局」：這局結束了、對手還在、自己還沒按過（對方先提的話，按了就是同意） */
  get canRematch() { return this.#status === 'playing' && !!this.#game?.over && !this.#rematch.me; }
  get canChat() { return this.#status === 'playing'; }

  /** 連線正常、有棋局、還沒結束 */
  get #inGame() { return this.#status === 'playing' && !!this.#game && !this.#game.over; }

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

  /* ─── 自己的操作：成功回傳 true ─── */

  /** 走一步 */
  move(uci) {
    if (!this.canMove) return false;
    return this.#act(this.#game.move(uci, null));   // 不計時：clock 是 null（棋鐘在里程碑 5）
  }

  /** 要求和棋（三次重複、50 回合） */
  claimDraw() {
    return this.canMove && this.#act(this.#game.claimDraw());
  }

  /** 投降 */
  resign() {
    return this.canResign && this.#act(this.#game.resign(this.#myColor));
  }

  /** 提和；對方已經提和的話就是同意 */
  offerDraw() {
    if (this.#inGame && this.#offer.peer !== null) return this.acceptDraw();
    if (!this.canOfferDraw) return false;
    this.#offer.me = this.#game.ply;
    this.#notice = null;
    this.#send({ type: 'OFFER_DRAW', ply: this.#game.ply });
    this.#changed();
    return true;
  }

  /** 同意對方的提和。雙方同時提和時，加入者不能同意，要等房主送來的 ACCEPT_DRAW */
  acceptDraw() {
    if (!this.#inGame || this.#offer.peer === null || this.#offer.me !== null) return false;
    return this.#act(this.#game.acceptDraw(this.#myColor));
  }

  declineDraw() {
    if (!this.#inGame || this.#offer.peer === null) return false;
    this.#send({ type: 'DECLINE_DRAW', ply: this.#offer.peer });
    this.#offer.peer = null;
    this.#blocked.peerDraw = this.#game.v;
    this.#changed();
    return true;
  }

  /** 要求悔棋：輪到對方時退 1 個半回合，輪到自己時退 2 個（game.undoTarget） */
  requestUndo() {
    if (!this.canRequestUndo) return false;
    this.#undo.me = this.#game.ply;
    this.#notice = null;
    this.#send({ type: 'REQUEST_UNDO', ply: this.#game.ply });
    this.#changed();
    return true;
  }

  acceptUndo() {
    if (!this.#inGame || this.#undo.peer === null) return false;
    return this.#act(this.#game.acceptUndo(opposite(this.#myColor)));
  }

  declineUndo() {
    if (!this.#inGame || this.#undo.peer === null) return false;
    this.#send({ type: 'DECLINE_UNDO', ply: this.#undo.peer });
    this.#undo.peer = null;
    this.#blocked.peerUndo = this.#game.v;
    this.#changed();
    return true;
  }

  /** 提出再來一局；對方已經提了就是同意。雙方都同意後由房主開新局（顏色互換） */
  rematch() {
    if (!this.canRematch) return false;
    this.#rematch.me = true;
    if (this.#rematch.peer && this.#role === 'host') {
      this.#hostRematch();
      return true;
    }
    this.#send({ type: this.#rematch.peer ? 'REMATCH_ACCEPT' : 'REMATCH_OFFER' });
    this.#changed();
    return true;
  }

  /** 送出聊天文字：前後的空白會去掉，最多 MAX_CHAT_LENGTH 字 */
  sendChat(text) {
    const t = String(text ?? '').trim();
    if (!this.canChat || !t || t.length > MAX_CHAT_LENGTH) return false;
    this.#send({ type: 'CHAT', text: t });
    this.#addChat('me', { text: t });
    return true;
  }

  /** 送出快速表情（代號見 protocol.EMOTES） */
  sendEmote(emote) {
    if (!this.canChat || !EMOTES.includes(emote)) return false;
    this.#send({ type: 'CHAT', emote });
    this.#addChat('me', { emote });
    return true;
  }

  /** 離開房間。對局還沒結束就先投降（第 8 節）。回傳的 Promise 在連線都關掉後完成 */
  leave() {
    const link = this.#link;
    const live = !!link && this.#links.has(link) && (this.#status === 'playing' || this.#status === 'waiting');
    if (live && this.#inGame) {
      const e = this.#game.resign(this.#myColor);
      if (e) link.send(eventToMessage(e, this.#game.v));
    }
    if (live) link.send({ type: 'LEAVE' });
    this.#status = 'closed';
    this.#clearRequests();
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
    switch (msg.type) {
      case 'GAME_START': return this.#gameStart(msg);
      case 'ROOM_FULL': return this.#role === 'guest' ? this.#fail('room-full', 0) : undefined;
      case 'LEAVE': return this.#peerLeft();
      case 'OFFER_DRAW': return this.#peerOffersDraw(msg);
      case 'DECLINE_DRAW': return this.#peerDeclined('draw', msg);
      case 'REQUEST_UNDO': return this.#peerRequestsUndo(msg);
      case 'DECLINE_UNDO': return this.#peerDeclined('undo', msg);
      case 'REMATCH_OFFER': return this.#peerRematch(false);
      case 'REMATCH_ACCEPT': return this.#peerRematch(true);
      case 'CHAT': return this.#peerChat(msg);
    }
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
    this.#token = newToken(this.#randomBytes);
    this.#status = 'playing';
    this.#hostStartGame(guestColor);
  }

  /** 房主：雙方都同意再來一局 → 顏色互換、開新局 */
  #hostRematch() {
    const guestColor = this.#myColor;
    this.#myColor = opposite(guestColor);
    this.#hostStartGame(guestColor);
  }

  #hostStartGame(guestColor) {
    this.#gameId = newGameId(this.#randomBytes);
    this.#newGame();
    this.#send({ type: 'GAME_START', gameId: this.#gameId, color: guestColor, timeControl: this.#timeControl, token: this.#token });
    this.#changed();
  }

  #gameStart(msg) {
    if (this.#role !== 'guest') return this.#fail('protocol');
    if (this.#game) {
      // 再來一局：要這局結束了、自己也提出或同意了，房主才會送；token 整個房間都一樣
      if (!this.#game.over || !this.#rematch.me || msg.token !== this.#token) return this.#fail('protocol');
    }
    this.#gameId = msg.gameId;
    this.#token = msg.token;
    this.#myColor = msg.color;
    this.#timeControl = msg.timeControl;
    this.#newGame();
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
    if (msg.v !== game.v + 1) return this.#fail('desync');   // 漏收
    // 同意和棋、同意悔棋：自己要有還有效的請求
    if (msg.type === 'ACCEPT_DRAW' && this.#offer.me === null) return this.#fail('desync');
    if (msg.type === 'ACCEPT_UNDO' && this.#undo.me === null) return this.#fail('desync');
    if (!game.apply(event)) return this.#fail('desync');      // 事件不合法
    this.#afterEvent(event);
    this.#changed();
  }

  #peerOffersDraw({ ply }) {
    const game = this.#game;
    if (!this.#inGame || ply !== game.ply || this.#offer.peer !== null || this.#blocked.peerDraw === game.v) return;
    if (this.#offer.me !== null && this.#role === 'host') {
      this.#act(game.acceptDraw(this.#myColor));   // 雙方同時提和：房主直接同意
      return;
    }
    this.#offer.peer = ply;
    this.#changed();
  }

  #peerRequestsUndo({ ply }) {
    const game = this.#game;
    if (!this.#inGame || ply !== game.ply || this.#undo.peer !== null || this.#blocked.peerUndo === game.v) return;
    if (game.undoTarget(opposite(this.#myColor)) === null) return;   // 對方沒有棋可以悔
    if (this.#undo.me !== null) {
      if (this.#role === 'host') return;   // 雙方同時要求悔棋：以房主的為準
      this.#undo.me = null;
    }
    this.#undo.peer = ply;
    this.#changed();
  }

  /** 對方拒絕了我的提和（kind = 'draw'）或悔棋（'undo'）。ply 要跟我送出的一樣，不然是過期的 */
  #peerDeclined(kind, { ply }) {
    const req = kind === 'draw' ? this.#offer : this.#undo;
    if (!this.#inGame || req.me !== ply) return;
    req.me = null;
    this.#blocked[kind] = this.#game.v;
    this.#notice = `${kind}-declined`;
    this.#changed();
  }

  #peerRematch(accept) {
    if (this.#status !== 'playing' || !this.#game?.over) return;
    if (accept && !this.#rematch.me) return;   // 我沒提過，不理
    this.#rematch.peer = true;
    if (this.#role === 'host' && this.#rematch.me) return this.#hostRematch();   // 對方同意了，或雙方同時提出
    this.#changed();
  }

  #peerChat(msg) {
    if (this.#status !== 'playing') return;
    this.#addChat('peer', msg.emote ? { emote: msg.emote } : { text: msg.text.trim() });
  }

  #peerLeft() {
    this.#status = 'left';
    this.#clearRequests();
    this.#drop(this.#link, 0);   // 對方送完 LEAVE 在等我們關
    this.#changed();
  }

  #closed(link) {
    if (!this.#links.delete(link) || link !== this.#link) return;
    if (this.#status === 'playing') {
      this.#status = 'disconnected';
      this.#clearRequests();
      this.#changed();
    } else if (this.#status === 'waiting') {   // 加入者還沒開局就斷了
      this.#status = 'error';
      this.#error = 'closed';
      this.#changed();
    }
  }

  /* ─── 其他 ─── */

  /** 自己產生的事件：送出去。e 是 null（不合法）時什麼都不做，回傳 false */
  #act(e) {
    if (!e) return false;
    this.#send(eventToMessage(e, this.#game.v));
    this.#afterEvent(e);
    this.#changed();
    return true;
  }

  /** 套用一個事件（自己的或對方的）之後：清掉失效的請求、更新提示 */
  #afterEvent(e) {
    const mine = e.by === this.#myColor;
    if (this.#game.over || e.type === 'ACCEPT_UNDO') {
      this.#offer = noRequest();
      this.#undo = noRequest();
    } else if (e.type === 'MOVE') {
      this.#undo = noRequest();
      if (mine) this.#offer.peer = null;   // 我走了：等於拒絕對方的提和
      else this.#offer.me = null;          // 對方走了：我的提和失效
    }
    this.#notice = e.type === 'ACCEPT_UNDO' && !mine ? 'undo-accepted' : null;
  }

  /** 開新局（第一局或再來一局）：清掉上一局的請求和提示，聊天留著 */
  #newGame() {
    this.#game = new Game();
    this.#offer = noRequest();
    this.#undo = noRequest();
    this.#rematch = { me: false, peer: false };
    this.#blocked = {};
    this.#notice = null;
  }

  #clearRequests() {
    this.#offer = noRequest();
    this.#undo = noRequest();
    this.#rematch = { me: false, peer: false };
  }

  #addChat(from, content) {
    const color = from === 'me' ? this.#myColor : opposite(this.#myColor);
    this.#chat.push({ id: ++this.#chatSeq, from, color, ...content });
    if (this.#chat.length > CHAT_LIMIT) this.#chat.shift();
    this.#changed();
  }

  #send(msg) {
    this.#link?.send(msg);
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
    this.#clearRequests();
    for (const link of this.#links.keys()) link.close(waitMs);
    this.#links.clear();
    this.#changed();
  }

  #changed() {
    this.#onChange(this);
  }
}
