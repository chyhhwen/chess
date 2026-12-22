// 存檔（架構文件第 8 節）：線上對局存在 localStorage，這個分頁是哪一盤記在 sessionStorage。
// 全部包 try/catch：無痕模式、空間滿了、被瀏覽器停用時都只是存不了，不會讓網頁壞掉。
//
// localStorage 的 key 是 p2pchess:<房間碼>:<角色>，值是 Session.snapshot() 加上 roomCode、savedAt。
// 同一個瀏覽器開兩個分頁測試（一個房主、一個加入者）時才不會互相覆蓋。
// sessionStorage 每個分頁各自獨立、重新整理後還在，用來記「這個分頁是哪一盤」，重新整理後自動接回去。
import { parseRoomCode, isTimeControl, isVariant } from './protocol.js';
import { DEFAULT_LOOK, cleanLook } from './look.js';

const PREFIX = 'p2pchess:';
const TAB_KEY = `${PREFIX}tab`;
/** 棋盤用 2D 還是 3D（每個瀏覽器記一次，不跟著棋局） */
const VIEW_KEY = `${PREFIX}view`;
/** 3D 過場（吃子、升變、結局）要不要播（每個瀏覽器記一次；沒存過是要播） */
const CINE_KEY = `${PREFIX}cine`;
/** 背景音樂、音效要不要開（每個瀏覽器記一次；沒存過是開） */
const MUSIC_KEY = `${PREFIX}music`;
const SOUND_KEY = `${PREFIX}sound`;
/** 自定義的隊伍（look.js），每個瀏覽器記一份 */
const LOOK_KEY = `${PREFIX}look`;
const GAME_KEY = /^p2pchess:([A-Z0-9]{6}):(host|guest)$/;
/** 存檔格式的版本：改到讀不懂舊存檔時加 1，舊的直接丟掉（只是多了欄位、舊存檔還能用就不用加） */
const VERSION = 1;

/** 超過這麼久的存檔不自動接回去，改在大廳問要不要繼續（第 8 節） */
export const AUTO_RESUME_MS = 24 * 60 * 60 * 1000;
/** 超過這麼久的存檔直接刪掉 */
export const EXPIRE_MS = 7 * 24 * 60 * 60 * 1000;

const keyOf = (code, role) => `${PREFIX}${code}:${role}`;
const isRole = r => r === 'host' || r === 'guest';

/** 拿 localStorage／sessionStorage；被停用時光是讀這個屬性就會丟錯 */
function store(name) {
  try {
    return globalThis[name] ?? null;
  } catch {
    return null;
  }
}

/** 存檔字串 → 存檔物件；看不懂、版本不對、跟 key 對不上都回傳 null。事件紀錄合不合法由 Session 檢查 */
function parseSave(raw, code, role) {
  let s;
  try {
    s = JSON.parse(raw);
  } catch {
    return null;
  }
  const ok = s && typeof s === 'object' && s.version === VERSION && s.roomCode === code && s.role === role
    && Number.isFinite(s.savedAt) && typeof s.gameId === 'string' && typeof s.token === 'string'
    && (s.myColor === 'w' || s.myColor === 'b') && isTimeControl(s.timeControl ?? null) && isVariant(s.variant ?? 'standard') && Array.isArray(s.events);
  return ok ? s : null;
}

/** 存一盤棋。save 要有 roomCode、role 和 Session.snapshot() 的欄位。存不了回傳 false */
export function saveGame(save, now = Date.now()) {
  try {
    const ls = store('localStorage');
    if (!ls) return false;
    ls.setItem(keyOf(save.roomCode, save.role), JSON.stringify({ ...save, version: VERSION, savedAt: now }));
    return true;
  } catch {
    return false;
  }
}

/** 讀一盤棋；沒有或看不懂回傳 null */
export function loadGame(code, role) {
  try {
    const raw = store('localStorage')?.getItem(keyOf(code, role));
    return raw ? parseSave(raw, code, role) : null;
  } catch {
    return null;
  }
}

export function removeGame(code, role) {
  try {
    store('localStorage')?.removeItem(keyOf(code, role));
  } catch {
    // 刪不了就算了
  }
}

/** 所有存檔，新的在前。順便刪掉太舊、看不懂的存檔 */
export function listGames(now = Date.now()) {
  const out = [];
  try {
    const ls = store('localStorage');
    if (!ls) return out;
    for (let i = ls.length - 1; i >= 0; i--) {   // 倒著走，中途刪掉也不會跳過
      const m = GAME_KEY.exec(ls.key(i) ?? '');
      if (!m || parseRoomCode(m[1]) !== m[1]) continue;
      const save = parseSave(ls.getItem(m[0]), m[1], m[2]);
      if (!save || now - save.savedAt > EXPIRE_MS) ls.removeItem(m[0]);
      else out.push(save);
    }
  } catch {
    // 讀到一半出錯：有多少算多少
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

/** 這個分頁現在在哪一盤：{ code, role } 或 null */
export function getTab() {
  try {
    const t = JSON.parse(store('sessionStorage')?.getItem(TAB_KEY) ?? 'null');
    return t && parseRoomCode(t.code) === t.code && isRole(t.role) ? { code: t.code, role: t.role } : null;
  } catch {
    return null;
  }
}

export function setTab(code, role) {
  try {
    store('sessionStorage')?.setItem(TAB_KEY, JSON.stringify({ code, role }));
  } catch {
    // 存不了：重新整理後就不會自動接回去，要從大廳繼續
  }
}

export function clearTab() {
  try {
    store('sessionStorage')?.removeItem(TAB_KEY);
  } catch {
    // 刪不了就算了
  }
}

/** 棋盤要用 '2d' 還是 '3d'；沒存過、讀不到都是 '2d' */
export function getView() {
  try {
    return store('localStorage')?.getItem(VIEW_KEY) === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

export function setView(view) {
  try {
    store('localStorage')?.setItem(VIEW_KEY, view === '3d' ? '3d' : '2d');
  } catch {
    // 存不了：下次打開還是 2D
  }
}

/** 3D 棋盤要不要播過場（吃子、升變、結局）；沒存過、讀不到都是要播 */
export function getCinematic() {
  try {
    return store('localStorage')?.getItem(CINE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setCinematic(on) {
  try {
    store('localStorage')?.setItem(CINE_KEY, on ? 'on' : 'off');
  } catch {
    // 存不了：下次打開還是會播
  }
}

/** 要不要放背景音樂；沒存過、讀不到都是要 */
export function getMusic() {
  try {
    return store('localStorage')?.getItem(MUSIC_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setMusic(on) {
  try {
    store('localStorage')?.setItem(MUSIC_KEY, on ? 'on' : 'off');
  } catch {
    // 存不了：下次打開還是有音樂
  }
}

/** 要不要有音效；沒存過、讀不到都是要 */
export function getSound() {
  try {
    return store('localStorage')?.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSound(on) {
  try {
    store('localStorage')?.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // 存不了：下次打開還是有聲音
  }
}

/** 自定義的隊伍；沒存過、讀不到、看不懂都是原本的貓 */
export function getLook() {
  try {
    return cleanLook(JSON.parse(store('localStorage')?.getItem(LOOK_KEY) ?? 'null')) ?? DEFAULT_LOOK;
  } catch {
    return DEFAULT_LOOK;
  }
}

export function setLook(look) {
  try {
    store('localStorage')?.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    // 存不了：下次打開是原本的貓
  }
}
