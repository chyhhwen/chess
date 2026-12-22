// 一場連線對局的協定邏輯（見架構文件第 4～8 節）：HELLO、GAME_START、事件收送、
// 提和、悔棋、投降、再來一局、聊天、重連與 SYNC、ROOM_FULL、LEAVE。
// 不碰 DOM、PeerJS、localStorage：連線（link）由外面給、存檔由外面存（snapshot、restore），所以可以在 node 裡用假的連線測。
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
// - 雙方同時提出（訊息在路上交錯）時以房主為準，不必等 SYNC，兩邊的紀錄也會一樣：
//   提和 → 房主直接送 ACCEPT_DRAW，加入者等著收；悔棋 → 留下房主的請求，加入者取消自己的；
//   再來一局 → 房主直接開新局
// - 斷線、對手離開、同步時，所有請求都取消
//
// 重連與同步（第 7、8 節）：
// - 斷線後由加入者重新連房主（外面負責重試）。加入者的 HELLO 帶 gameId 和 token，
//   房主驗過 token 才接受；舊的連線還沒發現斷了，就換成新的那條
// - 連上後雙方互送 SYNC（整份事件紀錄），用同一個合併函式（game.mergeLogs）算出一樣的結果。
//   房主已經開了新局（加入者沒收到再來一局的 GAME_START）時，房主先補送 GAME_START
// - 對局中收到對不上的事件（編號跳號、同一個編號內容不同、不合法）也送 SYNC。等對方的 SYNC 時鎖住操作，
//   收到的事件一律忽略（對方的 SYNC 已經包含了）。收到 SYNC 時自己還沒送過，就先回送一份
// - 斷線超過 ABANDON_MS，可以宣告勝利或和棋結束（ABANDON 事件，不送出，等重連時隨 SYNC 給對方）
//
// 棋鐘（第 7 節）：
// - 各管自己的時間：自己的時間用完由自己送 FLAG（tick）；對手的時間只是估計，倒數到 0 也不判輸，等對方送
// - 走子時帶上自己剩下的時間，對方直接採用（不能比上次回報的多，由 game.js 檢查）；SYNC 也帶自己剩下的時間
// - 連線正常、沒在同步、棋局還沒結束時才跑，輪到誰跑誰的；斷線、同步時雙方都停
import { Game, opposite, mergeLogs, sameEvent, sameLog } from './game.js';
import { Clock } from './clock.js';
import {
  PROTO, APP_VERSION, EVENT_TYPES, EMOTES, MAX_CHAT_LENGTH, randomBytes as defaultRandomBytes,
  newGameId, newToken, eventToMessage, messageToEvent,
} from './protocol.js';
import { DEFAULT_LOOK, cleanLook } from './look.js';

/** 送出 LEAVE、ROOM_FULL 之後，等對方自己關掉連線的時間 */
export const GRACE_MS = 1500;
/** 聊天紀錄最多留幾則 */
export const CHAT_LIMIT = 200;
/** 對手斷線多久之後，可以宣告勝利或和棋結束（第 8 節） */
export const ABANDON_MS = 2 * 60 * 1000;

/** 一種請求的狀態：me 是自己送出的、peer 是對方送來的，值是送出當下的 ply，沒有是 null */
const noRequest = () => ({ me: null, peer: null });

/**
 * status：
 *   waiting       房主等人加入；加入者連上了，等房主送 GAME_START
 *   playing       對局中（已經分出勝負也算，棋盤還留著，可以聊天、再來一局）。syncing 時操作先鎖住
 *   disconnected  連線斷了，等重連（從存檔恢復時也是這個狀態）；重新連上、SYNC 完才回到 playing
 *   left          對手按了離開
 *   error         不能繼續，原因看 error：room-full、old-version（自己版本舊）、peer-old-version（房主版本舊）、
 *                 gone（重連時房主那邊已經沒有這盤棋）、desync（合併後的紀錄不合法）、protocol、closed
 *   closed        自己離開了
 */
export class Session {
  #role;
  #peerId;
  #proto;
  #color;
  #timeControl;
  #variant;
  #look;                         // 自己那一隊的造型（look.js），HELLO 帶過去
  #peerLook = DEFAULT_LOOK;      // 對手的，HELLO 帶過來
  #randomBytes;
  #onChange;
  #now;
  #links = new Map();   // 連線 → 對方的 HELLO（還沒收到是 null）
  #link = null;         // 對手那條連線
  #peerPeerId = null;   // 對手的 peer id（HELLO 交換來的；重連一律由加入者連房主的固定 id，目前只是記著）
  #game = null;
  #clock = null;        // 棋鐘（clock.js），不計時是 null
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
  #syncing = null;          // 送出 SYNC、等對方的 SYNC 時：{ gameId, events, clock } 是自己送出的那份
  #disconnectedAt = null;   // 斷線的時間（#now() 的值）

  /**
   * @param {object} o
   * @param {'host' | 'guest'} o.role
   * @param {string} o.peerId 自己的 peer id，放進 HELLO
   * @param {'random' | 'w' | 'b'} [o.color] 房主執的顏色（第一局；再來一局時顏色互換）
   * @param {null | { initial: number, increment: number }} [o.timeControl] 房主選的時制，null 是不計時
   * @param {'standard' | 'hearts'} [o.variant] 房主選的玩法（game.js）
   * @param {object} [o.look] 自己那一隊的造型（look.js）
   * @param {(n: number) => Uint8Array} [o.randomBytes] 測試時可以換成固定的亂數
   * @param {(session: Session) => void} [o.onChange] 狀態有變就呼叫，畫面據此重畫
   * @param {number} [o.proto] 協定版本，只有測試「對方版本比較舊」時才換
   * @param {object} [o.restore] 從存檔恢復（snapshot() 的內容）：直接進入 disconnected，等連線
   * @param {() => number} [o.now] 現在的時間（毫秒），給棋鐘和斷線計時用。只會往前走，不受使用者調系統時間影響；測試時可以換
   */
  constructor({
    role, peerId, color = 'random', timeControl = null, variant = 'standard', look = DEFAULT_LOOK, randomBytes = defaultRandomBytes,
    onChange = () => {}, proto = PROTO, restore = null, now = () => performance.now(),
  }) {
    if (role !== 'host' && role !== 'guest') throw new Error(`role 只能是 host 或 guest：${role}`);
    this.#role = role;
    this.#peerId = peerId;
    this.#proto = proto;
    this.#color = color;
    this.#timeControl = timeControl;
    this.#variant = variant;
    this.#look = look;
    this.#randomBytes = randomBytes;
    this.#onChange = onChange;
    this.#now = now;
    if (restore) {
      this.#timeControl = restore.timeControl ?? null;
      this.#variant = restore.variant ?? 'standard';   // 以前的存檔沒有玩法，都是一般西洋棋
      this.#game = new Game({ events: restore.events, timeControl: this.#timeControl, variant: this.#variant });   // 紀錄不合法會丟錯，由呼叫的人處理
      this.#setClock(restore.clocks);
      this.#gameId = restore.gameId;
      this.#myColor = restore.myColor;
      this.#token = restore.token;
      this.#peerLook = cleanLook(restore.peerLook) ?? DEFAULT_LOOK;   // 重新連上之前，先用上次的樣子；以前的存檔沒有
      this.#status = 'disconnected';
      this.#disconnectedAt = now();
    }
  }

  get role() { return this.#role; }
  get status() { return this.#status; }
  get error() { return this.#error; }
  get game() { return this.#game; }
  get myColor() { return this.#myColor; }
  get gameId() { return this.#gameId; }
  get token() { return this.#token; }
  get timeControl() { return this.#timeControl; }
  get variant() { return this.#variant; }
  /** 自己、對手那一隊的造型（look.js）。跟著人走，再來一局換顏色時一起換邊 */
  get look() { return this.#look; }
  get peerLook() { return this.#peerLook; }
  get peerPeerId() { return this.#peerPeerId; }
  /** 正在等對方的 SYNC（操作鎖住） */
  get syncing() { return this.#syncing !== null; }
  /** 有一條連線接著（可能還在交換 HELLO、SYNC） */
  get linked() { return !!this.#link && this.#links.has(this.#link); }
  /** 雙方剩下的毫秒數 { w, b }，不計時是 null。對手的是這邊估計的，收到棋步、同步時才校正 */
  get clocks() { return this.#clock?.left ?? null; }
  /** 時間正在跑的一方；停著、不計時是 null */
  get ticking() { return this.#clock?.running ?? null; }
  /** 斷線的時間（now() 的值），沒斷線是 null */
  get disconnectedAt() { return this.#disconnectedAt; }

  /** 存檔用（第 8 節）：開局之後才有 */
  snapshot() {
    if (!this.#game || !this.#token) return null;
    return {
      role: this.#role, gameId: this.#gameId, myColor: this.#myColor, token: this.#token,
      timeControl: this.#timeControl, variant: this.#variant, events: this.#game.events, clocks: this.clocks, peerLook: this.#peerLook,
    };
  }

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

  /**
   * 最近一則提示：'draw-declined'、'undo-declined'、'undo-accepted'、
   * 'reconnected'（重新連上，棋局沒變）、'resynced'（同步之後棋局有變）或 null。棋局有新的事件就清掉
   */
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
  get canRematch() { return this.#status === 'playing' && !this.#syncing && !!this.#game?.over && !this.#rematch.me; }
  get canChat() { return this.#status === 'playing'; }
  /** 再過多久（毫秒）就可以宣告勝利；不是斷線中、棋局已經結束是 null */
  get abandonIn() {
    if (this.#status !== 'disconnected' || !this.#game || this.#game.over) return null;
    return Math.max(0, ABANDON_MS - (this.#now() - this.#disconnectedAt));
  }
  /** 對手斷線超過 ABANDON_MS：可以宣告勝利或和棋結束 */
  get canAbandon() { return this.abandonIn === 0; }

  /** 連線正常、有棋局、還沒結束、沒在同步 */
  get #inGame() { return this.#status === 'playing' && !this.#syncing && !!this.#game && !this.#game.over; }

  /**
   * 房主：每條連進來的連線都交給這裡。加入者：連上房主之後（包括重連）交給這裡。
   * peerId：自己這次的 peer id（加入者每次重連都換一個），放進 HELLO
   */
  attach(link, peerId = null) {
    if (peerId) this.#peerId = peerId;
    if (this.#status === 'error' || this.#status === 'closed' || this.#status === 'left') {
      link.close();
      return;
    }
    if (this.#role === 'guest') {
      const old = this.#link;
      if (old && this.#links.has(old)) {   // 舊的那條還沒發現斷了
        this.#links.delete(old);
        old.close();
        if (this.#status === 'playing') this.#toDisconnected();
      }
      this.#link = link;
    }
    this.#links.set(link, null);
    link.onMessage(msg => this.#receive(link, msg));
    link.onClose(() => this.#closed(link));
    const resume = this.#role === 'guest' && this.#token ? { gameId: this.#gameId, token: this.#token } : {};
    link.send({ type: 'HELLO', proto: this.#proto, app: APP_VERSION, peerId: this.#peerId, look: this.#look, ...resume });
  }

  /* ─── 自己的操作：成功回傳 true ─── */

  /**
   * 棋鐘走到現在；自己的時間用完就判超時、送出 FLAG。棋鐘在跑的時候外面要一直呼叫（至少每秒一次）。
   * 會影響勝負的操作（走子、要求和棋、同意和棋、同意悔棋）也先呼叫一次，免得時間用完了還搶在前面
   */
  tick() {
    this.#clock?.tick();
    if (this.#clock?.expired && this.#clock.running === this.#myColor) this.#act(this.#game.flag());
  }

  /** 走一步 */
  move(uci) {
    this.tick();
    return this.canMove && this.#act(this.#game.move(uci, this.clocks?.[this.#myColor] ?? null));
  }

  /** 要求和棋（三次重複、50 回合） */
  claimDraw() {
    this.tick();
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
    this.tick();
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
    this.tick();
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

  /** 對手斷線太久：宣告勝利（'win'）或和棋結束（'draw'）。這時連不到對方，重連時隨 SYNC 給對方 */
  abandon(outcome) {
    if (!this.canAbandon) return false;
    if (!this.#game.abandon(this.#myColor, outcome)) return false;
    this.#changed();
    return true;
  }

  /** 離開房間。對局還沒結束就先投降（第 8 節）。回傳的 Promise 在連線都關掉後完成 */
  leave() {
    const link = this.#link;
    const live = !!link && this.#links.has(link) && (this.#status === 'playing' || this.#status === 'waiting' || this.#status === 'disconnected');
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
      case 'ROOM_FULL': return this.#roomFull();
      case 'LEAVE': return this.#peerLeft();
      case 'SYNC': return this.#peerSync(msg);
      case 'CHAT': return this.#peerChat(msg);
    }
    // 重連、同步還沒完成：事件都在對方的 SYNC 裡，請求也過期了
    if (this.#status !== 'playing' || this.#syncing) return;
    switch (msg.type) {
      case 'OFFER_DRAW': return this.#peerOffersDraw(msg);
      case 'DECLINE_DRAW': return this.#peerDeclined('draw', msg);
      case 'REQUEST_UNDO': return this.#peerRequestsUndo(msg);
      case 'DECLINE_UNDO': return this.#peerDeclined('undo', msg);
      case 'REMATCH_OFFER': return this.#peerRematch(false);
      case 'REMATCH_ACCEPT': return this.#peerRematch(true);
    }
    if (EVENT_TYPES.has(msg.type)) return this.#event(msg);
    // 重複的 HELLO、這個版本還沒處理的訊息：忽略
  }

  #hello(link, msg) {
    if (msg.type !== 'HELLO') {
      if (msg.type === 'ROOM_FULL' && this.#role === 'guest') return this.#roomFull();
      return this.#drop(link, 0);     // 第一則一定要是 HELLO
    }
    this.#links.set(link, msg);
    // 版本不同時雙方都會斷線，但先等一下，讓對方也收到我的 HELLO、知道是誰要重新整理
    if (msg.proto > this.#proto) return this.#fail('old-version');   // 自己比較舊：請重新整理
    if (msg.proto < this.#proto) {
      return this.#role === 'guest' ? this.#fail('peer-old-version') : this.#drop(link, GRACE_MS);
    }
    if (this.#role === 'guest') {
      this.#meet(msg);
      if (this.#token) this.#startSync();   // 重連：交換 SYNC
      return;
    }
    if (this.#token || this.#link) {
      // 已經開過局：只收帶著正確 token 的重連，其他人回 ROOM_FULL 再斷開（第 4 節）
      if (!this.#token || msg.token !== this.#token) {
        link.send({ type: 'ROOM_FULL' });
        return this.#drop(link, GRACE_MS);
      }
      return this.#resumeLink(link, msg);
    }
    this.#startAsHost(link, msg);
  }

  /** 記下對手 HELLO 裡的資料（重連時可能變了） */
  #meet({ peerId, look }) {
    this.#peerPeerId = peerId;
    this.#peerLook = look ?? DEFAULT_LOOK;
  }

  /** 房主：加入者帶著正確的 token 重新連上 */
  #resumeLink(link, hello) {
    const old = this.#link;
    if (old && old !== link && this.#links.has(old)) this.#drop(old, 0);   // 舊的那條還沒發現斷了：換成新的
    this.#toDisconnected();
    this.#link = link;
    this.#meet(hello);
    if (hello.gameId !== this.#gameId) {
      // 加入者沒收到再來一局的 GAME_START：補送，再用 SYNC 補上新局的事件
      this.#send({ type: 'GAME_START', gameId: this.#gameId, color: opposite(this.#myColor), timeControl: this.#timeControl, variant: this.#variant, token: this.#token });
    }
    this.#startSync();
  }

  /** 加入者收到 ROOM_FULL：第一次加入就是房間滿了；重連時是房主那邊已經沒有這盤棋 */
  #roomFull() {
    if (this.#role === 'guest') this.#fail(this.#token ? 'gone' : 'room-full', 0);
  }

  #startAsHost(link, hello) {
    this.#link = link;
    this.#meet(hello);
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
    this.#send({ type: 'GAME_START', gameId: this.#gameId, color: guestColor, timeControl: this.#timeControl, variant: this.#variant, token: this.#token });
    this.#changed();
  }

  #gameStart(msg) {
    if (this.#role !== 'guest') return this.#fail('protocol');
    if (this.#token && msg.token !== this.#token) return this.#fail('gone');   // token 整個房間都一樣：不一樣就是別的房間了
    if (this.#game && this.#status === 'playing') {
      // 再來一局：要這局結束了、自己也提出或同意了，房主才會送
      if (this.#syncing || !this.#game.over || !this.#rematch.me) return this.#fail('protocol');
    }
    // 第一局、再來一局，或是重連時房主已經開了新局（接著會收到房主的 SYNC）
    this.#gameId = msg.gameId;
    this.#token = msg.token;
    this.#myColor = msg.color;
    this.#timeControl = msg.timeControl;
    this.#variant = msg.variant;
    this.#newGame();
    if (this.#status === 'waiting') this.#status = 'playing';
    this.#changed();
  }

  #event(msg) {
    const game = this.#game;
    if (!game) return this.#fail('protocol');
    const event = messageToEvent(msg, opposite(this.#myColor));
    if (msg.v <= game.v) {
      // 重複收到同一個事件：忽略。同一個編號卻不一樣：雙方同時送出事件，進入同步（第 7 節）
      return sameEvent(game.events[msg.v - 1], event) ? undefined : this.#startSync();
    }
    if (msg.v !== game.v + 1) return this.#startSync();   // 漏收
    // 同意和棋、同意悔棋：自己要有還有效的請求，沒有就是兩邊對不上
    if (msg.type === 'ACCEPT_DRAW' && this.#offer.me === null) return this.#startSync();
    if (msg.type === 'ACCEPT_UNDO' && this.#undo.me === null) return this.#startSync();
    if (!game.apply(event)) return this.#startSync();      // 事件不合法
    this.#afterEvent(event);
    this.#changed();
  }

  /** 送出自己的 SYNC（整份事件紀錄），鎖住操作等對方的 SYNC */
  #startSync() {
    if (this.#syncing) return;
    this.#syncing = { gameId: this.#gameId, events: this.#game.events, clock: this.clocks?.[this.#myColor] ?? null };
    this.#clearRequests();
    this.#send({ type: 'SYNC', ...this.#syncing });
    this.#changed();   // 棋鐘也跟著停
  }

  /** 收到對方的 SYNC：自己還沒送過就先回送，然後合併。兩邊用一樣的兩份紀錄算，結果必定一樣 */
  #peerSync(msg) {
    if (this.#status !== 'playing' && this.#status !== 'disconnected') return;
    if (!this.#game) return this.#fail('protocol');
    if (!this.#syncing) this.#startSync();
    const mine = this.#syncing;
    this.#syncing = null;
    const [host, guest] = this.#role === 'host' ? [mine, msg] : [msg, mine];
    // 不同局：以房主的為準（新局只有房主能開；房主會先補送 GAME_START）
    if (host.gameId !== this.#gameId) return this.#fail('protocol');
    const sameGame = host.gameId === guest.gameId;
    const events = sameGame ? mergeLogs(host.events, guest.events) : host.events;
    let game;
    try {
      game = new Game({ events, timeControl: this.#timeControl, variant: this.#variant });
    } catch {
      return this.#fail('desync');   // 合併後不合法（例如雙方的程式版本不一樣）
    }
    const changed = !sameLog(game.events, this.#game.events);
    const reconnected = this.#status === 'disconnected';
    this.#game = game;
    const hostColor = this.#role === 'host' ? this.#myColor : opposite(this.#myColor);
    this.#setClock({ [hostColor]: host.clock, [opposite(hostColor)]: sameGame ? guest.clock : null });   // 不同局：加入者報的是上一局的時間
    this.#status = 'playing';
    this.#disconnectedAt = null;
    this.#clearRequests();
    this.#blocked = {};
    this.#notice = changed ? 'resynced' : reconnected ? 'reconnected' : null;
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
    this.#link = null;
    if (this.#status === 'playing' || this.#status === 'disconnected') {
      this.#toDisconnected();
      this.#changed();
    } else if (this.#status === 'waiting') {   // 加入者還沒開局就斷了
      this.#status = 'error';
      this.#error = 'closed';
      this.#changed();
    }
  }

  /* ─── 其他 ─── */

  /** 連線斷了（或換成新的連線）：清掉請求、中止同步，記下斷線的時間（已經在斷線中就不改） */
  #toDisconnected() {
    if (this.#status === 'playing') this.#disconnectedAt = this.#now();
    this.#status = 'disconnected';
    this.#syncing = null;
    this.#clearRequests();
    this.#runClock();
  }

  /** 自己產生的事件：送出去。e 是 null（不合法）時什麼都不做，回傳 false */
  #act(e) {
    if (!e) return false;
    this.#send(eventToMessage(e, this.#game.v));
    this.#afterEvent(e);
    this.#changed();
    return true;
  }

  /** 套用一個事件（自己的或對方的）之後：更新棋鐘、清掉失效的請求、更新提示 */
  #afterEvent(e) {
    this.#clock?.apply(e);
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
    this.#game = new Game({ timeControl: this.#timeControl, variant: this.#variant });
    this.#setClock(null);
    this.#offer = noRequest();
    this.#undo = noRequest();
    this.#rematch = { me: false, peer: false };
    this.#blocked = {};
    this.#notice = null;
  }

  /**
   * 重設棋鐘（停著）：開新局、從存檔恢復、同步之後。雙方剩下的時間照 left，但不能比紀錄裡最後回報的多；
   * 沒有（或看不懂）就照紀錄裡最後回報的
   */
  #setClock(left) {
    const last = this.#game.clocks;   // 不計時是 null
    const pick = c => (Number.isSafeInteger(left?.[c]) && left[c] >= 0 ? Math.min(left[c], last[c]) : last[c]);
    this.#clock = last && new Clock({ w: pick('w'), b: pick('b') }, this.#now);
  }

  /** 棋鐘照現在的狀態跑：可以下棋時輪到誰就跑誰的，其他時候（斷線、同步中、結束了）雙方都停 */
  #runClock() {
    this.#clock?.run(this.#inGame ? this.#game.onClock : null);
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
    this.#syncing = null;
    this.#clearRequests();
    for (const link of this.#links.keys()) link.close(waitMs);
    this.#links.clear();
    this.#changed();
  }

  #changed() {
    this.#runClock();
    this.#onChange(this);
  }
}
