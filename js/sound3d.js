// 3D 吃子過場的音效：全部用 Web Audio 現場合成，沒有音檔、不用下載。
// 一種咒語一套（SOUNDS）：charge 蓄力、cast 咒語飛出去、hit 打中、vanish 被吃的貓消失；land 是攻擊方落地，大家共用。
// 什麼時候播由 board3d.js 照過場的時間表決定。配方只是資料，tests/sound3d.test.js 會檢查。
//
// 一個聲音（voice）：
// - wave：'sine'、'triangle'、'square'、'sawtooth'，或 'noise'（白噪音）
// - f：[開始, 結束] 的頻率；wave 是 noise 時改成濾波器的頻率，filter 是哪種（預設 lowpass）
// - at、len：什麼時候開始、多長（秒）；fit 是 true 時照那一段的長度伸縮（蓄力、飛過去要剛好接上）
// - gain：多大聲（0 到 1）；attack：多久到最大聲（秒，fit 時也跟著伸縮）

const v = (wave, f, at, len, gain, more = {}) => ({ wave, f, at, len, gain, attack: 0.008, ...more });
const noise = (filter, f, at, len, gain, more = {}) => v('noise', f, at, len, gain, { filter, ...more });
/** 一串音：每個隔 gap 秒 */
const notes = (wave, list, at, gap, len, gain) => list.map((f, i) => v(wave, [f, f], at + i * gap, len, gain));
const swell = { fit: true, attack: 0.7 };

export const SOUNDS = {
  // 星星連發：叮叮叮往上爬，三下、打飛時「啾——」滑上去
  p: {
    charge: [v('triangle', [300, 900], 0, 1, 0.16, swell), ...notes('sine', [1047, 1319, 1568], 0.12, 0.12, 0.2, 0.08)],
    cast: [0, 0.07, 0.14].flatMap(at => [v('square', [1500, 420], at, 0.16, 0.07), v('sine', [2100, 900], at, 0.2, 0.1)]),
    hit: [...notes('triangle', [1568, 2093, 2637], 0, 0.05, 0.3, 0.14), noise('bandpass', [1800, 500], 0, 0.16, 0.35), v('sine', [320, 1500], 0.08, 0.6, 0.14)],
    vanish: [noise('highpass', [2500, 5000], 0, 0.2, 0.2), ...notes('sine', [2093, 1568], 0, 0.07, 0.25, 0.1)],
  },
  // 火球：轟——，打中時爆炸加上劈啪的火
  n: {
    charge: [noise('bandpass', [200, 1100], 0, 1, 0.4, swell), v('sawtooth', [60, 130], 0, 1, 0.1, swell)],
    cast: [noise('lowpass', [2600, 500], 0, 1, 0.6, { fit: true, attack: 0.1 }), v('sine', [200, 70], 0, 0.35, 0.3)],
    hit: [v('sine', [150, 35], 0, 0.6, 0.65), noise('lowpass', [3000, 250], 0, 0.9, 0.6), ...[0.15, 0.27, 0.34, 0.48, 0.6, 0.71].map(at => noise('highpass', [2500, 3500], at, 0.035, 0.28))],
    vanish: [noise('lowpass', [1200, 200], 0, 0.45, 0.4), noise('highpass', [3000, 6000], 0, 0.35, 0.1)],
  },
  // 閃電：雲裡悶悶的雷，劈下來尖銳的一聲，再滾雷
  b: {
    charge: [v('sawtooth', [90, 240], 0, 1, 0.09, swell), noise('highpass', [3000, 6000], 0, 1, 0.07, swell)],
    cast: [v('sine', [500, 1400], 0, 0.25, 0.14), noise('lowpass', [130, 260], 0, 1, 0.8, { fit: true, attack: 0.8 })],
    hit: [noise('highpass', [5000, 900], 0, 0.2, 0.65), v('sawtooth', [1900, 60], 0, 0.22, 0.25), noise('lowpass', [700, 90], 0.03, 1.5, 0.8), ...[0.13, 0.26, 0.39].map(at => v('square', [130, 90], at, 0.07, 0.12))],
    vanish: [noise('bandpass', [3500, 700], 0, 0.22, 0.35), noise('lowpass', [220, 70], 0.05, 0.8, 0.45)],
  },
  // 地裂：低沉的轟隆，石頭一根接一根，最後一大聲
  r: {
    charge: [noise('lowpass', [90, 260], 0, 1, 0.8, swell), v('triangle', [45, 65], 0, 1, 0.3, swell)],
    cast: [0, 0.2, 0.4, 0.6, 0.8].flatMap((at, i) => [noise('lowpass', [650 + i * 80, 150], at, 0.22, 0.5, { fit: true }), v('sine', [130 + i * 12, 55], at, 0.2, 0.35, { fit: true })]),
    hit: [v('sine', [120, 30], 0, 0.7, 0.8), noise('lowpass', [1500, 150], 0, 0.7, 0.75), v('sine', [260, 800], 0.05, 0.35, 0.1), v('sine', [800, 200], 0.42, 0.4, 0.1)],
    vanish: [noise('lowpass', [1000, 120], 0, 0.45, 0.65), v('sine', [100, 40], 0, 0.3, 0.55)],
  },
  // 冰凍：玻璃一樣的高音，結冰嘎吱嘎吱，最後碎一地
  q: {
    charge: [v('sine', [880, 1760], 0, 1, 0.09, swell), v('sine', [1320, 2650], 0, 1, 0.06, swell)],
    cast: [v('triangle', [2400, 1200], 0, 1, 0.12, { fit: true, attack: 0.1 }), noise('bandpass', [6000, 3000], 0, 1, 0.3, { fit: true, attack: 0.2 })],
    hit: [...notes('sine', [2093, 2489, 3136, 3729], 0, 0.06, 0.5, 0.09), ...[0.1, 0.22, 0.31, 0.45, 0.53, 0.64].map((at, i) => noise('bandpass', [1800 + i * 350, 2600 + i * 350], at, 0.05, 0.6))],
    vanish: [noise('highpass', [4000, 7000], 0, 0.4, 0.4), ...notes('triangle', [3520, 2794, 4186, 2349, 3136], 0, 0.045, 0.3, 0.12)],
  },
  // 傳送門：莊嚴的和弦，對方越轉越高，「咻」一聲關上
  k: {
    charge: [262, 330, 392].map(f => v('triangle', [f / 2, f], 0, 1, 0.1, swell)),
    cast: [...notes('sine', [523, 659, 784, 1047], 0, 0.08, 0.4, 0.12), noise('bandpass', [700, 2200], 0, 1, 0.2, { fit: true, attack: 0.5 })],
    hit: [...[262, 392, 523, 659].map(f => v('triangle', [f, f], 0, 1, 0.11)), v('sine', [220, 1800], 0, 0.95, 0.14, { attack: 0.3 })],
    vanish: [v('sine', [1800, 120], 0, 0.28, 0.25), ...notes('sine', [1047, 1319, 1568, 2093], 0.05, 0.05, 0.5, 0.1)],
  },
};

/** 攻擊方落地 */
export const LAND = [v('sine', [170, 60], 0, 0.14, 0.45), noise('lowpass', [700, 200], 0, 0.08, 0.3)];

const VOLUME = 1.6;

/** 播音效。瀏覽器不支援、還不准出聲（使用者還沒點過網頁）就安靜地不播 */
export class SpellSound {
  #ctx = null;
  #out = null;      // 這一段過場的音量；skip 時整個關掉換新的
  #master;
  #noise;
  #on = true;
  // 瀏覽器要使用者點過網頁才准出聲：先趁第一次點擊把它打開，之後對手吃子也播得出來
  #unlock = () => {
    if (this.#on) this.#open();
  };

  constructor() {
    for (const type of ['pointerdown', 'keydown']) globalThis.addEventListener?.(type, this.#unlock);
  }

  get enabled() {
    return this.#on;
  }

  set enabled(on) {
    this.#on = !!on;
    if (!on) this.stop();
  }

  /** 播 type 的 cue（charge、cast、hit、vanish、land）；ms 是那一段多長，fit 的聲音照這個伸縮 */
  play(type, cue, ms = 0) {
    if (!this.#on || !this.#open() || this.#ctx.state !== 'running') return;
    this.#out ??= new GainNode(this.#ctx);
    this.#out.connect(this.#master);
    for (const voice of cue === 'land' ? LAND : SOUNDS[type][cue]) this.#voice(voice, ms / 1000);
  }

  /** 馬上安靜（跳過過場、關掉音效） */
  stop() {
    if (!this.#out) return;
    const out = this.#out, now = this.#ctx.currentTime;
    this.#out = null;
    out.gain.setValueAtTime(1, now);
    out.gain.linearRampToValueAtTime(0, now + 0.05);   // 直接切斷會「啪」一聲
    setTimeout(() => out.disconnect(), 100);
  }

  dispose() {
    for (const type of ['pointerdown', 'keydown']) globalThis.removeEventListener?.(type, this.#unlock);
    this.#ctx?.close().catch(() => {});
    this.#ctx = this.#out = null;
    this.#on = false;
  }

  #open() {
    try {
      if (!this.#ctx) {
        const ctx = new AudioContext();
        // 好幾個聲音疊在一起時壓住，不會爆音
        const limiter = new DynamicsCompressorNode(ctx, { threshold: -12, ratio: 8 });
        this.#master = new GainNode(ctx, { gain: VOLUME });
        this.#master.connect(limiter).connect(ctx.destination);
        this.#noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const data = this.#noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        this.#ctx = ctx;
      }
      if (this.#ctx.state !== 'running') this.#ctx.resume().catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  #voice({ wave, filter = 'lowpass', f, at, len, gain, attack, fit }, seconds) {
    const ctx = this.#ctx, scale = fit ? Math.max(0.05, seconds) : 1;
    const start = ctx.currentTime + at * scale, end = start + len * scale;
    const sweep = param => {
      param.setValueAtTime(f[0], start);
      param.exponentialRampToValueAtTime(f[1], end);
    };
    const envelope = new GainNode(ctx, { gain: 0 });
    let source;
    if (wave === 'noise') {
      source = new AudioBufferSourceNode(ctx, { buffer: this.#noise, loop: true });
      const shape = new BiquadFilterNode(ctx, { type: filter, Q: filter === 'bandpass' ? 1.5 : 0.7 });
      sweep(shape.frequency);
      source.connect(shape).connect(envelope);
    } else {
      source = new OscillatorNode(ctx, { type: wave });
      sweep(source.frequency);
      source.connect(envelope);
    }
    envelope.connect(this.#out);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + attack * scale);
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    source.start(start);
    source.stop(end + 0.02);
    source.onended = () => envelope.disconnect();
  }
}
