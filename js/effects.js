// 音效的譜：每一種聲音都是鋼琴彈出來的，沒有別的音源（怎麼彈在 piano.js，什麼時候彈在 sound.js、board3d.js）。
//
// - MOVES：走一步的聲音，每種棋子有自己的節奏（騎士噠噠噠、主教滑過去、皇后一把和弦……），白方往上、黑方往下。
//   音高照背景音樂現在的和弦挑，所以走子就像在幫音樂加旋律
// - GAME：落地、吃子、將軍、開局、分出勝負。2D 棋盤、關掉過場時也有
// - SPELLS：3D 吃子過場，一招一套（代號跟 look.js 的 MOVES、spell3d.js 一樣）：charge 蓄力、cast 飛出去、hit 打中、vanish 被吃的貓消失
// - STAGE：3D 的其他演出：魔法對轟、升變、結局、少一顆心、表情
//
// 只用鋼琴做出各種聲音的辦法：爆炸是最低音的一團音往下滑；蓄力是倒著播，越來越大聲；咻的一聲是滑奏；
// 玻璃、星星是最高音很短的一點一點；喵是一個音往上滑再掉下來。
//
// 一個音：{ m: MIDI 音高, at: 什麼時候, len: 按多久（秒）, gain: 多大聲（0 到 1）, …piano.js 的 force、back、cut、bend、release }；
// fit 是 true 時 at、len 是那一段的幾成（0 到 1），照那一段的長度伸縮（蓄力、飛過去要剛好接上）。
// 這裡只有資料，tests/effects.test.js 會檢查。
import { rnd } from './math3d.js';
import { midi } from './piano.js';

const n = (note, at, gain, more = {}) => ({ m: typeof note === 'number' ? note : midi(note), at, gain, len: 0.4, ...more });
/** 一串音，每個隔 gap（gap 是 0 就是一起彈）；grow 最後一個比第一個大聲幾倍 */
const run = (list, at, gap, gain, { grow = 1, ...more } = {}) => list.split(' ').map((x, i, all) => n(x, at + i * gap, gain * (1 + ((grow - 1) * i) / Math.max(1, all.length - 1)), more));
/** 用力彈下去的一把音 */
const slam = (list, at, gain, more = {}) => run(list, at, 0, gain, { force: 'ff', ...more });
/** 敲一下：很低、很悶、馬上放開 */
const thump = (at, gain, note = 'C2', more = {}) => n(note, at, gain, { force: 'ff', len: 0.06, release: 0.1, cut: 520, ...more });
/** 滑奏：從 from 到 to，count 個音，越來越大聲 */
const slide = (from, to, count, [soft, loud], { at = 0, time = 1, ...more } = {}) => Array.from({ length: count }, (_, i) => {
  const t = i / (count - 1);
  return n(Math.round(midi(from) + (midi(to) - midi(from)) * t), at + t * time, soft + (loud - soft) * t, { len: 0.12, ...more });
});
/** 兩個音輪流抖，越來越大聲（loud 比 soft 小就是越來越小聲） */
const shake = (a, b, count, [soft, loud], more = {}) => Array.from({ length: count }, (_, i) => n(i % 2 ? b : a, (i / count) * 0.98, soft + ((loud - soft) * i) / count, { fit: true, len: 1.4 / count, ...more }));
/** 倒著播：在那一段結束的時候最大聲 */
const swell = (note, gain, more = {}) => n(note, 0, gain, { fit: true, len: 1, back: true, ...more });
/** 汪：低一點、短一點，先往上頂再掉下去 */
const woof = (note, at, gain, more = {}) => n(note, at, gain, { force: 'ff', len: 0.15, bend: [0, 5, 2, -7], cut: 1900, release: 0.06, ...more });
/** 喵 */
const meow = (note, at, len, gain) => n(note, at, gain, { len, bend: [0, 5, 6, 3, -2], cut: 2600, release: 0.06 });
const fit = { fit: true };

export const SPELLS = {
  // 星星連發：叮叮叮往上爬，三下，被打飛時「啾——」滑上去
  stars: {
    charge: [...run('C5 D5 E5 G5 A5 C6 D6 E6', 0, 0.115, 0.1, { ...fit, len: 0.2, grow: 3.4 }), swell('G5', 0.3)],
    cast: run('G6 C7 E7', 0, 0.07, 0.56, { len: 0.3, bend: [0, -2] }),
    hit: [...run('C6 E6 G6 C7', 0, 0.045, 0.42, { len: 0.5 }), thump(0, 0.5, 'C3', { cut: 1200 }), n('C4', 0.06, 0.5, { len: 0.5, bend: [0, 5, 19] })],
    vanish: [...run('G6 E6 C6', 0, 0.06, 0.42, { len: 0.25 }), thump(0, 0.45, 'G2')],
  },
  // 火球：低音轟隆隆滾出來，打中時最低音炸開往下掉，剩下劈啪的火星
  fire: {
    charge: [...shake('C2', 'Db2', 14, [0.12, 0.5], { force: 'ff', cut: 900 }), swell('C3', 0.4, { force: 'ff' })],
    cast: [...slide('E2', 'E4', 16, [0.2, 0.45], { ...fit, force: 'ff', cut: 2600, len: 0.14 }), swell('E2', 0.35, { force: 'ff' })],
    hit: [...slam('C1 Db1 Gb1 C2 Db2', 0, 0.6, { len: 1, bend: [0, -2, -7] }), ...slam('B3 C4 F4 F#4', 0, 0.36, { len: 0.25 }),
      ...[0.16, 0.27, 0.34, 0.47, 0.58, 0.7].map((at, i) => n(['E6', 'Bb6', 'F6', 'C7', 'A6', 'Eb7'][i], at, 0.26, { len: 0.03, release: 0.05 }))],
    vanish: [...slide('C4', 'C2', 12, [0.35, 0.12], { time: 0.36, len: 0.08, cut: 1800 }), thump(0, 0.4)],
  },
  // 閃電：高音不安地抖，雲裡悶悶的雷，從最高音劈到最低音，再滾雷
  thunder: {
    charge: shake('B5', 'F6', 16, [0.06, 0.34]),
    cast: [...shake('A0', 'Bb0', 12, [0.25, 0.7], { force: 'ff', cut: 420 }), swell('E2', 0.5, { force: 'ff' })],
    hit: [...slam('F#6 G6 C7 C#7 F#7', 0, 0.42, { len: 0.12 }), ...slide('C8', 'C2', 18, [0.5, 0.6], { time: 0.13, len: 0.07 }),
      ...slam('A0 Bb0 E1 F1 B1', 0.12, 0.58, { len: 1.5, release: 0.4 }), thump(0.42, 0.5, 'A0'), thump(0.62, 0.36, 'Bb0'), thump(0.86, 0.24, 'A0')],
    vanish: [...run('F6 D6 B5 G#5 F5 D5 B4', 0, 0.035, 0.3, { len: 0.1 }), n('A0', 0.05, 0.5, { force: 'ff', len: 0.7, cut: 300 })],
  },
  // 地裂：心跳一樣的低音越來越急，石頭一根一根往上冒，最後一大把
  quake: {
    charge: [[0, 'C1'], [0.21, 'C1'], [0.4, 'Eb1'], [0.56, 'Eb1'], [0.69, 'F1'], [0.8, 'F1'], [0.9, 'G1']].map(([at, note], i) => n(note, at, 0.3 + i * 0.07, { ...fit, force: 'ff', len: 0.08, cut: 650 })),
    cast: ['C1 G1 C2', 'D1 A1 D2', 'E1 B1 E2', 'F1 C2 F2', 'G1 D2 G2'].flatMap((list, i) => slam(list, i * 0.2, 0.42 + i * 0.05, { ...fit, len: 0.17 })),
    hit: [...slam('C1 C2 G2 C3 Eb3', 0, 0.72, { len: 1.1, bend: [0, 0, -3] }), n('C4', 0.05, 0.42, { len: 0.34, bend: [0, 12] }), n('C5', 0.42, 0.34, { len: 0.4, bend: [0, -14] })],
    vanish: [...run('C3 G2 C2', 0, 0.06, 0.5, { force: 'ff', len: 0.1 }), thump(0.02, 0.8, 'C1')],
  },
  // 冰凍：玻璃一樣的高音，結冰時一格一格的脆響，最後碎一地
  ice: {
    charge: [...run('C6 D6 E6 F#6 G6 B6 D7 F#7', 0, 0.115, 0.08, { ...fit, len: 0.35, grow: 3.4 }), swell('E5', 0.28)],
    cast: [...run('B7 F#7 D7 B6 C8 G7 D7 A6 B7 F#7 D7 B6 A7 E7 C7 G6', 0, 0.06, 0.16, { ...fit, len: 0.12 }), ...run('E4 B4 F#5', 0, 0, 0.26, { ...fit, len: 1 })],
    hit: [...slam('E2 B2 E3 G#3', 0, 0.34, { len: 0.8 }), ...run('E5 B5 F#6 G#6 D#7 F#7', 0, 0.045, 0.42, { len: 0.9 }), ...[0.1, 0.22, 0.31, 0.45, 0.53, 0.64].flatMap(at => run('C7 C#7', at, 0, 0.3, { len: 0.025, release: 0.05 }))],
    vanish: run('C8 A7 F#7 B7 D7 G7 C7 E7 A6 F#6 B6 D6 G6 C6', 0, 0.032, 0.34, { len: 0.12 }),
  },
  // 傳送門：莊嚴的和弦往上走，對方越轉越高，咻一聲關上
  portal: {
    charge: [...run('C3 G3 C4', 0, 0, 0.3, { ...fit, len: 0.34 }), ...run('Eb3 Bb3 Eb4', 0.34, 0, 0.38, { ...fit, len: 0.34 }), ...run('F3 C4 F4', 0.67, 0, 0.46, { ...fit, len: 0.33 })],
    cast: run('C4 G4 C5 E5 G5 C6', 0, 0.06, 0.4, { len: 0.8 }),
    hit: [...slam('C2 G2 C3', 0, 0.5, { len: 0.9 }), ...run('C4 D4 E4 F#4 G#4 A#4 C5 D5 E5 F#5 G#5 A#5 C6 D6 E6 F#6', 0, 0.058, 0.2, { grow: 2.1, len: 0.14 })],
    vanish: [...slide('C7', 'C4', 14, [0.4, 0.2], { time: 0.16, len: 0.06 }), ...run('C4 E4 G4 C5', 0.2, 0.012, 0.34, { len: 0.9 })],
  },
  // 貓抓：喉嚨裡的低吼，咻一聲揮過去，唰！（一共三下，hit 每下播一次，見 spell3d.js 的 beats），最後喵一聲
  claw: {
    charge: [...shake('E2', 'F2', 16, [0.12, 0.46], { force: 'ff', cut: 700 }), swell('B4', 0.34)],
    cast: [...slide('C5', 'E7', 14, [0.14, 0.42], { ...fit, len: 0.09 }), swell('E4', 0.3)],
    hit: [...slide('A7', 'C5', 11, [0.5, 0.26], { time: 0.1, len: 0.05 }), thump(0.02, 0.55, 'E2', { cut: 900 })],
    vanish: [meow('A5', 0, 0.26, 0.42), thump(0, 0.5, 'C2')],
  },
  // 丟骨頭：木頭一樣的叩叩叩，轉著圈飛過去，叩在頭上，頭上的星星叮叮噹噹
  bone: {
    charge: run('C5 C5 G5 C5 C5 G5 C6', 0, 0.13, 0.16, { ...fit, len: 0.05, grow: 3 }),
    cast: Array.from({ length: 10 }, (_, i) => n(i % 2 ? 'D5' : 'A4', i * 0.098, 0.18 + 0.026 * i, { ...fit, len: 0.07, bend: [0, 3], cut: 2400 })),
    hit: [n('E5', 0, 0.75, { force: 'ff', len: 0.05, release: 0.05, bend: [0, -5] }), n('B5', 0, 0.5, { len: 0.05, release: 0.05 }), thump(0, 0.6, 'E3', { cut: 1100 }),
      ...run('E6 G6 B6 G6 E6 G6 B6 G6', 0.14, 0.085, 0.24, { len: 0.08 })],
    vanish: [n('G4', 0, 0.42, { len: 0.3, bend: [0, -3, -12], cut: 2400 }), thump(0.12, 0.55, 'C2')],
  },
  // 毛線球：滾呀滾的來回音型，捆起來時一圈一圈往上繞，最後啵一聲鬆開
  yarn: {
    charge: run('C4 E4 G4 E4 C4 E4 G4 E4 C5', 0, 0.105, 0.14, { ...fit, len: 0.12, grow: 2.8 }),
    cast: [...run('C3 G3 C4 G3 D3 A3 D4 A3 E3 B3 E4 B3 F3 C4 F4 G4', 0, 0.06, 0.2, { ...fit, len: 0.08, grow: 1.8 }), swell('C3', 0.3)],
    hit: [thump(0, 0.55, 'C2'), ...run('C5 E5 G5 E5 D5 F5 A5 F5 E5 G5 B5 G5 F5 A5 C6 A5 G5 B5 D6 B5', 0.03, 0.033, 0.24, { len: 0.06, grow: 1.7 })],
    vanish: [n('C5', 0, 0.5, { len: 0.2, bend: [0, 12, 7] }), ...run('G5 E5 C5 G4', 0.06, 0.05, 0.3, { len: 0.12 })],
  },
  // 汪汪音波：低吼，汪！汪！，打中時每一波再一聲（hit 播四次），加上被風壓往後推的隆隆聲
  bark: {
    charge: shake('G1', 'Ab1', 18, [0.16, 0.6], { force: 'ff', cut: 480 }),
    cast: [woof('G3', 0, 0.62), n('G2', 0, 0.4, { force: 'ff', len: 0.12, cut: 700 }), woof('A3', 0.24, 0.66), n('A2', 0.24, 0.42, { force: 'ff', len: 0.12, cut: 700 })],
    hit: [woof('C4', 0, 0.72), woof('E4', 0, 0.36), ...slam('D1 A1 D2', 0, 0.42, { len: 0.22, cut: 900 })],
    vanish: [...slide('D4', 'D2', 12, [0.34, 0.12], { time: 0.3, len: 0.07, cut: 1500 }), thump(0, 0.45)],
  },
  // 泡泡：啵啵啵，每顆的音高都不一樣，包起來之後輕飄飄地往上，啵！
  bubble: {
    charge: ['C5', 'G5', 'E5', 'B5', 'D6', 'A5', 'E6'].map((note, i) => n(note, i * 0.135, 0.12 + i * 0.045, { ...fit, len: 0.07, bend: [0, 9] })),
    cast: Array.from({ length: 14 }, (_, i) => n('E5 C6 G5 D6 A5 E6 B5 G6 D6 A6 E6 B6 G6 C7'.split(' ')[i], i * 0.068, 0.17 + 0.012 * i, { ...fit, len: 0.05, bend: [0, 8] })),
    hit: [n('C5', 0, 0.46, { len: 0.22, bend: [0, 12, 10] }), ...run('C4 G4 C5', 0, 0.02, 0.26, { len: 0.8, release: 0.3 }), ...run('E5 G5 B5 D6 F#6 A6 B6', 0.14, 0.095, 0.2, { len: 0.3, bend: [0, 1, 0, 1] })],
    vanish: [n('C6', 0, 0.62, { len: 0.03, release: 0.04, bend: [0, 14] }), thump(0, 0.34, 'G4', { cut: 1800 }), ...run('E7 B6 G7 D7 C7', 0.04, 0.04, 0.24, { len: 0.06 })],
  },
  // 鹹魚巴掌：水花嘩啦，啪！（hit 播三次）
  fish: {
    charge: [...run('D4 F4 A4 D5 A4 D5 F5 A5', 0, 0.118, 0.12, { ...fit, len: 0.14, grow: 3, bend: [0, 1, -1] }), swell('D3', 0.3)],
    cast: [...slide('F4', 'F6', 10, [0.16, 0.3], { ...fit, time: 0.55, len: 0.08 }), ...slide('F6', 'C4', 8, [0.3, 0.44], { ...fit, at: 0.7, time: 0.28, len: 0.05 })],
    hit: [...slam('A4 Bb4 E5 F5', 0, 0.46, { len: 0.035, release: 0.05 }), thump(0, 0.62, 'D3', { cut: 1300 }), ...run('D7 A6 F7', 0.05, 0.035, 0.18, { len: 0.04 })],
    vanish: [n('D5', 0, 0.42, { len: 0.35, bend: [0, 7, 14] }), ...run('A6 F6 D6 A5', 0.05, 0.05, 0.26, { len: 0.08 })],
  },
};

/** 《踩到貓了》（跳蚤圓舞曲，十九世紀的無名作品）：贏的那方慶祝時的歌。一格 0.14 秒，- 的前後是半格的兩個音 */
const CAT_SONG = [
  'Eb5-Db5 Gb3 * * Eb5-Db5 Gb3 * * Eb5-Db5 Gb3 * Eb3 * Db3 + +',
  'Eb5-Db5 Db3 + + Eb5-Db5 Db3 + + Eb5-Db5 Db3 + Eb3 + Gb3 * *',
].join(' ').split(' ').flatMap((x, i) => {
  const at = i * 0.14, hop = { len: 0.09, release: 0.08 };
  if (x === '*') return run('Bb4 Gb5', at, 0, 0.42, hop);
  if (x === '+') return run('B4 F5', at, 0, 0.42, hop);
  if (x.includes('-')) return run(x.replace('-', ' '), at, 0.07, 0.46, { len: 0.06, release: 0.06 });
  return [n(x, at, 0.5, { force: 'ff', ...hop }), n(midi(x) - 12, at, 0.4, { force: 'ff', ...hop })];
});
const clink = [n('E7', 0, 0.62, { len: 0.1 }), n('B7', 0, 0.7, { len: 0.14 }), n('C8', 0.03, 0.42, { len: 0.12 }), n('E6', 0, 0.24, { len: 0.06 })];
/** 煙火：悶悶的一聲，加上第 k 種五聲音階的火花 */
const boom = k => [n('C2', 0, 0.3, { force: 'ff', len: 0.22, cut: 700 }), n('Gb2', 0, 0.2, { force: 'ff', len: 0.16, cut: 700 }),
  ...Array.from({ length: 6 }, (_, i) => n('Gb6 Ab6 Bb6 Db7 Eb7 Gb7'.split(' ')[Math.floor(rnd(k * 9 + i) * 6)], 0.09 + i * 0.05, 0.24 - i * 0.02, { len: 0.12 }))];
/** 搖籃曲（布拉姆斯，1868）的開頭 */
const LULLABY = [['E4', 0, 0.5], ['E4', 0.5, 0.5], ['G4', 1, 1.5], ['E4', 2.5, 0.5], ['E4', 3, 1], ['G4', 4, 2], ['E4', 6, 0.5], ['G4', 6.5, 0.5], ['C5', 7, 1], ['B4', 8, 1.5], ['A4', 9.5, 0.5], ['A4', 10, 1], ['G4', 11, 1.5]]
  .map(([note, at, len]) => n(note, at * 0.33, 0.42, { len: len * 0.33, release: 0.3 }));

export const STAGE = {
  // 對轟：撞上的一大聲、僵持時兩手半音半音往上爬、推過去
  clash: {
    meet: [...slam('C2 F#2 C3', 0, 0.62, { len: 0.6 }), ...run('F6 F#6 B6 C7', 0, 0, 0.36, { len: 0.22 })],
    strain: [...Array.from({ length: 18 }, (_, i) => n((i % 2 ? 54 : 48) + Math.floor(i / 2), i / 18, 0.2 + i * 0.02, { ...fit, force: 'ff', len: 0.09 })),
      ...Array.from({ length: 18 }, (_, i) => n((i % 2 ? 90 : 84) + Math.floor(i / 3), i / 18, 0.1 + i * 0.013, { ...fit, len: 0.08 })), swell('G2', 0.5, { force: 'ff' })],
    push: slide('C4', 'C7', 16, [0.25, 0.5], { ...fit, len: 0.12 }),
  },
  // 升變：一路往上的琶音，變身的瞬間一個大和弦
  morph: {
    rise: [...run('C4 E4 G4 C5 E5 G5 C6 E6 G6', 0, 0.108, 0.14, { ...fit, len: 0.3, grow: 3 }), swell('C4', 0.34)],
    swap: [...run('C3 G3 C4 E4 G4 C5', 0, 0.018, 0.46, { force: 'ff', len: 1.3 }), ...run('C6 E6 G6 C7 E7 G7', 0.1, 0.06, 0.32, { len: 0.5 })],
  },
  // 將死：皇冠彈飛、掉在地上、滾，國王倒下（喵……），然後大家唱《踩到貓了》、放煙火
  mate: {
    pop: [n('G4', 0, 0.5, { len: 0.32, bend: [0, 7, 19] }), ...run('C7 E7', 0, 0, 0.34, { len: 0.3 }), thump(0, 0.6, 'C3', { cut: 1200 })],
    clink,
    roll: Array.from({ length: 12 }, (_, i) => n(i % 2 ? 'B7' : 'C8', 0.07 * i + 0.0045 * i * i, 0.6 - i * 0.036, { len: 0.04, release: 0.05 })),
    thud: [...slam('C1 C#1 G1', 0, 0.62, { len: 0.5 }), meow('E3', 0.14, 0.7, 0.42)],
    party: [...CAT_SONG, ...slam('Gb2 Db3 Gb3 Bb3 Gb4', 32 * 0.14, 0.42, { len: 0.7, release: 0.4 })],
    boom1: boom(1),
    boom2: boom(2),
    boom3: boom(3),
  },
  // 投降：嘆一口氣、皇冠放下、旗子拍打、小小的慶祝
  resign: {
    sigh: [n('E4', 0, 0.4, { len: 0.7, bend: [0, 1, -2, -5], cut: 2200 }), ...run('A2 E3', 0, 0, 0.22, { len: 0.8 })],
    clink,
    flag: [0, 0.16, 0.34, 0.5].flatMap(at => run('F4 G4 A4', at, 0.015, 0.42, { len: 0.03, release: 0.05, cut: 1200 })),
    cheer: [...run('G4 C5 E5 G5', 0, 0.11, 0.4, { len: 0.35 }), ...run('C3 G3 C4 E4 C5', 0.46, 0.012, 0.36, { len: 1, release: 0.4 })],
  },
  // 睡著：布拉姆斯的搖籃曲、呼嚕
  sleep: {
    lullaby: [...LULLABY, ...[['C3', 1], ['G3', 2], ['C3', 4], ['G3', 5], ['F2', 7], ['C3', 8], ['C2', 10], ['G2', 11]].map(([note, at]) => n(note, at * 0.33, 0.26, { len: 0.6, release: 0.3 }))],
    snore: [n('G1', 0, 0.4, { back: true, len: 0.55, cut: 320 }), n('E2', 0.62, 0.28, { len: 0.5, bend: [2, -1], cut: 420 })],
  },
  // 和棋：兩隻跳過去、啾，溫暖的和弦
  draw: {
    hop: run('G4 D5', 0, 0.07, 0.32, { len: 0.14 }),
    kiss: [n('C6', 0, 0.4, { len: 0.09, bend: [0, 9] }), ...run('F3 A3 C4 F4', 0.28, 0.02, 0.32, { len: 0.75, release: 0.3 }), ...run('C3 G3 C4 E4', 1, 0.02, 0.34, { len: 0.9, release: 0.5 }), ...run('G5 C6 E6', 1.1, 0.12, 0.26, { len: 0.6 })],
  },
  // 三滴血：刺耳地跳一下、裂開，底下撲通一聲
  heart: {
    crack: [...run('B5 C6', 0, 0, 0.34, { len: 0.12 }), ...run('C6 B5 Bb5 A5 Ab5', 0.26, 0.045, 0.3, { len: 0.1 }), thump(0.26, 0.7, 'C1', { len: 0.1 }), thump(0.44, 0.5, 'C1', { len: 0.1 })],
  },
  // 表情
  mood: {
    happy: [meow('E5', 0, 0.24, 0.4), meow('G5', 0.3, 0.28, 0.4), ...run('C5 E5 G5 C6 G5 C6', 0.62, 0.1, 0.32, { len: 0.12 })],
    surprised: [...run('C5 Eb5 F#5 A5', 0, 0, 0.36, { len: 0.14 }), n('A5', 0.02, 0.4, { len: 0.28, bend: [0, 9] })],
    thinking: [...run('E5 C5 E5 C5', 0, 0.3, 0.46, { len: 0.07 }), n('B4', 1.22, 0.44, { len: 0.6, bend: [0, 0, 2] })],
    crying: [n('E5', 0, 0.36, { len: 0.6, bend: [0, 1, -3] }), n('D5', 0.65, 0.34, { len: 0.6, bend: [0, 1, -3] }), n('C5', 1.3, 0.32, { len: 0.8, bend: [0, 1, -5], release: 0.3 }), ...run('A2 E3 C4', 0, 0.02, 0.2, { len: 1.8 })],
    angry: [...Array.from({ length: 12 }, (_, i) => n(i % 2 ? 'C2' : 'Db2', i * 0.06, 0.5 - i * 0.025, { force: 'ff', len: 0.08, cut: 1100 })), n('F#3', 0, 0.4, { force: 'ff', len: 0.6, bend: [0, 3, -4] })],
    love: [...[0, 0.18, 0.75, 0.93].map((at, i) => thump(at, i % 2 ? 0.4 : 0.55, 'C2')), ...run('F3 C4 E4 A4 C5 G5', 0.1, 0.075, 0.3, { len: 1.1, release: 0.5 })],
  },
};

export const GAME = {
  land: [thump(0, 0.6, 'C2'), n('C3', 0, 0.3, { len: 0.2 })],
  capture: [...slam('C2 G2 C3', 0, 0.42, { len: 0.16 }), ...run('B4 C5', 0, 0.04, 0.3, { len: 0.12 })],
  check: [...run('E6 F6 E6 F6', 0, 0.075, 0.46, { len: 0.09 }), ...run('A3 B3', 0, 0, 0.22, { len: 0.2 })],
  start: run('C4 G4 C5 E5 G5', 0, 0.09, 0.32, { len: 0.7, release: 0.4 }),
  win: [...run('G4 C5 E5 G5 C6', 0, 0.1, 0.42, { len: 0.3 }), ...run('C3 G3 C4 E4 G4 C5', 0.55, 0.014, 0.4, { len: 1.4, release: 0.6 })],
  lose: [...run('G4 Eb4 C4', 0, 0.2, 0.34, { len: 0.4 }), ...run('C3 G3 C4 Eb4', 0.64, 0.02, 0.3, { len: 1.4, release: 0.6 })],
  draw: [...run('F3 A3 C4 F4', 0, 0.02, 0.32, { len: 0.7, release: 0.3 }), ...run('C3 G3 C4 E4', 0.72, 0.02, 0.32, { len: 1.3, release: 0.6 })],
};

// 走子：[第幾秒, 和弦裡由低到高的第幾個音, 多大聲]。0 從 C5 往上數，負的往下數
const STEPS = {
  p: [[0, 0, 0.5]],
  n: [[0, 0, 0.32], [0.085, 1, 0.3], [0.17, 2, 0.36]],
  b: [[0, 0, 0.26], [0.055, 1, 0.26], [0.11, 2, 0.28], [0.165, 3, 0.32]],
  r: [[0, -6, 0.4], [0, -4, 0.36], [0.02, 0, 0.24]],
  q: [[0, -3, 0.3], [0.03, 0, 0.3], [0.06, 1, 0.3], [0.09, 2, 0.32], [0.12, 4, 0.34]],
  k: [[0, -3, 0.42], [0.16, -2, 0.42]],
};
/** 走子的聲音：'wn' 是白方的騎士。step 是和弦裡的第幾個音，sound.js 照現在的和弦換成音高 */
export const MOVES = Object.fromEntries(['w', 'b'].flatMap(color => Object.entries(STEPS).map(([type, list]) => [color + type, list.map(([at, , gain], i) => (
  { step: list[color === 'w' ? i : list.length - 1 - i][1], at, gain, len: 0.35, release: 0.25 }))])));

/**
 * 走了一步要播哪些聲音：[[哪一套, 哪一個, 棋子落地之後幾毫秒], …]。
 * change 是 cine3d.js 的 readMove 比出來的；check：對方被將軍了；hurt：三滴血的心少一顆（代替將軍的聲音）
 */
export function stepCues({ moves = [], captured = [], promo = null }, { check = false, hurt = false } = {}) {
  return [
    ...(captured.length ? [['game', 'capture', 0]] : []),
    ...moves.map(([, , id], i) => ['move', id, (captured.length ? 70 : 0) + i * 170]),   // 入堡是兩隻，國王先
    ...(promo ? [['morph', 'swap', 0]] : []),
    ...(hurt ? [['heart', 'crack', 240]] : check ? [['game', 'check', 240]] : []),
  ];
}

/** 和弦（音名 0 到 11）裡的第 step 個音：0 是 C5 以上最低的那個，負的往下數 */
export function chordTone(chord, step) {
  const names = [...chord].sort((a, b) => a - b), octave = Math.floor(step / names.length);
  return 72 + names[step - octave * names.length] + 12 * octave;
}
