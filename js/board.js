// 棋盤：畫格子和棋子，處理點擊、拖曳、鍵盤走子和升變選單。
// 這裡不懂規則：哪些格子能走由 targets(格子) 告訴它，走完呼叫 onMove(uci)。
// 3D 棋盤（board3d.js）用 setView 掛上來：格子照樣畫（透明的，用來接滑鼠、鍵盤和報讀），
// 看得到的棋盤、棋子、拖曳中的棋子改由 3D 畫，點到哪一格也由 3D 判斷。
const FILES = 'abcdefgh';
export const PIECE_NAMES = { k: '國王', q: '皇后', r: '城堡', b: '主教', n: '騎士', p: '士兵' };
export const SIDE_NAMES = { w: '白方', b: '黑方' };
const DRAG_START = 4;   // 按下去移動超過幾 px 才算拖曳

export class Board {
  #wrap;
  #grid;
  #live;
  #opts;
  #state = { position: [], orientation: 'w', movable: null, lastMove: null, check: null };
  #selected = null;
  #targets = new Map();
  #drag = null;
  #float = null;
  #hover = null;
  #cursor = 'e2';
  #promo = null;
  #view = null;

  /**
   * @param {HTMLElement} wrap 放棋盤的容器
   * @param {{ targets: (sq: string) => Map<string, string[]>, onMove: (uci: string) => void, prefix?: string }} opts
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
    this.#grid.addEventListener('pointercancel', () => this.#cancelDrag());
    this.#grid.addEventListener('lostpointercapture', () => this.#cancelDrag());
    this.#grid.addEventListener('keydown', e => this.#key(e));
    this.#grid.addEventListener('contextmenu', e => e.preventDefault());   // 手機長按不要跳選單
  }

  /**
   * 更新畫面。
   * position：Game.board() 的盤面；orientation：哪一方在下面；movable：可以動哪一方（'w'、'b' 或 null）；
   * lastMove：{ from, to }；check：被將軍的國王在哪一格
   */
  update(state) {
    this.#state = { ...this.#state, ...state };
    this.#closePromo(false);             // 盤面變了，升變選單裡的走法可能已經不對
    if (this.#drag && !this.#canPick(this.#drag.from)) this.#endDrag();
    if (this.#selected) {
      if (this.#canPick(this.#selected)) this.#targets = this.#opts.targets(this.#selected);
      else this.#clear();
    }
    this.#render();
  }

  /**
   * 掛上 3D 棋盤（null 換回 2D）。view 要有：
   * squareAt(x, y)：螢幕座標在哪一格；draw({ position, cells })：照每一格的狀態畫；drag(格子或 null, x, y)：拖曳中的棋子；
   * act(格子)：點到這顆棋子（不是走子、不是拖曳），讓牠做個動作
   */
  setView(view) {
    this.#cancelDrag();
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
    this.#view?.draw({ position: this.#state.position, orientation: this.#state.orientation, cells });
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
    if (e.button !== 0 || this.#promo || this.#drag) return;
    const sq = this.#squareAt(e.clientX, e.clientY);
    if (!sq) return;
    this.#cursor = sq;
    if (this.#selected && this.#targets.has(sq)) return this.#tryMove(this.#selected, sq);
    if (!this.#canPick(sq)) return this.#tap(sq);
    e.preventDefault();
    const reselect = this.#selected === sq;
    this.#select(sq);
    this.#drag = { from: sq, id: e.pointerId, x: e.clientX, y: e.clientY, active: false, reselect };
    this.#grid.setPointerCapture(e.pointerId);
    this.#render();
  }

  #moveDrag(e) {
    const d = this.#drag;
    if (!d || e.pointerId !== d.id) return;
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

  /* ─── 鍵盤 ─── */

  #key(e) {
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
