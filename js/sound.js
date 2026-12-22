// 聲音：背景音樂（譜在 music.js）和音效（譜在 effects.js），都用 piano.js 的鋼琴彈。整個網頁共用一個 Sound，在 main.js 建立。
//
// 瀏覽器要使用者點過網頁才准出聲：第一次點擊、按鍵的時候才打開（#open），錄音也是那時候才下載；音樂和音效都關掉就完全不下載。
// 音樂一小節一小節排：計時器每隔一下看看接下來 AHEAD 秒要不要再排一小節，切換平常、緊張（mood）都在小節的交界。
// 切到別的分頁時音樂停下來（音效照播，才聽得到對手走了）。
import { bar, ENTRY, LENGTH } from './music.js';
import { SPELLS, STAGE, GAME, MOVES, chordTone, stepCues } from './effects.js';
import { Piano } from './piano.js';

const CUES = { ...SPELLS, ...STAGE, game: GAME, move: MOVES };
/** 全部、音樂、音效的音量，和各自送多少去殘響 */
const VOLUME = { master: 1.6, music: 0.62, effects: 1 };
const ROOM = { music: 0.34, effects: 0.16 };
/** 殘響多長（秒） */
const ECHO = 1.8;
/** 先排好接下來幾秒的音樂、多久看一次（毫秒） */
const AHEAD = 0.7, TICK_MS = 150;
/** 分出勝負時音樂停多久（毫秒）：等 effects.js 的勝負曲子彈完 */
const ENDING_MS = 4200;
/** 沒有音樂時，走子用 C 大三和弦 */
const HOME_CHORD = [0, 4, 7];

/** 照真的鋼琴，低音在左邊、高音在右邊 */
const panOf = m => Math.max(-0.5, Math.min(0.5, (m - 62) / 80));

/** 把 { music, effects } 接到喇叭：各自的音量、殘響，最後壓住不要爆音 */
export function mixer(ctx) {
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -9, knee: 6, ratio: 14, attack: 0.002, release: 0.18 });
  const master = new GainNode(ctx, { gain: VOLUME.master });
  master.connect(limiter).connect(ctx.destination);
  // 房間的殘響：越來越小聲的雜訊，拿來跟琴聲卷積
  const echo = ctx.createBuffer(2, Math.round(ctx.sampleRate * ECHO), ctx.sampleRate);
  for (const c of [0, 1]) {
    const x = echo.getChannelData(c);
    let soft = 0;
    for (let i = 0; i < x.length; i++) {
      const t = i / x.length;
      soft += (Math.random() * 2 - 1 - soft) * (0.6 - 0.45 * t);   // 越後面越悶
      x[i] = soft * (1 - t) ** 3 * Math.min(1, i / (ctx.sampleRate * 0.012));
    }
  }
  const room = new ConvolverNode(ctx, { buffer: echo });
  room.connect(master);
  const bus = name => {
    const gain = new GainNode(ctx, { gain: VOLUME[name] });
    gain.connect(master);
    gain.connect(new GainNode(ctx, { gain: ROOM[name] })).connect(room);
    return gain;
  };
  return { music: bus('music'), effects: bus('effects') };
}

/** 彈一段音效的譜：從 at（ctx 的時間）開始，那一段長 ms 毫秒，走子的音照 chord 挑 */
export function playCue(piano, out, voices, at, ms = 0, chord = HOME_CHORD) {
  const seconds = Math.max(0.05, ms / 1000);
  for (const { step, fit, ...voice } of voices) {
    const scale = fit ? seconds : 1, m = step === undefined ? voice.m : chordTone(chord, step);
    piano.note(out, { ...voice, m, at: at + voice.at * scale, len: voice.len * scale, pan: panOf(m) });
  }
}

/** 彈一小節音樂（music.js 的 bar）：越輕的音越悶 */
export function playBar(piano, out, { notes }, at) {
  for (const { m, at: t, len, v } of notes) {
    piano.note(out, { m, at: at + t, len, gain: 0.9 * v ** 1.6, cut: 700 + 7000 * v ** 1.7, release: 0.5, pan: panOf(m) });
  }
}

export class Sound {
  #ctx = null;
  #piano = null;
  #mix = null;
  #duck = null;           // 音樂接到這裡，過場時壓低；每次停下來都換新的，已經排好的音才不會跟之後的疊在一起
  #out = null;            // 現在的音效接到這裡；stop 時整個關掉換新的
  #on = { music: true, effects: true };
  #mood = 'calm';
  #level = 1;
  #timer = 0;
  #next = null;           // 接下來要排的小節：{ mood, i, at }
  #bars = [];             // 排好了的小節：{ at, chord }

  constructor() {
    // 觸控要放開才算點過；一直聽著，因為手機來電之類的會把聲音停掉，下次點擊再打開。
    // click 比按鈕自己的處理還晚收到：按開關把聲音打開的那一下，這時候才知道要開
    for (const type of ['pointerdown', 'pointerup', 'keydown', 'click']) globalThis.addEventListener?.(type, () => this.#open());
    globalThis.document?.addEventListener('visibilitychange', () => this.#flow());
  }

  get music() {
    return this.#on.music;
  }

  set music(on) {
    this.#on.music = !!on;
    this.#flow();
  }

  get effects() {
    return this.#on.effects;
  }

  set effects(on) {
    this.#on.effects = !!on;
    if (!on) this.stop();
    this.#flow();
  }

  /** 音樂的氣氛：'calm' 或 'tense'。變緊張下一小節就換；變回平常會先彈完那八小節 */
  set mood(mood) {
    this.#mood = mood;
  }

  /** 把音樂壓低（過場的時候才聽得到音效）；1 是平常，0 是停下來（結局有自己的音樂） */
  duck(level) {
    this.#level = level;
    this.#flow();
  }

  /** 走了一步的聲音（effects.js 的 stepCues），現在馬上播。3D 棋盤有動畫的時候自己配合落地的時間 */
  step(change, more) {
    for (const [set, cue, wait] of stepCues(change, more)) this.play(set, cue, 0, wait);
  }

  /** 分出勝負的曲子（'win'、'lose'、'draw'）：音樂先停，彈完再回來 */
  ending(cue) {
    if (!this.#on.effects) return;
    this.duck(0);
    this.play('game', cue, 0, 600);
    setTimeout(() => this.duck(1), ENDING_MS);
  }

  /** 播 set 的 cue（effects.js：哪種咒語、哪段演出、'game'、'move'）；ms 是那一段多長，照著伸縮的音才需要；wait 毫秒之後才開始 */
  play(set, cue, ms = 0, wait = 0) {
    if (!this.#on.effects || this.#ctx?.state !== 'running') return;
    if (!this.#out) {
      this.#out = new GainNode(this.#ctx);
      this.#out.connect(this.#mix.effects);
    }
    const now = this.#ctx.currentTime, playing = this.#bars.findLast(b => b.at <= now + 0.05);
    playCue(this.#piano, this.#out, CUES[set][cue], now + wait / 1000, ms, this.#timer ? playing?.chord : undefined);
  }

  /** 音效馬上安靜（跳過過場、關掉音效） */
  stop() {
    if (!this.#out) return;
    const out = this.#out, now = this.#ctx.currentTime;
    this.#out = null;
    out.gain.setValueAtTime(1, now);
    out.gain.linearRampToValueAtTime(0, now + 0.06);   // 直接切斷會「啪」一聲
    setTimeout(() => out.disconnect(), 120);
  }

  /** 使用者點了網頁：打開聲音、下載錄音 */
  #open() {
    if (!this.#on.music && !this.#on.effects) return;
    try {
      if (!this.#ctx) {
        this.#ctx = new AudioContext();
        this.#piano = new Piano(this.#ctx);
        this.#mix = mixer(this.#ctx);
      }
      if (this.#ctx.state !== 'running') this.#ctx.resume().then(() => this.#flow(), () => {});
      this.#piano.load().then(() => this.#flow());
    } catch { /* 這個瀏覽器不能出聲 */ }
  }

  /** 照現在的設定讓音樂走或停、調音量 */
  #flow() {
    if (!this.#ctx) return;
    const go = this.#on.music && this.#level > 0 && !globalThis.document?.hidden && this.#ctx.state === 'running' && this.#piano.ready;
    const now = this.#ctx.currentTime;
    if (go && !this.#timer) {
      this.#duck = new GainNode(this.#ctx, { gain: 0 });
      this.#duck.connect(this.#mix.music);
      this.#next = { mood: this.#mood, i: this.#next?.mood === this.#mood ? this.#next.i : 0, at: now + 0.4 };
      this.#bars = [];
      this.#timer = setInterval(() => this.#fill(), TICK_MS);
      this.#fill();
    }
    if (!this.#duck) return;
    const { gain } = this.#duck;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(go ? this.#level : 0, now, go ? 0.5 : 0.12);   // 出來慢慢的，收掉快一點
    if (go) return;
    clearInterval(this.#timer);
    this.#timer = 0;
    const old = this.#duck;
    this.#duck = null;
    setTimeout(() => old.disconnect(), 900);
  }

  /** 排好接下來 AHEAD 秒的小節 */
  #fill() {
    const now = this.#ctx.currentTime, next = this.#next;
    if (next.at < now) next.at = now + 0.1;   // 電腦睡過覺、分頁卡住：從現在接下去
    while (next.at < now + AHEAD) {
      if (this.#mood !== next.mood && (next.mood === 'calm' || next.i % LENGTH.tense === 0)) Object.assign(next, { mood: this.#mood, i: ENTRY[this.#mood] });
      const music = bar(next.mood, next.i++);
      playBar(this.#piano, this.#duck, music, next.at);
      this.#bars.push({ at: next.at, chord: music.chord });
      next.at += music.seconds;
    }
    while (this.#bars[1]?.at <= now) this.#bars.shift();
  }
}
