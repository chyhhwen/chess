// 聊天與快速表情的畫面：聊天紀錄、表情按鈕、輸入框，還有棋手名牌旁邊的對話泡泡。
// 協定（CHAT 訊息、紀錄上限）在 session.js，這裡只管 DOM。
// 對方送來的文字一律用 textContent 放進去，不用 innerHTML（架構文件第 6 節）。
import { EMOTES, MAX_CHAT_LENGTH } from './protocol.js';

/** 表情的名稱：按鈕的提示文字，也是螢幕閱讀器唸的內容 */
export const EMOTE_NAMES = { happy: '開心', surprised: '驚訝', thinking: '思考', crying: '哭哭', angry: '生氣', love: '愛心' };
/** 對話泡泡顯示多久 */
const BUBBLE_MS = 4000;
/** 畫面上最多留幾則（session 也只留這麼多） */
const MAX_ITEMS = 200;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** 表情圖：<svg><use href="#emote-{顏色}{代號}"></svg>。圖庫（team.js 的 teamSheet）由 main.js 放進頁面 */
export function emoteIcon(color, emote) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'emote');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', EMOTE_NAMES[emote]);
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#emote-${color}${emote}`);
  svg.append(use);
  return svg;
}

/**
 * 送出去的表情：把現在的圖複製一份，不用 <use>。各人帶各人的隊伍，再來一局換顏色之後，
 * 圖庫裡同一個 id 會變成另一個人的寵物，已經送出的不能跟著變臉
 */
function sentEmote({ color, emote }) {
  const svg = emoteIcon(color, emote), symbol = document.getElementById(`emote-${color}${emote}`);
  for (const name of ['viewBox', 'shape-rendering']) svg.setAttribute(name, symbol.getAttribute(name));
  svg.replaceChildren(...symbol.cloneNode(true).childNodes);
  return svg;
}

export class ChatView {
  #log;
  #input;
  #send;
  #buttons;
  #seen = 0;              // 已經畫出來的最後一則的 id
  #color = null;          // 表情按鈕現在用的顏色
  #bubbles = new Map();   // 泡泡元素 → 收起來的計時器
  #onShow;

  /**
   * @param {object} o
   * @param {HTMLOListElement} o.log 聊天紀錄
   * @param {HTMLFormElement} o.form 有一個 input 和送出按鈕的表單
   * @param {HTMLElement} o.emotes 放表情按鈕的容器
   * @param {(text: string) => boolean} o.onText 送出文字，送出去了回傳 true（輸入框才清空）
   * @param {(emote: string) => void} o.onEmote 送出表情
   * @param {(color: string, emote: string) => void} [o.onShow] 畫面上冒出一個表情（自己或對手送的）
   */
  constructor({ log, form, emotes, onText, onEmote, onShow }) {
    this.#log = log;
    this.#onShow = onShow;
    this.#input = form.querySelector('input');
    this.#send = form.querySelector('button');
    this.#input.maxLength = MAX_CHAT_LENGTH;
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (onText(this.#input.value)) this.#input.value = '';
    });
    this.#buttons = EMOTES.map(emote => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'emote-btn';
      b.title = EMOTE_NAMES[emote];
      b.dataset.emote = emote;
      b.addEventListener('click', () => onEmote(emote));
      emotes.append(b);
      return b;
    });
    this.reset();
  }

  /** 換了房間：清空紀錄、收起泡泡 */
  reset() {
    this.#seen = 0;
    this.#log.replaceChildren(placeholder());
    this.clearBubbles();
  }

  clearBubbles() {
    for (const [el, timer] of this.#bubbles) {
      clearTimeout(timer);
      el.hidden = true;
    }
    this.#bubbles.clear();
  }

  /**
   * 照 session 更新：補上新的訊息、新訊息在送出的人名牌旁邊冒泡泡。
   * bubbleFor(color) 回傳那個顏色的棋手名牌裡的泡泡元素
   */
  update(session, bubbleFor) {
    const { myColor, canChat } = session;
    if (myColor && myColor !== this.#color) {   // 表情按鈕用自己的顏色（再來一局會換）
      this.#color = myColor;
      for (const b of this.#buttons) b.replaceChildren(emoteIcon(myColor, b.dataset.emote));
    }
    for (const el of [this.#input, this.#send, ...this.#buttons]) el.disabled = !canChat;
    this.#input.placeholder = canChat ? `說點什麼…（最多 ${MAX_CHAT_LENGTH} 字）` : '沒有連線，不能聊天';

    const fresh = session.chat.filter(m => m.id > this.#seen);
    if (!fresh.length) return;
    if (this.#seen === 0) this.#log.replaceChildren();   // 拿掉「還沒有訊息」
    for (const m of fresh) {
      this.#log.append(item(m));
      this.#bubble(bubbleFor(m.color), m);
    }
    const last = fresh.findLast(m => m.emote);   // 一次來好幾個只做最後一個
    if (last) this.#onShow?.(last.color, last.emote);
    this.#seen = fresh.at(-1).id;
    while (this.#log.children.length > MAX_ITEMS) this.#log.firstElementChild.remove();
    this.#log.scrollTop = this.#log.scrollHeight;
  }

  #bubble(el, m) {
    if (!el) return;
    clearTimeout(this.#bubbles.get(el));
    el.replaceChildren(m.emote ? sentEmote(m) : document.createTextNode(m.text));
    el.classList.toggle('has-emote', !!m.emote);
    el.title = m.text ?? '';
    el.hidden = false;
    this.#bubbles.set(el, setTimeout(() => {
      el.hidden = true;
      this.#bubbles.delete(el);
    }, BUBBLE_MS));
  }
}

function item(m) {
  const li = document.createElement('li');
  li.className = m.from === 'me' ? 'me' : 'peer';
  const who = document.createElement('span');
  who.className = 'sr-only';
  who.textContent = m.from === 'me' ? '你：' : '對手：';
  li.append(who);
  if (m.emote) {
    li.classList.add('emote-msg');
    li.append(sentEmote(m));
  } else {
    li.append(document.createTextNode(m.text));
  }
  return li;
}

function placeholder() {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = '還沒有訊息。按下面的圖可以送表情。';
  return li;
}
