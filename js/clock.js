// 棋鐘：時制、雙方剩下的時間、顯示格式（架構文件第 7 節）。純計算，不碰 DOM，可以用 node --test 測。
//
// 這裡只管時間怎麼扣；第一步不計時、加秒、超時怎麼判這些規則在 game.js。
// 連線對下時各管自己的時間：自己的以這裡算的為準，對手的只是估計值，收到棋步才校正（session.js）。

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** 大廳的時制選項，null 是不計時。initial 是每人的時間、increment 是每走一步加的時間（毫秒） */
export const TIME_CONTROLS = [
  null,
  { initial: 3 * MINUTE, increment: 2 * SECOND },
  { initial: 5 * MINUTE, increment: 0 },
  { initial: 10 * MINUTE, increment: 5 * SECOND },
  { initial: 15 * MINUTE, increment: 10 * SECOND },
];

/** 剩不到這麼久就用紅色提醒 */
export const LOW_MS = 20 * SECOND;
/** 剩不到這麼久就多顯示十分之一秒 */
const TENTHS_MS = 10 * SECOND;
/**
 * 兩次 tick() 之間最多算這麼久。手機鎖螢幕、電腦睡眠時整個網頁會停住，醒來時不能把這段全部扣掉：
 * 對手那邊約 10 秒收不到心跳（net.js 的 LOST_MS）就當作斷線、雙方棋鐘暫停，這裡照同樣的長度算
 */
export const MAX_GAP_MS = 10 * SECOND;

/** 時制的名稱：3+2（分鐘＋每步加秒）、不計時 */
export function timeControlName(tc) {
  return tc ? `${tc.initial / MINUTE}+${tc.increment / SECOND}` : '不計時';
}

/** 時制的說明：每人 3 分鐘，每走一步加 2 秒 */
export function timeControlText(tc) {
  if (!tc) return '不計時';
  return `每人 ${tc.initial / MINUTE} 分鐘，${tc.increment ? `每走一步加 ${tc.increment / SECOND} 秒` : '不加秒'}`;
}

const pad = n => String(n).padStart(2, '0');

/** 顯示用的剩餘時間，不到的部分捨去：3:00、1:02:03；剩不到 10 秒多一位小數：0:09.9 */
export function formatClock(ms) {
  const s = Math.floor(ms / SECOND);
  const hours = Math.floor(s / 3600), minutes = Math.floor(s / 60) % 60;
  const text = `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(s % 60)}`;
  return ms < TENTHS_MS ? `${text}.${Math.floor(ms / 100) % 10}` : text;
}

/** 剩下 ms 毫秒時，再過多久 formatClock 的結果會變（畫面照這個排下一次更新） */
export function untilNextChange(ms) {
  return ms % (ms < TENTHS_MS ? 100 : SECOND) + 1;
}

export class Clock {
  #left;             // 雙方剩下的毫秒數，在跑的那方算到 #at 為止
  #running = null;
  #at = 0;
  #now;

  /**
   * @param {{ w: number, b: number }} left 雙方一開始剩下的毫秒數
   * @param {() => number} [now] 現在的時間（毫秒）。只會往前走的時鐘，不受使用者調系統時間影響；測試時可以換
   */
  constructor(left, now = () => performance.now()) {
    this.#left = { w: left.w, b: left.b };
    this.#now = now;
  }

  /** 時間正在跑的一方，停著是 null */
  get running() { return this.#running; }

  /** 雙方現在剩下的毫秒數（整數，不到 1 毫秒的捨去） */
  get left() {
    const { w, b } = this.#left;
    const used = this.#elapsed(this.#now());
    return {
      w: Math.floor(Math.max(0, w - (this.#running === 'w' ? used : 0))),
      b: Math.floor(Math.max(0, b - (this.#running === 'b' ? used : 0))),
    };
  }

  /** 在跑的那方時間用完了 */
  get expired() { return this.#running !== null && this.left[this.#running] === 0; }

  /** 時間走到現在。棋鐘在跑的時候要一直呼叫，間隔超過 MAX_GAP_MS 的部分不算 */
  tick() {
    const now = this.#now();
    if (this.#running) this.#left[this.#running] = Math.max(0, this.#left[this.#running] - this.#elapsed(now));
    this.#at = now;
  }

  /** 換成 color 的時間在跑；null 是雙方都停著 */
  run(color) {
    this.tick();
    this.#running = color;
  }

  /** 棋局多了一個事件：走子的一方照它回報的時間（含加秒），超時的一方歸零 */
  apply(event) {
    this.tick();
    if (event.type === 'MOVE') this.#left[event.by] = event.clock;
    else if (event.type === 'FLAG') this.#left[event.by] = 0;
  }

  /** 上次更新到 now 過了多久 */
  #elapsed(now) {
    return Math.min(MAX_GAP_MS, Math.max(0, now - this.#at));
  }
}
