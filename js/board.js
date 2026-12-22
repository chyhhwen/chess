// 棋盤：畫格子和棋子，處理點擊、拖曳、鍵盤走子和升變選單。
// 這裡不懂規則：哪些格子能走由 targets(格子) 告訴它，走完呼叫 onMove(uci)。
// 3D 棋盤（board3d.js）用 setView 掛上來：格子照樣畫（透明的，用來接滑鼠、鍵盤和報讀），
// 看得到的棋盤、棋子、拖曳中的棋子改由 3D 畫，點到哪一格也由 3D 判斷。
import { readMove } from './cine3d.js';

const FILES = 'abcdefgh';
export const PIECE_NAMES = { k: '國王', q: '皇后', r: '城堡', b: '主教', n: '騎士', p: '士兵' };
export const SIDE_NAMES = { w: '白方', b: '黑方' };
const DRAG_START = 4;   // 按下去移動超過幾 px 才算拖曳
const TURN_START = 8;   // 3D 轉視角要移動多一點才算，手指點一下常會滑幾 px，不能把走子吃掉

/** 盤面 → Map(格子 → 'wq' 這樣的代號) */
const idsOf = position => new Map(position.flatMap((row, i) => row.flatMap((p, j) => (p ? [[FILES[j] + (8 - i), p.color + p.type]] : []))));

export class Board {
  #wrap;
  #grid;
  #live;
  #opts;
  #state = { position: [], orientation: 'w', movable: null, lastMove: null, check: null, hearts: null };
  #selected = null;
  #targets = new Map();
  #drag = null;
  #turn = null;           // 3D 轉視角：{ points: Map(pointerId → [x, y]), pan: 是不是平移, active, x, y: 按下去的位置 }
  #float = null;
  #hover = null;
  #cursor = 'e2';
  #promo = null;
  #view = null;

  /**
   * @param {HTMLElement} wrap 放棋盤的容器
   * @param {{ targets: (sq: string) => Map<string, string[]>, onMove: (uci: string) => void, onStep?: (change: object, more: { check: boolean, hurt: boolean }) => void, prefix?: string }} opts
   *   onStep：2D 棋盤上走了一步（或悔棋），用來播聲音（effects.js 的 stepCues）；change 是 readMove 比出來的，check 是不是將軍，
   *   hurt 是不是有國王少了一顆心。3D 的時候由 view 自己配合動畫播
   */
  constructor(wrap, opts) {
    this.#wrap = wrap;
    this.#opts = { prefix: 'cat', ...opts };
    wrap.classList.add('board');
    wrap.innerHTML = '<div class="squares" tabindex="0" role="group" aria-label="棋盤。方向鍵移動，Enter 選棋子或走子，Esc 取消"></div><p class="sr-only" aria-live="polite"></p>';
    this.#grid = wrap.querySelector('.squares');
    this.#live = wrap.querySelector('.sr-only');
    this.#grid.addEventListener('pointerdown', e => this.#down(e));
    this.#grid.addEventListener('pointermove', e => this.#moveDrag(e));
    this.#grid.addEventListener('pointerup', e => this.#up(e));
    for (const type of ['pointercancel', 'lostpointercapture']) {
      this.#grid.addEventListener(type, e => {
        if (e.pointerId === this.#drag?.id) this.#cancelDrag();
        if (type === 'pointercancel' || e.target === this.#grid) this.#endTurn(e.pointerId);
      });
    }
    this.#grid.addEventListener('wheel', e => this.#wheel(e), { passive: false });
    this.#grid.addEventListener('keydown', e => this.#key(e));
    this.#grid.addEventListener('contextmenu', e => e.preventDefault());   // 手機長按不要跳選單
  }

  /**
   * 更新畫面。
   * position：Game.board() 的盤面；orientation：哪一方在下面；movable：可以動哪一方（'w'、'b' 或 null）；
   * lastMove：{ from, to }；check：被將軍的國王在哪一格；hearts：三滴血雙方剩幾顆心，其他玩法是 null
   */
  update(state) {
    const before = this.#state;
    this.#state = { ...this.#state, ...state };
    this.#closePromo(false);             // 盤面變了，升變選單裡的走法可能已經不對
    if (this.#drag && !this.#canPick(this.#drag.from)) this.#endDrag();
    if (this.#selected) {
      if (this.#canPick(this.#selected)) this.#targets = this.#opts.targets(this.#selected);
      else this.#clear();
    }
    this.#render();
    if (this.#view || !this.#opts.onStep) return;
    const { position, check, hearts } = this.#state, change = readMove(idsOf(before.position), idsOf(position));
    const hurt = !!hearts && ['w', 'b'].some(c => before.hearts?.[c] > hearts[c]);
    if (!change.jump && (change.moves.length || change.promo)) this.#opts.onStep(change, { check: !!check, hurt });
  }

  /**
   * 掛上 3D 棋盤（null 換回 2D）。view 要有：
   * squareAt(x, y)：螢幕座標在哪一格；draw({ position, orientation, hearts, cells })：照每一格的狀態畫；drag(格子或 null, x, y)：拖曳中的棋子；
   * act(格子)：點到這顆棋子（不是走子、不是拖曳），讓牠做個動作；
   * turn(dx, dy)、pan(dx, dy)：視角跟著滑鼠轉、平移幾 px；zoom(倍數)：拉近拉遠
   */
  setView(view) {
    this.#cancelDrag();
    this.#turn = null;
    this.#grid.classList.remove('turning');
    this.#view = view;
    this.#wrap.classList.toggle('is3d', !!view);
    this.#render();
  }

  /* ─── 座標 ─── */

  #square(row, col) {
    const white = this.#state.orientation === 'w';
    return FILES[white ? col : 7 - col] + (white ? 8 - row : row + 1);
  }

  #rowCol(sq) {
    const f = FILES.indexOf(sq[0]), r = Number(sq[1]);
    return this.#state.orientation === 'w' ? [8 - r, f] : [r - 1, 7 - f];
  }

  #piece(sq) {
    return this.#state.position[8 - Number(sq[1])]?.[FILES.indexOf(sq[0])] ?? null;
  }

  #squareAt(x, y) {
    if (this.#view) return this.#view.squareAt(x, y);
    const r = this.#grid.getBoundingClientRect();
    const col = Math.floor(((x - r.left) / r.width) * 8);
    const row = Math.floor(((y - r.top) / r.height) * 8);
    return row >= 0 && row < 8 && col >= 0 && col < 8 ? this.#square(row, col) : null;
  }

  #canPick(sq) {
    const p = this.#piece(sq);
    return !!p && p.color === this.#state.movable;
  }

  /* ─── 畫 ─── */

  #use(id) {
    return `<svg class="piece" aria-hidden="true"><use href="#${this.#opts.prefix}-${id}"></use></svg>`;
  }

  #describe(sq) {
    const p = this.#piece(sq);
    return p ? `${sq}，${SIDE_NAMES[p.color]}${PIECE_NAMES[p.type]}` : `${sq}，空格`;
  }

  #render() {
    const { lastMove, check } = this.#state;
    const dragging = this.#drag?.active ? this.#drag.from : null;
    let html = '';
    const cells = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const sq = this.#square(row, col);
        const p = this.#piece(sq);
        const file = FILES.indexOf(sq[0]), rank = Number(sq[1]);
        const cls = ['sq', (file + rank) % 2 === 0 ? 'light' : 'dark'];
        if (lastMove && (sq === lastMove.from || sq === lastMove.to)) cls.push('last');
        if (p && p.color === this.#state.movable) cls.push('mine');
        if (sq === this.#selected) cls.push('selected');
        if (this.#targets.has(sq)) cls.push(p ? 'capture' : 'target');
        if (sq === check) cls.push('check');
        if (sq === this.#hover) cls.push('hover');
        if (sq === this.#cursor) cls.push('cursor');
        if (sq === dragging) cls.push('ghost');
        cells.push({ sq, row, col, piece: p, cls });
        let label = '';
        if (col === 0) label += `<span class="coord rank">${rank}</span>`;
        if (row === 7) label += `<span class="coord file">${sq[0]}</span>`;
        html += `<div class="${cls.join(' ')}" data-sq="${sq}">${label}${p ? this.#use(p.color + p.type) : ''}</div>`;
      }
    }
    this.#grid.innerHTML = html;
    this.#grid.classList.toggle('dragging', !!dragging);
    this.#view?.draw({ position: this.#state.position, orientation: this.#state.orientation, hearts: this.#state.hearts, cells });
  }

  /* ─── 選取、走子 ─── */

  #select(sq) {
    this.#selected = sq;
    this.#targets = this.#opts.targets(sq);
  }

  #clear() {
    this.#selected = null;
    this.#targets = new Map();
  }

  #tryMove(from, to) {
    const ucis = this.#targets.get(to);
    this.#clear();
    if (!ucis) return this.#render();
    if (ucis.length > 1) {
      this.#render();
      this.#askPromotion(from, ucis);
    } else {
      this.#opts.onMove(ucis[0]);
    }
  }

  /** 點一下（滑鼠、觸控按下去沒拖，或鍵盤 Enter） */
  #tap(sq) {
    if (this.#selected && this.#targets.has(sq)) return this.#tryMove(this.#selected, sq);
    if (this.#selected === sq) this.#clear();
    else if (this.#canPick(sq)) this.#select(sq);
    else this.#clear();
    this.#render();
    if (this.#piece(sq)) this.#view?.act(sq);
  }

  /* ─── 滑鼠、觸控 ─── */

  #down(e) {
    if (this.#view?.skip()) return e.preventDefault();   // 3D 過場中：點一下是跳過
    if (this.#promo) return;
    // 3D：第二根手指放下來就是在縮放、平移，拿在手上的棋子放回去
    if (this.#view && e.pointerType === 'touch' && (this.#drag || this.#turn)) {
      const d = this.#drag;
      this.#cancelDrag();
      if (d) this.#startTurn({ pointerId: d.id, clientX: d.lastX, clientY: d.lastY });
      this.#turn.active = true;
      return this.#startTurn(e);
    }
    if (this.#drag || this.#turn) return;
    if (this.#view && e.button === 2) return this.#startTurn(e, true);
    if (e.button !== 0) return;
    const sq = this.#squareAt(e.clientX, e.clientY);
    // 3D：從自己能動的棋子以外的地方拖就是轉視角；沒拖就放開才算點一下（見 #up）
    if (this.#view && !(sq && this.#canPick(sq))) return this.#startTurn(e);
    if (!sq) return;
    this.#cursor = sq;
    if (this.#selected && this.#targets.has(sq)) return this.#tryMove(this.#selected, sq);
    if (!this.#canPick(sq)) return this.#tap(sq);
    e.preventDefault();
    const reselect = this.#selected === sq;
    this.#select(sq);
    this.#drag = { from: sq, id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, active: false, reselect };
    this.#grid.setPointerCapture(e.pointerId);
    this.#render();
  }

  #moveDrag(e) {
    if (this.#turn) return this.#moveTurn(e);
    const d = this.#drag;
    if (!d || e.pointerId !== d.id) return;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_START) return;
      d.active = true;
      if (this.#view) {
        this.#render();
      } else {
        const p = this.#piece(d.from);
        const size = this.#grid.getBoundingClientRect().width / 8;
        this.#float = document.createElement('div');
        this.#float.className = 'drag-piece';
        this.#float.style.width = this.#float.style.height = `${size}px`;
        this.#float.innerHTML = this.#use(p.color + p.type);
        document.body.append(this.#float);
        this.#render();
      }
    }
    if (this.#view) {
      this.#view.drag(d.from, e.clientX, e.clientY);
    } else {
      const size = this.#float.offsetWidth;
      this.#float.style.transform = `translate(${e.clientX - size / 2}px, ${e.clientY - size / 2}px)`;
    }
    const over = this.#squareAt(e.clientX, e.clientY);
    const hover = over && this.#targets.has(over) ? over : null;
    if (hover !== this.#hover) {
      this.#hover = hover;
      this.#render();
    }
  }

  #up(e) {
    if (this.#turn) {
      const { active, pan, x, y } = this.#turn;
      if (!this.#endTurn(e.pointerId) || active || pan || this.#promo) return;
      const sq = this.#squareAt(x, y);
      if (!sq) return;
      this.#cursor = sq;
      return this.#tap(sq);
    }
    const d = this.#drag;
    if (!d || e.pointerId !== d.id) return;
    this.#endDrag();
    if (!d.active) {
      if (d.reselect) this.#clear();   // 再點一次同一顆就取消選取
      this.#render();
      this.#view?.act(d.from);
      return;
    }
    const sq = this.#squareAt(e.clientX, e.clientY);
    if (sq && sq !== d.from && this.#targets.has(sq)) return this.#tryMove(d.from, sq);
    this.#render();                    // 放回原處或放到不能走的地方：保持選取，可以改用點的
  }

  #endDrag() {
    this.#drag = null;
    this.#hover = null;
    this.#float?.remove();
    this.#float = null;
    this.#view?.drag(null);
  }

  #cancelDrag() {
    if (!this.#drag) return;
    this.#endDrag();
    this.#render();
  }

  /* ─── 3D 視角：拖曳旋轉，右鍵拖曳平移，滾輪縮放；兩指縮放加平移 ─── */

  #startTurn(e, pan = false) {
    this.#turn ??= { points: new Map(), pan, active: false, x: e.clientX, y: e.clientY };
    this.#turn.points.set(e.pointerId, [e.clientX, e.clientY]);
    this.#grid.setPointerCapture(e.pointerId);
  }

  #moveTurn(e) {
    const t = this.#turn, was = t.points.get(e.pointerId);
    if (!was) return;
    if (!t.active) {
      if (Math.hypot(e.clientX - t.x, e.clientY - t.y) < TURN_START) return;
      t.active = true;
      this.#grid.classList.add('turning');
    }
    const now = [e.clientX, e.clientY];
    const dx = now[0] - was[0], dy = now[1] - was[1];
    const other = [...t.points].find(([id]) => id !== e.pointerId)?.[1];
    t.points.set(e.pointerId, now);
    if (other) {
      const apart = p => Math.max(20, Math.hypot(p[0] - other[0], p[1] - other[1]));
      this.#view.zoom(apart(now) / apart(was));
      this.#view.pan(dx / 2, dy / 2);   // 兩指的中點移動了一半
    } else if (t.pan) {
      this.#view.pan(dx, dy);
    } else {
      this.#view.turn(dx, dy);
    }
  }

  /** 放開一根手指（或滑鼠）；全部放開了回傳 true */
  #endTurn(id) {
    if (!this.#turn?.points.delete(id) || this.#turn.points.size) return false;
    this.#turn = null;
    this.#grid.classList.remove('turning');
    return true;
  }

  #wheel(e) {
    if (!this.#view || this.#promo) return;
    e.preventDefault();
    const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    this.#view.zoom(Math.exp(-Math.max(-200, Math.min(200, px)) * (e.ctrlKey ? 0.01 : 0.0012)));   // 觸控板兩指開合是 ctrl＋很小的 delta
  }

  /* ─── 鍵盤 ─── */

  #key(e) {
    if (e.key === 'Escape' && this.#view?.skip()) return e.preventDefault();
    if (this.#promo) return;
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (e.key in moves) {
      e.preventDefault();
      const [row, col] = this.#rowCol(this.#cursor);
      const [dr, dc] = moves[e.key];
      this.#cursor = this.#square(Math.min(7, Math.max(0, row + dr)), Math.min(7, Math.max(0, col + dc)));
      this.#render();
      this.#say(this.#describe(this.#cursor) + (this.#targets.has(this.#cursor) ? '，可以走' : ''));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const sq = this.#cursor;
      this.#tap(sq);
      if (this.#selected === sq) this.#say(`選了${this.#describe(sq)}，可以走 ${this.#targets.size} 格`);
    } else if (e.key === 'Escape' && this.#selected) {
      this.#clear();
      this.#render();
      this.#say('取消選取');
    }
  }

  #say(text) {
    this.#live.textContent = text;
  }

  /* ─── 升變選單 ─── */

  #askPromotion(from, ucis) {
    const color = this.#piece(from).color;
    const menu = document.createElement('div');
    menu.className = 'promo';
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', '兵升變');
    menu.innerHTML = `<div class="promo-box"><p>升變成</p><div class="promo-choices">${['q', 'r', 'b', 'n']
      .map(k => `<button type="button" data-uci="${ucis.find(u => u.endsWith(k))}" aria-label="${PIECE_NAMES[k]}" title="${PIECE_NAMES[k]}">${this.#use(color + k)}</button>`)
      .join('')}</div><button type="button" class="promo-cancel">取消</button></div>`;
    // 點背景取消用 pointerdown：打開選單的那一下點擊，放開時的 click 可能落在背景上，不能把它算成取消
    menu.addEventListener('pointerdown', e => {
      if (e.target === menu) this.#closePromo();
    });
    menu.addEventListener('click', e => {
      const pick = e.target.closest('button[data-uci]');
      if (pick) {
        this.#closePromo();
        this.#opts.onMove(pick.dataset.uci);
      } else if (e.target.closest('.promo-cancel')) {
        this.#closePromo();
      }
    });
    menu.addEventListener('keydown', e => {
      if (e.key === 'Escape') this.#closePromo();
    });
    this.#wrap.append(menu);
    this.#promo = menu;
    menu.querySelector('button').focus();
  }

  #closePromo(refocus = true) {
    if (!this.#promo) return;
    this.#promo.remove();
    this.#promo = null;
    if (refocus) this.#grid.focus({ preventScroll: true });
  }
}
