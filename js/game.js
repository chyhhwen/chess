// 棋局：事件紀錄＋規則判定。純邏輯，不碰 DOM、網路，可以用 node --test 測。
//
// 棋局狀態是一串只會往後加的事件（見架構文件第 7 節）：
//   { type: 'MOVE',        ply, uci, clock, by }  走子；ply = 走完後盤面上的半回合數，
//                                              clock = 走完這步（含加秒）剩下的毫秒數，不計時是 null
//   { type: 'ACCEPT_UNDO', ply, by }            同意悔棋：by 是同意的一方，ply = 退回後的半回合數
//   { type: 'ACCEPT_DRAW', ply, by }            同意和棋
//   { type: 'CLAIM_DRAW',  ply, reason, by }    要求和棋：reason 是 'threefold' 或 'fifty'
//   { type: 'RESIGN',      ply, by }            投降
//   { type: 'ABANDON',     ply, outcome, by }   對手斷線太久，留下的一方宣告勝利（outcome 'win'）或和棋結束（'draw'）
// 名稱和欄位跟第 6 節的訊息相同（訊息另外帶 v）。by 是 'w' 或 'b'：
// 連線時由誰送的就知道，但 SYNC 會傳整份紀錄，所以紀錄裡要存。
// 提和、悔棋的「請求」不改變棋局，不算事件，由 session.js 管。超時（FLAG）在里程碑 5 加。
import { Chess } from '../vendor/chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export const opposite = color => (color === 'w' ? 'b' : 'w');
const isColor = c => c === 'w' || c === 'b';

/** FEN 裡的半回合計數（距離上次吃子或動兵幾個半回合） */
export const halfmoveClock = fen => Number(fen.split(' ')[4]);

const EVENT_FIELDS = ['type', 'ply', 'uci', 'clock', 'reason', 'outcome', 'by'];
/** 兩個事件是不是同一個（缺的欄位當作 null） */
export const sameEvent = (a, b) => !!a && !!b && EVENT_FIELDS.every(f => (a[f] ?? null) === (b[f] ?? null));
/** 兩份事件紀錄是不是一樣 */
export const sameLog = (a, b) => a.length === b.length && a.every((e, i) => sameEvent(e, b[i]));

/**
 * 合併房主和加入者的事件紀錄（第 7 節）。兩邊用同一個函式、同樣的輸入，結果必定一樣：
 * - 一份是另一份的開頭 → 採用比較長的那份（斷線前送出、對方沒收到的事件會補上）
 * - 從某個事件開始分岔 → 比較分岔處的兩個事件：ply 小的優先，一樣的話以房主的為準；
 *   採用勝出那方的整份紀錄，另一方分岔之後的事件全部作廢
 * 回傳新的陣列；合併後的紀錄合不合法要另外檢查（new Game({ events })）
 */
export function mergeLogs(host, guest) {
  let i = 0;
  while (i < host.length && i < guest.length && sameEvent(host[i], guest[i])) i++;
  if (i === host.length) return guest.slice();
  if (i === guest.length) return host.slice();
  return guest[i].ply < host[i].ply ? guest.slice() : host.slice();
}

/** 對局結果 → PGN 的結果記號 */
const RESULT_TOKEN = r => (!r ? '*' : r.winner === 'w' ? '1-0' : r.winner === 'b' ? '0-1' : '1/2-1/2');

export class Game {
  #startFen;
  #chess;
  #counts = new Map();   // 局面 hash → 出現次數，用來判斷重複局面（含起始局面）
  #events = [];
  #moves = [];           // 目前盤面上的棋步（MOVE 事件）；悔棋會退掉
  #sans = [];
  #last = null;          // 最後一步 { from, to }
  #result = null;        // { winner: 'w' | 'b' | null, reason }

  /** fen 只給測試用；正式對局一律從標準開局開始 */
  constructor({ events = [], fen = START_FEN } = {}) {
    this.#startFen = fen;
    this.#reset();
    this.#result = this.#evaluate();
    for (const e of events) {
      if (!this.apply(e)) throw new Error(`第 ${this.#events.length + 1} 個事件不合法：${JSON.stringify(e)}`);
    }
  }

  get events() { return this.#events.map(e => ({ ...e })); }
  get v() { return this.#events.length; }
  get ply() { return this.#moves.length; }
  get turn() { return this.#chess.turn(); }
  get fen() { return this.#chess.fen(); }
  get result() { return this.#result && { ...this.#result }; }
  get over() { return this.#result !== null; }
  get inCheck() { return this.#chess.inCheck(); }
  get lastMove() { return this.#last && { ...this.#last }; }

  /** 每一步的 SAN，給棋譜列表用（悔掉的不算） */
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

  /**
   * requester 要求悔棋的話，要退回到第幾個半回合；不能悔棋（自己還沒走過、已經結束）回傳 null。
   * 規則同 lichess：輪到對方時退 1 個半回合（收回自己剛走的），輪到自己時退 2 個（連同對方剛走的）
   */
  undoTarget(requester) {
    if (this.over || !isColor(requester)) return null;
    const target = this.ply - (this.turn === requester ? 2 : 1);
    return target >= 0 ? target : null;
  }

  /** 輪到的一方走一步；合法就回傳事件，不合法回傳 null。clock 是走完剩下的毫秒數，不計時給 null */
  move(uci, clock = null) {
    return this.#try({ type: 'MOVE', ply: this.ply + 1, uci, clock, by: this.turn });
  }

  /** 同意 requester 的悔棋請求（同意的是另一方） */
  acceptUndo(requester) {
    const target = this.undoTarget(requester);
    return target === null ? null : this.#try({ type: 'ACCEPT_UNDO', ply: target, by: opposite(requester) });
  }

  /** by 同意和棋（提和由 session.js 管，這裡只記結果） */
  acceptDraw(by) {
    return this.#try({ type: 'ACCEPT_DRAW', ply: this.ply, by });
  }

  /** 輪到的一方要求和棋 */
  claimDraw() {
    const reason = this.claimable();
    return reason ? this.#try({ type: 'CLAIM_DRAW', ply: this.ply, reason, by: this.turn }) : null;
  }

  /** color 投降（不必輪到自己） */
  resign(color) {
    return this.#try({ type: 'RESIGN', ply: this.ply, by: color });
  }

  /** 對手斷線太久：color 宣告勝利（outcome 'win'）或和棋結束（'draw'）。等了多久由 session.js 管 */
  abandon(color, outcome) {
    return this.#try({ type: 'ABANDON', ply: this.ply, outcome, by: color });
  }

  /** 驗證並套用一個事件（自己的或對方送來的）；不合法就不動，回傳 false */
  apply(e) {
    if (this.over || !e || typeof e !== 'object') return false;
    switch (e.type) {
      case 'MOVE': {
        if (e.by !== this.turn || e.ply !== this.ply + 1 || typeof e.uci !== 'string' || !UCI.test(e.uci)) return false;
        if (e.clock != null && !(Number.isSafeInteger(e.clock) && e.clock >= 0)) return false;
        e = { ...e, clock: e.clock ?? null };
        if (!this.#play(e)) return false;
        this.#result = this.#evaluate();
        break;
      }
      case 'ACCEPT_UNDO': {
        const target = isColor(e.by) ? this.undoTarget(opposite(e.by)) : null;
        if (target === null || e.ply !== target) return false;
        const keep = this.#moves.slice(0, target);
        this.#reset();
        for (const m of keep) this.#play(m);
        break;
      }
      case 'ACCEPT_DRAW':
        if (!isColor(e.by) || e.ply !== this.ply) return false;
        this.#result = { winner: null, reason: 'agreement' };
        break;
      case 'CLAIM_DRAW':
        if (e.by !== this.turn || e.ply !== this.ply || e.reason !== this.claimable()) return false;
        this.#result = { winner: null, reason: e.reason };
        break;
      case 'RESIGN':
        if (!isColor(e.by) || e.ply !== this.ply) return false;
        this.#result = { winner: opposite(e.by), reason: 'resign' };
        break;
      case 'ABANDON':
        if (!isColor(e.by) || e.ply !== this.ply || (e.outcome !== 'win' && e.outcome !== 'draw')) return false;
        this.#result = { winner: e.outcome === 'win' ? e.by : null, reason: 'abandon' };
        break;
      default:
        return false;
    }
    this.#events.push({ ...e });
    return true;
  }

  /**
   * 匯出 PGN。tags 是 PGN 的標準標籤（Event、Site、Date、Round、White、Black），沒給的照慣例填 ?；
   * Result 由對局結果決定（還沒結束是 *）
   */
  pgn({ event = '?', site = '?', date = '????.??.??', round = '-', white = '?', black = '?' } = {}) {
    const result = RESULT_TOKEN(this.#result);
    const tags = [['Event', event], ['Site', site], ['Date', date], ['Round', round], ['White', white], ['Black', black], ['Result', result]];
    if (this.#startFen !== START_FEN) tags.push(['SetUp', '1'], ['FEN', this.#startFen]);
    const head = tags.map(([k, v]) => `[${k} "${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`).join('\n');

    const [, side, , , , fullmove] = this.#startFen.split(' ');
    let number = Number(fullmove) || 1;
    const tokens = [];
    this.#sans.forEach((san, i) => {
      const white = (side === 'w') === (i % 2 === 0);
      if (white) tokens.push(`${number}.`);
      else if (i === 0) tokens.push(`${number}...`);
      tokens.push(san);
      if (!white) number++;
    });
    tokens.push(result);

    const lines = [];   // PGN 建議每行不超過 79 個字元
    let line = '';
    for (const t of tokens) {
      if (line && line.length + 1 + t.length > 79) {
        lines.push(line);
        line = t;
      } else {
        line = line ? `${line} ${t}` : t;
      }
    }
    lines.push(line);
    return `${head}\n\n${lines.join('\n')}\n`;
  }

  #try(e) {
    return this.apply(e) ? e : null;
  }

  /** 回到起始局面（悔棋時從頭重走留下來的棋步） */
  #reset() {
    this.#chess = new Chess(this.#startFen);
    this.#counts = new Map();
    this.#moves = [];
    this.#sans = [];
    this.#last = null;
    this.#count();
  }

  /** 在盤面上走一步（格式已經檢查過）；不合法回傳 false */
  #play(e) {
    const from = e.uci.slice(0, 2);
    const legal = this.#chess.moves({ square: from, verbose: true }).find(m => m.lan === e.uci);
    if (!legal) return false;
    this.#chess.move({ from, to: legal.to, promotion: legal.promotion });
    this.#moves.push(e);
    this.#sans.push(legal.san);
    this.#last = { from, to: legal.to };
    this.#count();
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
