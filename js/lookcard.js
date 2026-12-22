// 大廳的「自定義」卡片：自己那一隊的寵物、顏色，每種棋子的裝飾和招式，改了就存起來（storage.js）。
// 「試招」開一個小的 3D 棋盤，照真的吃子過場演一次。設定的格式、顏色怎麼換算在 look.js，棋子怎麼組在 team.js，這裡只管畫面。
import { Board, PIECE_NAMES } from './board.js';
import { createBoard3D } from './board3d.js';
import { DEFAULT_LOOK, GEARS, MOVES, PETS, TYPES, gearsFor } from './look.js';
import { getLook, setLook } from './storage.js';
import { ART, makeTeam, pieceSheet } from './team.js';

/** 顏色的欄位 → 調色盤的代號：還沒自己選的時候，欄位上顯示這種寵物原本（白方）的顏色 */
const COLORS = { fur: 'F', mark: 'Mk', eyes: 'G' };
/** 試招時從哪格吃到哪格，照每種棋子平常的走法 */
const TRY_MOVES = { k: ['d4', 'e5'], q: ['d3', 'd6'], r: ['d2', 'd6'], b: ['b3', 'e6'], n: ['d3', 'e5'], p: ['d4', 'e5'] };

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const options = names => Object.entries(names).map(([id, name]) => `<option value="${id}">${name}</option>`).join('');
/** { 格子: 'wq' 這樣的代號 } → Board.update 要的盤面 */
const positionOf = pieces => Array.from({ length: 8 }, (_, row) => Array.from({ length: 8 }, (_, col) => {
  const id = pieces['abcdefgh'[col] + (8 - row)];
  return id ? { color: id[0], type: id[1] } : null;
}));

export class LookCard {
  #card;
  #dialog;
  #sound;
  #onChange;
  #look = getLook();
  #sheet = null;          // 預覽用的圖庫（<svg>）
  #frame = 0;             // 下一格畫面才更新：拖調色盤的時候一直在變
  #board = null;          // 試招的棋盤
  #stage = null;          // 試招的 3D 畫面；沒開著是 null
  #opening = null;        // 正在開的那一次（three.js 下載到一半可能就關掉了）

  /**
   * @param {object} o
   * @param {HTMLElement} o.card 卡片
   * @param {HTMLDialogElement} o.dialog 試招的對話框
   * @param {import('./sound.js').Sound} o.sound
   * @param {() => void} o.onChange 設定變了
   */
  constructor({ card, dialog, sound, onChange }) {
    this.#card = card;
    this.#dialog = dialog;
    this.#sound = sound;
    this.#onChange = onChange;

    // 預覽是一小塊棋盤：一直排一種棋子，上面黑方、下面白方
    const cell = (id, light) => `<span class="cell ${light ? 'light' : 'dark'}"><svg class="piece" aria-hidden="true"><use href="#mine-${id}"></use></svg></span>`;
    this.#el('piece').insertAdjacentHTML('beforeend', TYPES.map((type, i) => `<label><input type="radio" name="look-piece" value="${type}"${i ? '' : ' checked'}>`
      + `${cell(`b${type}`, i % 2 === 0)}${cell(`w${type}`, i % 2 === 1)}<span class="name">${PIECE_NAMES[type]}</span></label>`).join(''));
    this.#el('pet').insertAdjacentHTML('beforeend', Object.entries(PETS).map(([id, name]) =>
      `<label><input type="radio" name="look-pet" value="${id}" data-team="pet"><span>${name}</span></label>`).join(''));
    for (const select of [this.#el('move'), dialog.querySelector('#stage-move')]) select.innerHTML = options(MOVES);
    this.#el('try').hidden = reducedMotion();   // 系統設定減少動態效果時不播過場

    card.addEventListener('input', e => this.#edit(e.target));
    this.#el('colors').addEventListener('click', () => this.#change({ fur: null, mark: null, eyes: null }));
    this.#el('reset').addEventListener('click', () => {
      if (confirm('整隊換回原本的貓貓？顏色、裝飾、招式都會還原。')) this.#change(DEFAULT_LOOK);
    });
    this.#el('try').addEventListener('click', () => this.#openStage());
    dialog.addEventListener('input', e => this.#edit(e.target));
    dialog.querySelector('#stage-again').addEventListener('click', () => this.#play());
    dialog.addEventListener('close', () => this.#closeStage());
    addEventListener('pageshow', () => this.#render());   // 按上一頁回來時，瀏覽器會把欄位改回離開時的樣子，而且沒有事件
    this.#preview();
    this.#render();
  }

  /** 現在的設定（look.js） */
  get look() {
    return this.#look;
  }

  /** 重新讀一次：可能在別的分頁改過了 */
  reload() {
    const look = getLook();
    if (JSON.stringify(look) === JSON.stringify(this.#look)) return;
    this.#look = look;
    this.#preview();
    this.#render();
    this.#onChange();
  }

  #el(id) {
    return this.#card.querySelector(`#look-${id}`);
  }

  /** 正在改哪種棋子 */
  get #type() {
    return this.#card.querySelector('[name="look-piece"]:checked').value;
  }

  /** 欄位變了：data-team 是整隊的設定，data-piece 是選著的那種棋子的；都沒有就是換一種棋子來改 */
  #edit({ value, dataset: { team, piece } }) {
    const { pieces } = this.#look, type = this.#type;
    if (team) this.#change({ [team]: value });
    else if (piece) this.#change({ pieces: { ...pieces, [type]: { ...pieces[type], [piece]: value } } });
    else this.#render();
  }

  #change(part) {
    this.#look = { ...this.#look, ...part };
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      setLook(this.#look);
      this.#preview();
      this.#render();
      this.#onChange();
      this.#play();
    });
  }

  /** 欄位照設定擺好 */
  #render() {
    const look = this.#look, type = this.#type, { gear, color, move } = look.pieces[type], name = PIECE_NAMES[type];
    for (const radio of this.#card.querySelectorAll('[name="look-pet"]')) radio.checked = radio.value === look.pet;
    for (const [key, code] of Object.entries(COLORS)) this.#el(key).value = look[key] ?? ART[look.pet].palettes.w[code];
    this.#el('gear-title').textContent = `${name}的裝飾`;
    const gears = this.#el('gear');
    if (gears.dataset.type !== type) {           // 國王、皇后不能戴帽子，選項不一樣
      gears.dataset.type = type;
      gears.innerHTML = options(Object.fromEntries(gearsFor(type).map(id => [id, GEARS[id].name])));
    }
    gears.value = gear;
    this.#el('gear-color').value = color;
    this.#el('gear-color').hidden = gear === 'none';
    this.#el('move-title').textContent = `${name}吃子的招式（3D 棋盤才看得到）`;
    this.#dialog.querySelector('#stage-title').textContent = `${name}吃子的招式`;
    this.#el('move').value = this.#dialog.querySelector('#stage-move').value = move;
    this.#el('colors').disabled = Object.keys(COLORS).every(key => look[key] === null);
    this.#el('reset').disabled = JSON.stringify(look) === JSON.stringify(DEFAULT_LOOK);
  }

  #preview() {
    const holder = document.createElement('template');
    holder.innerHTML = ['w', 'b'].map(side => pieceSheet(makeTeam(this.#look, side), 'mine')).join('');
    const box = document.createElement('div');
    box.append(holder.content);
    if (this.#sheet) this.#sheet.replaceWith(box);
    else document.body.prepend(box);
    this.#sheet = box;
  }

  /* ─── 試招 ─── */

  async #openStage() {
    const dialog = this.#dialog, wrap = dialog.querySelector('#stage'), note = dialog.querySelector('#stage-note'), turn = this.#opening = {};
    note.textContent = '3D 載入中…';
    this.#board ??= new Board(wrap, { targets: () => new Map(), onMove: () => {} });
    dialog.showModal();
    try {
      const view = await createBoard3D(wrap, this.#sound);
      if (this.#opening !== turn) return view.dispose();   // 等的時候關掉了
      this.#stage = view;
      this.#board.setView(view);
      note.textContent = '點一下畫面可以跳過，拖曳可以轉視角。';
      this.#play();
    } catch (err) {
      console.error(err);
      if (this.#opening === turn) note.textContent = '3D 棋盤開不起來（可能是網路斷了，或這個瀏覽器不支援 WebGL）。';
    }
  }

  #closeStage() {
    this.#opening = null;
    if (!this.#stage) return;
    this.#board.setView(null);
    this.#stage.dispose();
    this.#stage = null;
  }

  /** 演一次：自己的棋子（白方）吃掉一隻原本的黑貓。換隊伍會把還在演的停掉，所以每次都從頭來 */
  #play() {
    if (!this.#stage) return;
    const type = this.#type, [from, to] = TRY_MOVES[type], victim = type === 'p' ? 'n' : 'p';   // 同一種棋子互吃是對轟，看不清楚這一招
    this.#stage.setTeams({ w: makeTeam(this.#look, 'w'), b: makeTeam(DEFAULT_LOOK, 'b') });
    const show = (pieces, lastMove = null) => this.#board.update({ position: positionOf(pieces), lastMove });
    show({});                                    // 先清空，不然會從上次吃完的地方跳回來
    show({ [from]: `w${type}`, [to]: `b${victim}` });
    show({ [to]: `w${type}` }, { from, to });
  }
}
