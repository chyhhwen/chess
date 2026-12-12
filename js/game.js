// 棋局：事件紀錄＋規則判定。純邏輯，不碰 DOM、網路，可以用 node --test 測。
//
// 棋局狀態是一串只會往後加的事件（見架構文件第 7 節）：
//   { type: 'MOVE',       ply, uci, clock, by }  走子；ply = 走完後盤面上的半回合數，
//                                             clock = 走完這步（含加秒）剩下的毫秒數，不計時是 null
//   { type: 'CLAIM_DRAW', ply, reason, by }   要求和棋：reason 是 'threefold' 或 'fifty'
//   { type: 'RESIGN',     ply, by }           投降
// 名稱和欄位跟第 6 節的訊息相同（訊息另外帶 v）。by 是 'w' 或 'b'：
// 連線時由誰送的就知道，但 SYNC 會傳整份紀錄，所以紀錄裡要存。
// 悔棋、同意和棋、超時之後的里程碑再加。
import { Chess } from '../vendor/chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export const opposite = color => (color === 'w' ? 'b' : 'w');

/** FEN 裡的半回合計數（距離上次吃子或動兵幾個半回合） */
export const halfmoveClock = fen => Number(fen.split(' ')[4]);

export class Game {
  #chess;
  #counts = new Map();   // 局面 hash → 出現次數，用來判斷重複局面（含起始局面）
  #events = [];
  #sans = [];
  #last = null;          // 最後一步 { from, to }
  #ply = 0;
  #result = null;        // { winner: 'w' | 'b' | null, reason }

  /** fen 只給測試用；正式對局一律從標準開局開始 */
  constructor({ events = [], fen = START_FEN } = {}) {
    this.#chess = new Chess(fen);
    this.#count();
    this.#result = this.#evaluate();
    for (const e of events) {
      if (!this.apply(e)) throw new Error(`第 ${this.#events.length + 1} 個事件不合法：${JSON.stringify(e)}`);
    }
  }

  get events() { return this.#events.map(e => ({ ...e })); }
  get v() { return this.#events.length; }
  get ply() { return this.#ply; }
  get turn() { return this.#chess.turn(); }
  get fen() { return this.#chess.fen(); }
  get result() { return this.#result && { ...this.#result }; }
  get over() { return this.#result !== null; }
  get inCheck() { return this.#chess.inCheck(); }
  get lastMove() { return this.#last && { ...this.#last }; }

  /** 每一步的 SAN，給棋譜列表用 */
  history() { return this.#sans.slice(); }

  /** 盤面：board()[0] 是第 8 橫列，每格是 { square, type, color } 或 null */
  board() { return this.#chess.board(); }

  /** 輪到的一方的國王在哪一格（給「將軍」標示用） */
  kingSquare(color = this.turn) {
    for (const row of this.#chess.board()) {
      for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
    }
    return null;
  }

  /** 從 from 出發的合法走法：Map(目標格 → 這格可以走的 UCI 陣列；升變會有四個) */
  targets(from) {
    const out = new Map();
    if (this.over || !/^[a-h][1-8]$/.test(from)) return out;
    for (const m of this.#chess.moves({ square: from, verbose: true })) {
      if (!out.has(m.to)) out.set(m.to, []);
      out.get(m.to).push(m.lan);
    }
    return out;
  }

  /** 現在可以要求和棋的理由：'threefold'、'fifty' 或 null */
  claimable() {
    if (this.over) return null;
    if (this.#repeats() >= 3) return 'threefold';
    if (halfmoveClock(this.fen) >= 100) return 'fifty';
    return null;
  }

  /** 輪到的一方走一步；合法就回傳事件，不合法回傳 null。clock 是走完剩下的毫秒數，不計時給 null */
  move(uci, clock = null) {
    const e = { type: 'MOVE', ply: this.#ply + 1, uci, clock, by: this.turn };
    return this.apply(e) ? e : null;
  }

  /** 輪到的一方要求和棋 */
  claimDraw() {
    const reason = this.claimable();
    if (!reason) return null;
    const e = { type: 'CLAIM_DRAW', ply: this.#ply, reason, by: this.turn };
    return this.apply(e) ? e : null;
  }

  /** color 投降（不必輪到自己） */
  resign(color) {
    const e = { type: 'RESIGN', ply: this.#ply, by: color };
    return this.apply(e) ? e : null;
  }

  /** 驗證並套用一個事件（自己的或對方送來的）；不合法就不動，回傳 false */
  apply(e) {
    if (this.over || !e || typeof e !== 'object') return false;
    if (e.type === 'MOVE') {
      if (e.by !== this.turn || e.ply !== this.#ply + 1 || typeof e.uci !== 'string' || !UCI.test(e.uci)) return false;
      if (e.clock != null && !(Number.isSafeInteger(e.clock) && e.clock >= 0)) return false;
      e = { ...e, clock: e.clock ?? null };
      const from = e.uci.slice(0, 2);
      const legal = this.#chess.moves({ square: from, verbose: true }).find(m => m.lan === e.uci);
      if (!legal) return false;
      this.#chess.move({ from, to: legal.to, promotion: legal.promotion });
      this.#sans.push(legal.san);
      this.#last = { from, to: legal.to };
      this.#ply++;
      this.#count();
      this.#result = this.#evaluate();
    } else if (e.type === 'CLAIM_DRAW') {
      if (e.by !== this.turn || e.ply !== this.#ply || e.reason !== this.claimable()) return false;
      this.#result = { winner: null, reason: e.reason };
    } else if (e.type === 'RESIGN') {
      if ((e.by !== 'w' && e.by !== 'b') || e.ply !== this.#ply) return false;
      this.#result = { winner: opposite(e.by), reason: 'resign' };
    } else {
      return false;
    }
    this.#events.push({ ...e });
    return true;
  }

  #repeats() { return this.#counts.get(this.#chess.hash()) ?? 0; }

  #count() {
    const h = this.#chess.hash();
    this.#counts.set(h, (this.#counts.get(h) ?? 0) + 1);
  }

  /** 由盤面自動判定的結束：將死優先，其餘照 FIDE 自動和棋（三次重複、50 步要由棋手要求） */
  #evaluate() {
    const c = this.#chess;
    if (c.isCheckmate()) return { winner: opposite(c.turn()), reason: 'checkmate' };
    if (c.isStalemate()) return { winner: null, reason: 'stalemate' };
    if (c.isInsufficientMaterial()) return { winner: null, reason: 'insufficient' };
    if (this.#repeats() >= 5) return { winner: null, reason: 'fivefold' };
    if (halfmoveClock(c.fen()) >= 150) return { winner: null, reason: 'seventyfive' };
    return null;
  }
}
