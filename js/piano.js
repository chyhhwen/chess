// 鋼琴：把 assets/piano/ 的錄音彈出來。背景音樂（music.js）和所有音效（effects.js）都從這裡出聲，沒有別的音源。
//
// 錄音是史坦威 Model B 的單音（愛荷華大學 Musical Instrument Samples，怎麼做的寫在 tools/piano.mjs）：
// mf 中等力道，整個鍵盤；ff 用力彈，只有中低音，給爆炸、落雷這種大聲的用。
// 每隔大三度才有一個檔案，中間的音拿最近的來升降（播快一點、慢一點），最多差兩個半音，聽不出來。
// 全部約 1 MB，要出聲的時候才下載（load），還沒下載好的音就先不出聲。

/** 有錄音的音：力道 → { MIDI 音高: 幾秒 }。低音延續得久，剪長一點 */
const every = (from, to, seconds) => Object.fromEntries(Array.from({ length: (to - from) / 4 + 1 }, (_, i) => [from + i * 4, seconds(from + i * 4)]));
export const SAMPLES = {
  mf: every(24, 108, m => (m < 48 ? 5 : m < 64 ? 4.4 : m < 80 ? 3.6 : m < 96 ? 2.4 : 1.2)),
  ff: every(24, 72, () => 3),
};
/** 鋼琴彈得到的音 */
export const LOWEST = 21, HIGHEST = 108;

const KEYS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** 'C4'、'F#5'、'Bb3' → MIDI 音高（C4 是 60） */
export function midi(name) {
  const [, key, sign, octave] = /^([A-G])([#b]?)(\d)$/.exec(name);
  return KEYS[key] + (sign === '#' ? 1 : sign === 'b' ? -1 : 0) + 12 * (Number(octave) + 1);
}

/** 音高 m 要拿哪個錄音來播、播多快。那種力道沒有錄到這麼高的音就用中等力道的 */
export function pick(m, force = 'mf') {
  const near = f => Object.keys(SAMPLES[f]).map(Number).reduce((a, b) => (Math.abs(b - m) < Math.abs(a - m) ? b : a));
  const layer = Math.abs(near(force) - m) > 3 ? 'mf' : force, from = near(layer);
  return { layer, from, rate: 2 ** ((m - from) / 12) };
}

const urlOf = (layer, m) => new URL(`../assets/piano/${layer}/${m}.mp3`, import.meta.url);

export class Piano {
  #ctx;
  #notes = new Map();     // 'mf60' → { buffer, start: 從第幾秒開始有聲音 }
  #backward = new Map();  // 倒過來的，要用到才做
  #loading = null;

  constructor(ctx) {
    this.#ctx = ctx;
  }

  /** 錄音下載好了沒 */
  get ready() {
    return this.#notes.size > 0;
  }

  /** 下載、解碼全部的錄音（只會做一次）。有的失敗也沒關係，就少那個音；全部失敗的話下次再試 */
  load() {
    return this.#loading ??= Promise.all(Object.entries(SAMPLES).flatMap(([layer, notes]) => Object.keys(notes).map(async m => {
      try {
        const res = await fetch(urlOf(layer, m));
        if (!res.ok) throw new Error(`${res.status}`);
        const buffer = await this.#ctx.decodeAudioData(await res.arrayBuffer());
        // MP3 開頭會多一小段空白，每種瀏覽器留的不一樣：從真的有聲音的地方開始播，才不會慢半拍
        const x = buffer.getChannelData(0);
        let i = 0;
        while (i < x.length && Math.abs(x[i]) < 0.01) i++;
        this.#notes.set(layer + m, { buffer, start: Math.max(0, i / buffer.sampleRate - 0.002) });
      } catch { /* 沒有這個音 */ }
    }))).then(() => {
      if (!this.#notes.size) this.#loading = null;
      return this.#notes.size > 0;
    });
  }

  /** 倒著播的：越來越大聲，在最後（原本敲下去的地方）停住 */
  #reversed(key) {
    if (!this.#backward.has(key)) {
      const { buffer, start } = this.#notes.get(key), from = Math.round(start * buffer.sampleRate);
      const x = buffer.getChannelData(0).slice(from).reverse(), back = this.#ctx.createBuffer(1, x.length, buffer.sampleRate);
      back.copyToChannel(x, 0);
      this.#backward.set(key, back);
    }
    return this.#backward.get(key);
  }

  /**
   * 彈一個音，接到 out：m 音高（MIDI，可以有小數）、at 什麼時候（ctx 的時間，秒）、gain 多大聲、len 按住多久（秒，放開之後 release 秒內消失）、
   * force 力道、back 倒著播（在 at + len 的時候最大聲）、cut 悶一點（只留這個頻率以下的）、
   * bend 滑音（按住的時候音高依序滑過這幾個，單位是半音）、pan 左右（-1 到 1）
   */
  note(out, { m, at, gain, len, release = 0.12, force = 'mf', back = false, cut = 0, bend = null, pan = 0 }) {
    const ctx = this.#ctx, { layer, from, rate } = pick(m, force), key = layer + from, sample = this.#notes.get(key);
    if (!sample) return;
    const buffer = back ? this.#reversed(key) : sample.buffer;
    const source = new AudioBufferSourceNode(ctx, { buffer }), level = new GainNode(ctx, { gain }), side = new StereoPannerNode(ctx, { pan });
    const t = Math.max(at, ctx.currentTime), end = t + len;
    source.playbackRate.setValueAtTime(rate * 2 ** ((bend?.[0] ?? 0) / 12), t);
    bend?.slice(1).forEach((b, i) => source.playbackRate.exponentialRampToValueAtTime(rate * 2 ** (b / 12), t + (len * (i + 1)) / (bend.length - 1)));
    let last = source;
    if (cut) last = last.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: cut, Q: 0.4 }));
    last.connect(level).connect(side).connect(out);
    if (back) {              // 從錄音中間開始，直接放會「啪」一聲
      level.gain.setValueAtTime(0, t);
      level.gain.linearRampToValueAtTime(gain, t + len * 0.6);
    }
    level.gain.setValueAtTime(gain, end);
    level.gain.setTargetAtTime(0, end, (back ? 0.02 : release) / 3);
    source.start(t, back ? Math.max(0, buffer.duration - len * rate) : sample.start);
    source.stop(end + (back ? 0.05 : release * 1.7));
    source.onended = () => side.disconnect();
  }
}
