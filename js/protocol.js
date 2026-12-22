// 連線協定：版本、房間碼、隨機 id、訊息格式驗證（見架構文件第 4、6 節）。
// 純函式，不碰 DOM 和網路，可以用 node --test 測。
import { cleanLook } from './look.js';

/** 協定版本：訊息格式一改就加 1。雙方不同時，版本舊的一方會被提示重新整理 */
export const PROTO = 6;
/** 程式版本，只放在 HELLO 裡方便除錯 */
export const APP_VERSION = '0.7.0';
/** 房主的 peer id 前綴，避免跟別人的 PeerJS 專案撞名 */
export const PEER_PREFIX = 'p2pchess-';
/** 對方送來的訊息最多幾個字元。SYNC 會帶整份事件紀錄，留寬一點 */
export const MAX_MESSAGE_LENGTH = 256 * 1024;
/** SYNC 的事件紀錄最多幾個事件（一般對局幾百個；訊息長度另外有上限） */
export const MAX_EVENTS = 5000;

/** 聊天一則最多幾個字（UTF-16 字元數，跟 <input maxlength> 算法一樣） */
export const MAX_CHAT_LENGTH = 200;
/** 快速表情的代號（圖在 pieces/emotes.js） */
export const EMOTES = ['happy', 'surprised', 'thinking', 'crying', 'angry', 'love'];

/** 玩法的代號（規則在 game.js）：standard 一般西洋棋、hearts 三滴血 */
export const VARIANTS = ['standard', 'hearts'];

/* ─── 房間碼 ─── */

const ROOM_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';   // 31 個字，排除容易看錯的 0/O、1/I/L
export const ROOM_CODE_LENGTH = 6;
const ROOM_CODE = new RegExp(`^[${ROOM_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

/** 安全的亂數（瀏覽器和 Node 都有 crypto.getRandomValues） */
export const randomBytes = n => crypto.getRandomValues(new Uint8Array(n));

/** 產生房間碼 */
export function newRoomCode(rand = randomBytes) {
  let code = '';
  while (code.length < ROOM_CODE_LENGTH) {
    for (const b of rand(ROOM_CODE_LENGTH)) {
      // 248 = 31 × 8：捨棄 248～255，每個字出現的機率才會一樣
      if (b < 248 && code.length < ROOM_CODE_LENGTH) code += ROOM_ALPHABET[b % ROOM_ALPHABET.length];
    }
  }
  return code;
}

/** 使用者輸入的房間碼或整個邀請連結 → 房間碼。不分大小寫、可以夾空白或連字號；看不懂回傳 null */
export function parseRoomCode(input) {
  let s = String(input ?? '').trim();
  const hash = s.lastIndexOf('#');
  if (hash >= 0) s = s.slice(hash + 1);
  s = s.replace(/[\s-]/g, '').toUpperCase();
  return ROOM_CODE.test(s) ? s : null;
}

export const hostPeerId = code => PEER_PREFIX + code;

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
/** 每一局的 id：16 個十六進位字元 */
export const newGameId = (rand = randomBytes) => hex(rand(8));
/** 房主給加入者的 token：32 個十六進位字元，重連時用來證明是原本的加入者 */
export const newToken = (rand = randomBytes) => hex(rand(16));

/* ─── 訊息格式 ─── */

const isObject = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const int = (min = 0) => v => Number.isSafeInteger(v) && v >= min;
const text = re => v => typeof v === 'string' && re.test(v);
const oneOf = (...values) => v => values.includes(v);
const nullOr = check => v => v === null || check(v);
const optional = check => v => v === undefined || check(v);

const UCI = text(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const GAME_ID = text(/^[0-9a-f]{16}$/);
const TOKEN = text(/^[0-9a-f]{32}$/);
const CHAT_TEXT = v => typeof v === 'string' && v.length <= MAX_CHAT_LENGTH && v.trim() !== '';
const COLOR = oneOf('w', 'b');
/** 時制格式對不對：null 是不計時；{ initial, increment } 單位是毫秒 */
export const isTimeControl = nullOr(v => isObject(v) && int(1)(v.initial) && int(0)(v.increment));

export const isVariant = oneOf(...VARIANTS);

/**
 * 事件紀錄裡每種事件的欄位（game.js 開頭有說明）。by 是送出的一方；
 * ABANDON 是對手斷線太久時留下的一方記的（outcome：win 宣告勝利、draw 和棋結束），只會出現在 SYNC 裡
 */
const LOG_FIELDS = {
  MOVE: { ply: int(1), uci: UCI, clock: nullOr(int(0)), by: COLOR },
  ACCEPT_UNDO: { ply: int(0), by: COLOR },
  ACCEPT_DRAW: { ply: int(0), by: COLOR },
  CLAIM_DRAW: { ply: int(0), reason: oneOf('threefold', 'fifty'), by: COLOR },
  RESIGN: { ply: int(0), by: COLOR },
  FLAG: { ply: int(0), by: COLOR },
  ABANDON: { ply: int(0), outcome: oneOf('win', 'draw'), by: COLOR },
};

/** 事件紀錄裡的一個事件 → 只留認得的欄位的新物件；格式不對回傳 null（規則對不對由 game.js 判斷） */
export function cleanEvent(e) {
  if (!isObject(e) || typeof e.type !== 'string' || !Object.hasOwn(LOG_FIELDS, e.type)) return null;
  const out = { type: e.type };
  for (const [name, check] of Object.entries(LOG_FIELDS[e.type])) {
    if (!check(e[name])) return null;
    out[name] = e[name];
  }
  return out;
}

const EVENT_LOG = v => Array.isArray(v) && v.length <= MAX_EVENTS && v.every(e => cleanEvent(e) !== null);

/** 每種訊息的欄位。會改變棋局的訊息（事件）帶 v、ply；請求帶送出當下的 ply（第 7 節） */
const FIELDS = {
  HELLO: {
    proto: int(1),
    app: text(/^[\w.+-]{1,32}$/),
    peerId: text(/^[\w-]{1,64}$/),
    gameId: optional(GAME_ID),     // 加入者重連時才帶
    token: optional(TOKEN),
  },   // 還有 look：自己那一隊的造型（look.js），見 parseMessage
  ROOM_FULL: {},
  GAME_START: { gameId: GAME_ID, color: oneOf('w', 'b'), timeControl: isTimeControl, variant: isVariant, token: TOKEN },   // color：加入者執的顏色
  MOVE: { v: int(1), ply: int(1), uci: UCI, clock: nullOr(int(0)) },
  OFFER_DRAW: { ply: int(0) },
  ACCEPT_DRAW: { v: int(1), ply: int(0) },
  DECLINE_DRAW: { ply: int(0) },
  CLAIM_DRAW: { v: int(1), ply: int(0), reason: oneOf('threefold', 'fifty') },
  REQUEST_UNDO: { ply: int(1) },
  ACCEPT_UNDO: { v: int(1), ply: int(0) },
  DECLINE_UNDO: { ply: int(1) },
  RESIGN: { v: int(1), ply: int(0) },
  FLAG: { v: int(1), ply: int(0) },   // 自己的時間用完
  REMATCH_OFFER: {},
  REMATCH_ACCEPT: {},
  CHAT: { text: optional(CHAT_TEXT), emote: optional(oneOf(...EMOTES)) },
  SYNC: { gameId: GAME_ID, events: EVENT_LOG, clock: nullOr(int(0)) },   // clock：自己剩下的毫秒數，不計時是 null
  LEAVE: {},
  PING: { t: int(0) },   // 偵測斷線（net.js 自己處理，不會交給 session.js）
  PONG: { t: int(0) },
};

/** 欄位之外的整則檢查 */
const WHOLE = {
  CHAT: m => (m.text === undefined) !== (m.emote === undefined),   // 文字和表情剛好帶一個
};

/** 事件：會改變棋局狀態、要加進事件紀錄的訊息 */
export const EVENT_TYPES = new Set(['MOVE', 'ACCEPT_UNDO', 'ACCEPT_DRAW', 'CLAIM_DRAW', 'RESIGN', 'FLAG']);

/**
 * 對方送來的原始字串 → 驗證過的訊息物件，只留認得的欄位；格式不對回傳 null。
 * 協定版本不同的 HELLO 只取 proto：別的版本欄位可能不一樣，但還是要看得出版本，才能提示重新整理。
 * HELLO 的 look（造型）看不懂時是 null，不會整則不收：造型不影響下棋，對方的網頁多了新的裝飾也照樣能連
 */
export function parseMessage(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_LENGTH) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data) || typeof data.type !== 'string' || !Object.hasOwn(FIELDS, data.type)) return null;
  if (data.type === 'HELLO' && int(1)(data.proto) && data.proto !== PROTO) return { type: 'HELLO', proto: data.proto };
  const msg = { type: data.type };
  for (const [name, check] of Object.entries(FIELDS[data.type])) {
    const value = data[name];
    if (!check(value)) return null;
    if (value !== undefined) msg[name] = value;
  }
  if (WHOLE[msg.type] && !WHOLE[msg.type](msg)) return null;
  if (msg.timeControl) msg.timeControl = { initial: msg.timeControl.initial, increment: msg.timeControl.increment };
  if (msg.events) msg.events = msg.events.map(cleanEvent);
  if (msg.type === 'HELLO') msg.look = cleanLook(data.look);
  return msg;
}

/** 事件紀錄裡的事件 → 要送出的訊息（拿掉 by，加上 v） */
export function eventToMessage({ type, by, ...fields }, v) {
  return { type, v, ...fields };
}

/** 收到的事件訊息 → 事件紀錄裡的事件（拿掉 v，加上是誰送的） */
export function messageToEvent({ v, ...fields }, by) {
  return { ...fields, by };
}
