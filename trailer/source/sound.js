// 把 score.js 的譜彈成聲音，算成一個 WAV。
//
// 錄音是史坦威 Model B（愛荷華大學 Musical Instrument Samples），88 個鍵各錄了小聲、中等、用力三次；render.mjs 剪好從 /~piano/ 給。
// 沒有那個素材庫（render.mjs 沒給 --piano）就用遊戲自己的 js/piano.js，音比較少、單聲道，但譜一樣彈得出來。
//
// 兩支麥克風：很多音左右幾乎相反（混成單聲道會不見，手機就是這樣放的），所以拿大聲的那支當中間，
// 另一支只用來分左右（左邊加、右邊減，混成單聲道剛好抵銷），低音留在中間。
import { playCue } from '../../js/sound.js';
import { Piano } from '../../js/piano.js';
import { score } from './score.js';

export const RATE = 44100;
/** 整部片多大聲（LUFS，YouTube 是 −14）、最高到哪（dBFS） */
const TARGET = -14.5, CEILING = -1.2;
/** 音樂、音效各自的音量，和各送多少去殘響 */
const LEVEL = { music: 0.95, effects: 0.8 }, ROOM = { music: 0.2, effects: 0.17 };
/** 每個錄音先調成一樣大聲（最大聲的 0.1 秒），跟 tools/piano.mjs 一樣，遊戲的音效譜搬過來大小才對 */
const LOUD = 0.11, WIDTH = 0.42;
const tilt = m => 10 ** (-Math.max(0, (m - 84) / 24) * 5 / 20), rumble = m => (m < 48 ? 25 : m < 72 ? 50 : 120);
const { sin, cos, exp, sqrt, abs, max, min, PI, round, log10 } = Math;

/* ─── 濾波、量大小 ─── */

function biquad(x, [b0, b1, b2, a1, a2]) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    y[i] = v;
  }
  return y;
}
function highpass(x, f) {
  const w = 2 * PI * f / RATE, a = sin(w) / Math.SQRT2, c = cos(w), a0 = 1 + a;
  return biquad(x, [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - a) / a0]);
}
/** 素材庫的錄音裡有單點的數位雜點（大約每半秒一個）：跟左右四點內插的值差很多，附近又沒有別的地方差這麼多，就換成內插的值 */
function mend(x) {
  const guess = i => (4 * (x[i - 1] + x[i + 1]) - x[i - 2] - x[i + 2]) / 6, n = x.length, off = new Float32Array(n);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 2; i < n - 2; i++) off[i] = abs(x[i] - guess(i));
    for (let i = 62; i < n - 62; i++) {
      const a = off[i];
      if (a < 0.0003 || a < off[i - 1] || a < off[i + 1]) continue;
      let near = 0;
      for (let j = 3; j <= 60 && near * 4 < a; j++) near = max(near, off[i - j], off[i + j]);
      if (near * 4 < a) x[i] = guess(i);
    }
  }
  return x;
}
/** 耳朵的感覺（ITU-R BS.1770 的 K 加權，44.1 kHz） */
const weigh = x => biquad(biquad(x, [1.530841230050348, -2.650979995154729, 1.1690790799215869, -1.6636551132560204, 0.7125954280732254]), [1, -2, 1, -1.9891696736297957, 0.9891990357870394]);
const dot = (a, b, n = a.length) => { let s = 0; for (let i = 0; i < min(n, a.length); i++) s += a[i] * b[i]; return s; };

/** 整段多大聲（LUFS），和每一格（0.4 秒，每 0.1 秒一格）多大聲 */
export function loudness(channels) {
  const k = channels.map(weigh), hop = round(RATE * 0.1), size = hop * 4, blocks = [];
  for (let i = 0; i + size <= k[0].length; i += hop) blocks.push(k.reduce((s, x) => { let e = 0; for (let j = i; j < i + size; j++) e += x[j] * x[j]; return s + e / size; }, 0));
  const lufs = e => -0.691 + 10 * log10(max(e, 1e-12)), mean = list => list.reduce((a, b) => a + b, 0) / max(1, list.length);
  const loud = blocks.filter(e => lufs(e) > -70), gate = lufs(mean(loud)) - 10;
  return { all: lufs(mean(loud.filter(e => lufs(e) > gate))), blocks: blocks.map(lufs) };
}

/* ─── 鋼琴 ─── */

const layerOf = (m, force) => (force === 'mf' && m >= 108 ? 'ff' : force);
/** 整理好的錄音（'mf60' → { buffer, rate }），錄好幾次的時候不用重做 */
const ready = new Map(), backward = new Map();
class Steinway {
  #ctx;
  constructor(ctx) { this.#ctx = ctx; }

  /** 下載、整理這些音。回傳拿到幾個 */
  async load(keys) {
    await Promise.all([...keys].map(key => ready.get(key) ?? ready.set(key, (async () => {
      const force = key.slice(0, 2), m = Number(key.slice(2));
      for (const d of [0, -1, 1, -2, 2]) {                                    // 素材庫少那個音就拿旁邊的
        const res = await fetch(`/~piano/${force}/${m + d}`);
        if (res.status === 200) { ready.set(key, { buffer: this.#prepare(new Int16Array(await res.arrayBuffer()), m), rate: 2 ** (-d / 12) }); return; }
      }
      ready.delete(key);
    })()).get(key)));
    return ready.size;
  }

  #prepare(pcm, m) {
    const n = pcm.length >> 1, sides = [0, 1].map(c => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = pcm[i * 2 + c] / 32768; return highpass(mend(x), rumble(m)); });
    const first = RATE * 2, [x, y] = dot(sides[0], sides[0], first) >= dot(sides[1], sides[1], first) ? sides : [sides[1], sides[0]];
    // 跟中間不一樣的部分才拿來分左右
    const xx = dot(x, x, first), same = dot(x, y, first) / xx, rest = highpass(y.map((v, i) => v - same * x[i]), 180), wide = WIDTH * sqrt(xx / max(1e-12, dot(rest, rest, first)));
    const k = weigh(x.subarray(0, first)), w = round(RATE * 0.1);
    let most = 0;
    for (let i = 0; i + w <= k.length; i += w >> 2) { let e = 0; for (let j = i; j < i + w; j++) e += k[j] * k[j]; most = max(most, sqrt(e / w)); }
    const gain = LOUD * tilt(m) / most, L = new Float32Array(n), R = new Float32Array(n), fade = min(n, round(RATE * (m >= 84 ? 1.5 : 2.5)));
    // 左右差太多的時候收一點。比的是平均大小：每一點都比的話，波形每次過零就被削出一個尖角，聽起來沙沙的
    const ear = 1 - exp(-1 / (RATE * 0.06));
    let mid = 0, far = 0;
    for (let i = 0; i < n; i++) {
      mid += (x[i] * x[i] - mid) * ear;
      far += ((wide * rest[i]) ** 2 - far) * ear;
      const g = gain * min(1, i / 60) * (n - i < fade ? sin(PI / 2 * (n - i) / fade) ** 2 : 1), s = wide * rest[i] * min(1, sqrt((mid + 1e-9) / (far + 1e-9)));
      L[i] = g * (x[i] + s);
      R[i] = g * (x[i] - s);
    }
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: RATE });
    buffer.copyToChannel(L, 0);
    buffer.copyToChannel(R, 1);
    return buffer;
  }

  #reversed(key) {
    if (!backward.has(key)) {
      const { buffer } = ready.get(key), back = new AudioBuffer({ numberOfChannels: 2, length: buffer.length, sampleRate: RATE });
      for (const c of [0, 1]) back.copyToChannel(buffer.getChannelData(c).slice().reverse(), c);
      backward.set(key, back);
    }
    return backward.get(key);
  }

  /** 跟 js/piano.js 的 Piano.note 一樣的用法 */
  note(out, { m, at, gain, len, release = 0.12, force = 'mf', back = false, cut = 0, bend = null, pan = 0 }) {
    const ctx = this.#ctx, key = layerOf(m, force) + m, sample = ready.get(key);
    if (!sample) return;
    const buffer = back ? this.#reversed(key) : sample.buffer, { rate } = sample;
    const source = new AudioBufferSourceNode(ctx, { buffer }), level = new GainNode(ctx, { gain: back ? 0 : gain }), side = new StereoPannerNode(ctx, { pan });
    const t = max(0, round(at * RATE) / RATE), end = t + len;
    source.playbackRate.setValueAtTime(rate * 2 ** ((bend?.[0] ?? 0) / 12), t);
    bend?.slice(1).forEach((b, i) => source.playbackRate.exponentialRampToValueAtTime(rate * 2 ** (b / 12), t + len * (i + 1) / (bend.length - 1)));
    let last = source;
    if (cut) last = last.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: cut, Q: 0.4 }));
    last.connect(level).connect(side).connect(out);
    if (back) {
      level.gain.setValueAtTime(0, t);
      level.gain.linearRampToValueAtTime(gain, t + len * 0.7);
    }
    level.gain.setValueAtTime(gain, end);
    level.gain.setTargetAtTime(0, end, (back ? 0.02 : release) / 3);
    source.start(t, back ? max(0, buffer.duration - len * rate) : 0);
    source.stop(end + (back ? 0.05 : release * 1.9));
  }
}

/** 音樂的一個音：越輕越悶，用力的換成用力彈的錄音 */
const touch = v => (v < 0.6 ? { force: 'mf', cut: 900 + 9500 * v ** 1.6 } : { force: 'ff', cut: 2600 + 13000 * min(1, (v - 0.6) / 0.35) });
const panOf = m => max(-0.42, min(0.42, (m - 62) / 90));

/** 照譜彈。only 是 'music' 或 'effects' 時只彈那一種（檢查大小聲用） */
function perform(piano, { music, effects }, { music: notes, cues }, only) {
  if (only !== 'effects') for (const { at, m, len, v, release = 0.22 } of notes) piano.note(music, { m, at, len, gain: 0.95 * v ** 1.45, release, pan: panOf(m), ...touch(v) });
  if (only !== 'music') for (const { at, voices, ms, gain, chord } of cues) playCue({ note: (out, o) => piano.note(out, { ...o, gain: o.gain * gain }) }, effects, voices, at, ms, chord);
}

/* ─── 錄音室 ─── */

/** 殘響：前面幾下牆壁的反射，後面越來越悶、越來越小聲的雜訊。左右不一樣才有空間感 */
function hall(ctx, seconds = 2.4) {
  const n = round(RATE * seconds), b = ctx.createBuffer(2, n, RATE);
  let seed = 20260;
  const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 31 - 1; };
  for (const c of [0, 1]) {
    const x = b.getChannelData(c);
    let low = 0, mid = 0;
    for (let i = round(RATE * 0.018); i < n; i++) {
      const t = i / RATE, v = noise();
      mid += (v - mid) * (0.12 + 0.5 * exp(-t * 3.2));                        // 高音先不見
      low += (mid - low) * 0.01;
      x[i] = (mid - low) * exp(-t * 6.9 / 1.9) * min(1, (t - 0.018) / 0.03) * 0.5;
    }
    [[0.0113, 0.5], [0.0171, 0.42], [0.0237, 0.36], [0.0313, 0.3], [0.0419, 0.24], [0.0547, 0.18]].forEach(([t, g], i) => { x[round(RATE * (t + (c ? 0.0021 : 0) * (i % 2 ? 1 : -1)))] += g * (i % 2 ? -1 : 1); });
  }
  return b;
}

/** 音樂變小再回來：[第幾秒, 壓到幾成, 多久] */
function carve(param, ducks, level) {
  param.setValueAtTime(level, 0);
  for (const [at, to, seconds] of [...ducks].sort((a, b) => a[0] - b[0])) {
    param.setTargetAtTime(level * to, max(0, at - 0.02), 0.012);
    param.setTargetAtTime(level, at + seconds, 0.12);
  }
}

async function record(piece, only) {
  const ctx = new OfflineAudioContext(2, round((piece.seconds + 0.5) * RATE), RATE), keys = new Set();
  perform({ note: (_, { m, force = 'mf' }) => keys.add(layerOf(m, force) + m) }, {}, piece, only);
  let piano = new Steinway(ctx);
  if (!await piano.load(keys)) { piano = new Piano(ctx); await piano.load(); }
  const master = new GainNode(ctx), room = new ConvolverNode(ctx, { buffer: hall(ctx) }), wet = new GainNode(ctx, { gain: 1 });
  master.connect(ctx.destination);
  room.connect(wet).connect(master);
  const bus = name => {
    const g = new GainNode(ctx, { gain: LEVEL[name] });
    g.connect(master);
    g.connect(new GainNode(ctx, { gain: ROOM[name] })).connect(room);
    return g;
  };
  const music = bus('music'), effects = bus('effects');
  carve(music.gain, piece.ducks, LEVEL.music);
  perform(piano, { music, effects }, piece, only);
  const done = await ctx.startRendering();
  return [0, 1].map(c => done.getChannelData(c).slice(0, round(piece.seconds * RATE)));
}

/* ─── 最後的大小聲 ─── */

/** 輕輕壓一下：太大聲的地方收一點，小聲的才聽得到。照 30 毫秒的平均大小 */
function squeeze([L, R], { over = 0.12, ratio = 2.2 } = {}) {
  const attack = 1 - exp(-1 / (RATE * 0.012)), release = 1 - exp(-1 / (RATE * 0.22)), ear = 1 - exp(-1 / (RATE * 0.03));
  let e = 0, g = 1;
  for (let i = 0; i < L.length; i++) {
    e += (max(L[i] * L[i], R[i] * R[i]) - e) * ear;
    const r = sqrt(e), want = r > over ? (r / over) ** (1 / ratio - 1) : 1;
    g += (want - g) * (want < g ? attack : release);
    L[i] *= g; R[i] *= g;
  }
}
/** 不准超過 top：先看後面 6 毫秒有沒有大聲的，提早慢慢收 */
function limit([L, R], top) {
  const n = L.length, look = round(RATE * 0.006), need = new Float32Array(n);
  for (let i = 0; i < n; i++) need[i] = min(1, top / max(1e-9, abs(L[i]), abs(R[i])));
  // 每一點看 [i, i+look] 裡最小的（單調佇列），再平滑
  const queue = new Int32Array(n), floor = new Float32Array(n);
  let head = 0, tail = 0;
  for (let i = n - 1; i >= 0; i--) {
    while (tail > head && need[queue[tail - 1]] >= need[i]) tail--;
    queue[tail++] = i;
    while (queue[head] > i + look) head++;
    floor[i] = need[queue[head]];
  }
  const release = 1 - exp(-1 / (RATE * 0.09));
  let g = 1, sum = 0;
  const smooth = new Float32Array(n), ring = new Float32Array(look).fill(1);
  sum = look;
  for (let i = 0; i < n; i++) {
    g = floor[i] < g ? floor[i] : g + (floor[i] - g) * release;
    sum += g - ring[i % look];
    ring[i % look] = g;
    smooth[i] = min(1, sum / look);
  }
  let least = 1;
  for (let i = 0; i < n; i++) { L[i] *= smooth[i]; R[i] *= smooth[i]; least = min(least, smooth[i]); }
  for (let i = 0; i < n; i++) { L[i] = max(-top, min(top, L[i])); R[i] = max(-top, min(top, R[i])); }
  return least;
}

function master(raw) {
  const top = 10 ** (CEILING / 20), base = raw.map(x => x.slice());
  let gain = 1;
  const first = loudness(base).all;
  gain = 10 ** ((-19 - first) / 20);
  base.forEach(x => { for (let i = 0; i < x.length; i++) x[i] *= gain; });
  squeeze(base);
  let lift = 10 ** ((TARGET - loudness(base).all) / 20), out, least;
  for (let k = 0; k < 4; k++) {
    out = base.map(x => { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] * lift; return y; });
    least = limit(out, top);
    lift *= 10 ** ((TARGET - loudness(out).all) / 20);
  }
  // 最後淡出
  const n = out[0].length, fade = round(RATE * 0.12);
  for (const x of out) for (let i = 0; i < fade; i++) x[n - 1 - i] *= i / fade;
  return { out, least };
}

/** 16 位元的 WAV */
export function wav([L, R]) {
  const n = L.length, b = new DataView(new ArrayBuffer(44 + n * 4)), text = (at, s) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); b.setUint32(4, 36 + n * 4, true); text(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 2, true);
  b.setUint32(24, RATE, true); b.setUint32(28, RATE * 4, true); b.setUint16(32, 4, true); b.setUint16(34, 16, true); text(36, 'data'); b.setUint32(40, n * 4, true);
  let seed = 7;
  const r = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let i = 0; i < n; i++) { b.setInt16(44 + i * 4, max(-32768, min(32767, round(L[i] * 32767 + r() - r()))), true); b.setInt16(46 + i * 4, max(-32768, min(32767, round(R[i] * 32767 + r() - r()))), true); }
  return new Blob([b.buffer], { type: 'audio/wav' });
}

/** 音樂、音效分開錄（同時算比較快），加起來才是整部片 */
let takes = null;
const tracks = piece => takes ??= Promise.all([record(piece, 'music'), record(piece, 'effects')]);
const sum = (a, b) => a.map((x, c) => x.map((v, i) => v + b[c][i]));

/** 整部片的聲音：{ channels: [左, 右], lufs, peak, least（最多壓了多少） } */
export async function soundtrack() {
  const { out, least } = master(sum(...await tracks(score()))), peak = out.reduce((p, x) => x.reduce((a, v) => max(a, abs(v)), p), 0);
  return { channels: out, lufs: loudness(out).all, peak: 20 * log10(peak), least: 20 * log10(least) };
}

/** 檢查用：音樂、音效分開錄，每 0.1 秒多大聲（跟整部片同一把尺），還有混成單聲道會少多少 */
export async function stems() {
  const piece = score(), [music, effects] = await tracks(piece), both = sum(music, effects);
  const mono = both[0].map((v, i) => (v + both[1][i]) / Math.SQRT2);
  return { music: loudness(music), effects: loudness(effects), both: loudness(both), mono: loudness([mono]).all, hits: piece.cues.map(c => c.at) };
}
