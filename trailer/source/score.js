// 預告片的配樂和音效：全部是鋼琴（怎麼彈在 sound.js）。時間都是整部片的第幾秒，一分鐘 120 拍，一小節 2 秒，每一場的開頭都在小節線上。
//
// 結構跟著畫面走：第一支片的主題（A 小調，貓）→ 狗闖進來，換 C 大調、左手蹦恰蹦恰 → 角色卡一張換一個和弦 → 換裝 →
// 兩隊進行曲 → A 小調一路衝的對決 → 半音往上爬的對轟 → 很空的三滴血 → 主題換成大調（連線）→ 黑暗中的眼睛 →
// 片名，「2」落地時升到 D 大調。音效直接用遊戲的（js/effects.js），所以片子裡聽到的就是玩的時候的聲音。
import { GAME, MOVES, SPELLS, STAGE } from '../../js/effects.js';
import { rnd } from '../../js/math3d.js';
import { midi } from '../../js/piano.js';
import { FILM_SECONDS, startOf } from './scenes/index.js';
import { CLASH, CROWN_POP, DUEL_HITS, HEART_HITS, KING_DOWN } from './scenes/battle.js';
import { CLICKS, FLIP } from './scenes/custom.js';
import { FACES, MOVES_AT } from './scenes/online.js';

const BEAT = 0.5, BAR = 2;
const at = (scene, t = 0) => startOf(scene) + t;

/**
 * 整份譜：music 是 [{ at, m, len, v, … }]（v 是多用力，0 到 1），cues 是 [{ at, voices, ms, gain, chord }]（effects.js 的格式），
 * ducks 是 [第幾秒, 壓到幾成, 多久]（大的音效出來時音樂讓開）
 */
export function score() {
  const music = [], cues = [], ducks = [];
  const note = (t, name, len, v, more = {}) => music.push({ at: t, m: typeof name === 'number' ? name : midi(name), len, v, ...more });
  /**
   * 一行譜，從第 t 秒開始：'E5/1.5 D5/.5 C5+E5/1 -/1'（音/幾拍，+ 是一起彈，- 是休息，! 是重音）。
   * v 多用力、grow 最後比第一個用力幾倍、hold 按住寫的長度的幾成（1 以上就是踩踏板）、up 移調幾個半音、loose 人彈的誤差（秒）
   */
  const play = (t, line, { v = 0.5, grow = 1, hold = 0.9, up = 0, loose = 0.007, ...more } = {}) => {
    const list = line.trim().split(/\s+/);
    let beat = 0;
    list.forEach((token, i) => {
      const [names, length] = token.split('/'), long = Number(length), k = music.length;
      if (!names.startsWith('-')) {
        const hard = names.includes('!') ? 1.22 : 1, force = Math.min(1, v * hard * (1 + (grow - 1) * i / Math.max(1, list.length - 1)));
        names.replace('!', '').split('+').forEach((name, j, all) => note(t + beat * BEAT + (loose ? loose * (rnd(k + j * 3) - 0.3) : 0) + j * 0.003, midi(name) + up, long * BEAT * hold, force * (0.94 + 0.12 * rnd(k * 5 + j)) * (all.length > 1 && j < all.length - 1 ? 0.88 : 1), more));
      }
      beat += long;
    });
  };
  const cue = (t, voices, ms = 0, gain = 1, more = {}) => cues.push({ at: t, voices, ms, gain, ...more });
  const duck = (t, to = 0.45, seconds = 0.3) => ducks.push([t, to, seconds]);
  const n = (name, wait, gain, more = {}) => ({ m: typeof name === 'number' ? name : midi(name), at: wait, gain, len: 0.3, ...more });
  const thump = (wait, gain, name = 'C2', more = {}) => n(name, wait, gain, { force: 'ff', len: 0.07, release: 0.12, cut: 520, ...more });
  const woof = (name, wait, gain, more = {}) => n(name, wait, gain, { force: 'ff', len: 0.16, bend: [0, 5, 2, -7], cut: 1900, release: 0.06, ...more });
  const meow = (name, wait, len, gain) => n(name, wait, gain, { len, bend: [0, 5, 6, 3, -2], cut: 2600, release: 0.06 });
  const pop = (name, wait, gain, up = 9) => n(name, wait, gain, { len: 0.06, release: 0.05, bend: [0, up] });
  const tick = (name, wait, gain) => n(name, wait, gain, { len: 0.03, release: 0.05 });
  /** 白鍵的滑奏：從 a 到 b，花 seconds 秒 */
  const WHITE = [0, 2, 4, 5, 7, 9, 11], D_MAJOR = [2, 4, 6, 7, 9, 11, 1];
  const gliss = (a, b, seconds, [soft, loud], { keys = WHITE, ...more } = {}) => {
    const lo = Math.min(midi(a), midi(b)), hi = Math.max(midi(a), midi(b)), run = [];
    for (let m = lo; m <= hi; m++) if (keys.includes(m % 12)) run.push(m);
    if (midi(a) > midi(b)) run.reverse();
    return run.map((m, i) => n(m, (i / Math.max(1, run.length - 1)) * seconds, soft + (loud - soft) * i / Math.max(1, run.length - 1), { len: 0.1, release: 0.14, ...more }));
  };
  /** 倒著播，到第 t 秒最大聲：接到下一場 */
  const swell = (t, seconds, names, gain = 0.3) => cue(t - seconds, names.split(' ').map(x => n(x, 0, gain, { fit: true, len: 1, back: true })), seconds * 1000);

  /* ─── 開頭：0 到 12 秒 ─── */
  {
    const t = at('fetch');
    note(t + 0.75, 'A6', 2.6, 0.4);                                                             // 眼睛張開
    ['A2', 'E3', 'C4', 'E4', 'B4'].forEach((x, i) => note(t + 1 + i * 0.085, x, 1.1, 0.3));      // 燈亮
    // 第一支的主題，才兩小節就被打斷
    play(t + 2, 'E6/1.5 D6/.5 C6/1 A5/1', { v: 0.46, hold: 1.05 });
    play(t + 2, 'A2/.5 E3/.5 C4/.5 E4/.5 C4/.5 E3/.5 A3/.5 E3/.5', { v: 0.27, hold: 3 });
    play(t + 4, 'C6/1.5 D6/.5 C6/.8', { v: 0.45, hold: 1 });
    play(t + 4, 'F2/.5 C3/.5 A3/.5 C4/.5 A3/.5 C3/.3', { v: 0.27, hold: 1.6 });
    cue(t + 4.85, [pop('E6', 0, 0.26, 5), pop('B6', 0.07, 0.22, 3)]);                             // 「！」
    cue(t + 5.5, gliss('G3', 'C6', 0.46, [0.1, 0.36]));                                         // 狗跳上來
    cue(t + 6, [...GAME.land, thump(0, 0.4, 'G2')], 0, 0.9);
    play(t + 6, 'C2+C3+G3+E4+G4+C5!/.5', { v: 0.62, hold: 0.7 });
    cue(t + 6.46, gliss('G4', 'G6', 0.5, [0.3, 0.16]));                                          // 「棋」轉著圈飛回去
    cue(t + 7, [thump(0, 0.95, 'C1'), thump(0, 0.8, 'G1'), n('C2', 0, 0.6, { force: 'ff', len: 0.5 }), n('C3', 0, 0.5, { force: 'ff', len: 0.4 }), n('E4', 0, 0.3, { len: 0.12 }), n('G4', 0, 0.3, { len: 0.12 })]);
    cue(t + 7.5, [woof('G3', 0, 0.8), woof('C4', 0, 0.55), thump(0, 0.4, 'G2')]);                  // 汪！
    // 狗的主題：左手蹦恰蹦恰
    play(t + 8, 'G5/.5 E5/.5 G5/.5 A5/.5 G5/1 E5/.5 C5/.5', { v: 0.55, hold: 0.72 });
    play(t + 8, 'C3/1 E4+G4/1 G2/1 E4+G4/1', { v: 0.42, hold: 0.45 });
    play(t + 8, '-/.5 C4/.5 -/.5 C4/.5 -/.5 C4/.5 -/.5 C4/.5', { v: 0.26, hold: 0.4 });
    cue(t + 8.12, ['C7', 'E7', 'G6', 'D7', 'A6'].map((x, i) => tick(x, i * 0.05, 0.2)));            // 五隻貓頭上的「！」
    // 朋友一隻一隻跳上來：F、F#°、G、C/G、G7，全部一起跳
    play(t + 10, 'F5+A5+C6/1 F#5+A5+C6/1 G5+B5+D6/.5 G5+C6+E6/.5 G5+B5+F6!/.5 -/.5', { v: 0.56, grow: 1.2, hold: 0.62 });
    play(t + 10, 'F2+F3/.5 A3+C4/.5 F#2+F#3/.5 A3+D4/.5 G2+G3/.5 G2/.5 G2+G3/.5 -/.5', { v: 0.48, grow: 1.2, hold: 0.6 });
    [10, 10.5, 11, 11.25, 11.5].forEach((s, i) => cue(t + s, [thump(0, 0.42, ['F2', 'C2', 'G2', 'E2', 'C2'][i]), tick(['C6', 'A5', 'D6', 'E6', 'F6'][i], 0, 0.16)]));
    cue(t + 11.72, gliss('G4', 'B5', 0.26, [0.18, 0.42]));
  }

  /* ─── 貓一排，換成狗：12 到 14 秒 ─── */
  {
    const t = at('swap');
    play(t, 'E5+C6!/.5 -/.5 C5+G5/.5 -/.5', { v: 0.48, hold: 0.6 });
    play(t, 'C3/.5 G3+C4/.5 G2/.5 G3+C4/.5', { v: 0.38, hold: 0.5 });
    const wave = 'G4 B4 D5 F5 A5 B5 D6 F6 A6 B6 D7'.split(' ');
    cue(t + 1, wave.map((x, i) => n(x, i * 0.058, 0.2 + i * 0.018, { len: 0.5, release: 0.2 })));
    cue(t + 1, wave.map((x, i) => pop(['C5', 'E5', 'G5'][i % 3], i * 0.058, 0.16, 7)));
    play(t + 1, 'G2+G3/1 G2/.5 G2+B3+F4/.5', { v: 0.42, grow: 1.3, hold: 0.7 });
    cue(t + 1.74, [woof('A3', 0, 0.42), woof('C4', 0.12, 0.42)]);
  }

  /* ─── 六張角色卡：14 到 20 秒，一張兩拍一個和弦：C F D7 G7 E7 Am ─── */
  {
    const t = at('cards'), v = 0.6;
    const left = [['C2+C3', 'E3+G3+C4', 'G2', 'E3+G3+C4'], ['F2', 'F3+A3+C4', 'C3', 'F3+A3+C4'], ['D2+D3', 'F#3+A3+C4', 'A2', 'F#3+A3+C4'], ['G1+G2', 'F3+G3+B3', 'D3', 'F3+G3+B3'], ['E2+E3', 'E3+G#3+D4', 'B2', 'E3+G#3+D4'], ['A1+A2', 'E3+A3+C4', 'E3', 'E3+A3+C4']];
    left.forEach((c, i) => play(t + i, c.map((x, j) => `${x}/.5`).join(' '), { v: v * 0.8, hold: 0.5 }));
    play(t, 'G5+C6!/.5 E5/.5 G5/.5 A5/.5', { v, hold: 0.7 });                                     // 士兵
    play(t + 1, 'A5/.25 B5/.25 C6/.25 D6/.25 A5+C6+F6!/1', { v, hold: 0.8 });                      // 騎士：追、接到
    play(t + 2, 'F#5/.5 A5/.5 F#5+A5+D6!/1', { v, hold: 0.8 });                                    // 主教：噴水
    play(t + 3, 'D5+F5+G5!/.5 G5/.5 F5/.5 D5/.5', { v: v * 1.05, hold: 0.6 });                      // 城堡
    play(t + 4, 'E5/.25 G#5/.25 B5/.25 D6/.25 G#5+B5+E6!/1', { v: v * 0.95, hold: 0.9 });          // 皇后：轉一圈、眨眼
    play(t + 5, 'E5+A5+C6!/.5 A5/.5 C6+E6/.5 A5+E6+A6/.5', { v, grow: 1.12, hold: 0.55 });          // 國王：到處跳
    cue(t, [0, 0.5].map(s => thump(s, 0.36, 'C2')));
    cue(t + 1, [n('C5', 0, 0.2, { len: 0.4, bend: [0, 12] }), thump(0.5, 0.42, 'F2'), n('F4', 0.5, 0.42, { force: 'ff', len: 0.05, bend: [0, 4], cut: 1800 }), thump(0.78, 0.46, 'C2')]);
    cue(t + 2.5, [thump(0, 0.45, 'D2'), ...gliss('D5', 'A7', 0.36, [0.3, 0.1], { len: 0.06 }), ...[0.1, 0.17, 0.26, 0.33, 0.41].map((s, i) => tick(['A6', 'D7', 'F6', 'A7', 'D6'][i], s, 0.13))]);
    cue(t + 3.28, [n('G3', 0, 0.42, { len: 0.12, bend: [0, 10], cut: 2200 }), thump(0, 0.5, 'G1'), ...Array.from({ length: 9 }, (_, i) => tick(['C6', 'G5', 'E6', 'B5', 'D6', 'A5', 'F6', 'G6', 'C6'][i], 0.05 + i * 0.045, 0.16))]);
    cue(t + 4.58, [tick('E7', 0, 0.36), tick('B7', 0.02, 0.4), n('E6', 0, 0.14, { len: 0.3 })]);                    // 眨眼「叮」
    cue(t + 5, [0, 0.25, 0.5, 0.75].map((s, i) => thump(s, 0.34, ['A2', 'E2', 'A2', 'C3'][i])));
    [0, 1, 2, 3, 4, 5].forEach(i => cue(t + i, [tick('C7', 0, 0.12), thump(0, 0.24, 'G2')]));                         // 換卡
  }
  swell(at('cards'), 0.5, 'G4 B4', 0.2);

  /* ─── 換顏色、換裝飾：20 到 24 秒，一格一格換 ─── */
  {
    const t = at('custom'), up = 'A5 C6 B5 D6 B5 E6 C6 E6'.split(' '), down = 'F6 E6 D6 B5 C6 G5 F5 D5'.split(' ');
    up.forEach((x, i) => play(t + i * FLIP, `${x}/.5`, { v: 0.54, hold: 0.62 }));
    down.forEach((x, i) => play(t + BAR + i * FLIP, `${x}/.5`, { v: 0.56, hold: 0.62 }));
    down.forEach((x, i) => play(t + BAR + i * FLIP, `${x}/.5`, { v: 0.36, hold: 0.5, up: -12 }));
    play(t, 'F2/.5 A3+C4+F4/.5 G2/.5 B3+D4+G4/.5 E2/.5 G3+B3+E4/.5 A2/.5 A3+C4+E4/.5', { v: 0.44, hold: 0.5 });
    play(t + BAR, 'F2/.5 A3+C4+F4/.5 G2/.5 G3+B3+D4/.5 E2/.5 G3+C4+E4/.5 G2/.5 F3+G3+B3/.5', { v: 0.46, hold: 0.5 });
    for (let k = 0; k < 8; k++) cue(t + k * FLIP, [pop(['C5', 'E5', 'D5', 'G5'][k % 4], 0, 0.3, 9)]);                   // 換一種毛色
    for (let k = 0; k < 8; k++) cue(t + BAR + k * FLIP, [pop(['G4', 'C5'][k % 2], 0, 0.3, 5), tick(['E7', 'G7', 'D7', 'A6'][k % 4], 0.02, 0.24)]);   // 換一件
  }

  /* ─── 大廳的卡片：24 到 28 秒 ─── */
  {
    const t = at('panel');
    play(t, 'E5+C6!/1 G5/.5 E5/.5 C5/1 A4/.5 C5/.5', { v: 0.46, hold: 0.7 });
    play(t + BAR, 'F5/1 A5/.5 F5/.5 D5+B5/1', { v: 0.46, hold: 0.7 });
    play(t, 'C3/.5 E3+G3+C4/.5 G2/.5 E3+G3+C4/.5 A2/.5 E3+A3+C4/.5 E2/.5 E3+A3+C4/.5', { v: 0.36, hold: 0.4 });
    play(t + BAR, 'D3/.5 F3+A3+C4/.5 A2/.5 F3+A3+C4/.5 G2/.5 F3+G3+B3/.5 -/1', { v: 0.36, hold: 0.4 });
    CLICKS.slice(0, 6).forEach((c, i) => cue(t + c.at, [tick('B6', 0, 0.4), tick('E7', 0.004, 0.28), pop(['C5', 'E5', 'G5', 'A5', 'C6', 'D6'][i], 0.045, 0.34, 7)]));
    cue(t + CLICKS[6].at, [tick('B6', 0, 0.3), tick('E7', 0.004, 0.2)]);
    cue(t + CLICKS[6].at + 0.06, SPELLS.bone.cast, 440, 1.1);
    cue(t + 4, [n('E5', 0, 0.6, { force: 'ff', len: 0.05, release: 0.05, bend: [0, -5] }), thump(0, 0.7, 'E2', { cut: 1100 })], 0, 0.9);
  }

  /* ─── 兩隊：28 到 32 秒，A 小調的進行曲 ─── */
  {
    const t = at('armies');
    play(t, 'E5+E6!/1.5 D5+D6/.5 C5+C6/1 A4+A5/1', { v: 0.6, hold: 0.62 });
    play(t, 'A1+A2/.5 A3+C4+E4/.5 E2/.5 A3+C4+E4/.5 A1+A2/.5 A3+C4+E4/.5 E2/.5 A3+C4+E4/.5', { v: 0.5, hold: 0.5 });
    play(t + BAR, 'F4+A4+C5+C6!/1.5 D5+D6/.5', { v: 0.62, hold: 0.62 });
    play(t + BAR, 'F1+F2/.5 A3+C4+F4/.5 C2/.5 A3+C4+F4/.5', { v: 0.52, hold: 0.5 });
    play(t + 3, 'E1+E2+G#4+B4+E5!/1 E1+E2+G#4+B4+D5+E5+G#5!/.5', { v: 0.72, hold: 0.6 });
    play(t + 3.75, 'E4/.125 G#4/.125 B4/.125 D5/.125', { v: 0.6, grow: 1.3, hold: 1 });
    cue(t + 0.5, [thump(0, 0.4, 'A1')]);
    cue(t + 1, [thump(0, 0.4, 'A1')]);
    cue(t + 1.82, gliss('A3', 'F5', 0.46, [0.08, 0.2], { len: 0.07 }));                          // 鏡頭甩過去
    cue(t + 2.5, [thump(0, 0.4, 'F1')]);
    cue(t + 3, [thump(0, 0.9, 'E1'), thump(0.03, 0.5, 'B1')]);                                   // 往前一格
    cue(t + 3.5, [thump(0, 0.95, 'E1'), thump(0.03, 0.55, 'B1')]);
  }
  swell(at('duels'), 0.6, 'E3 B3', 0.24);

  /* ─── 魔法對決：32 到 44 秒 ─── */
  {
    const t = at('duels'), v = 0.62, soft = 0.8;
    const drive = (s, root, fifth, beats = 4) => { for (let i = 0; i < beats * 2; i++) play(t + s + i * 0.25, `${[`${root}1`, `${root}2`, fifth, `${root}2`][i % 4]}/.5`, { v: v * (i % 4 ? 0.86 : 1.1), hold: 0.62 }); };
    const stabs = (s, chord, times, k = 0.86) => times.forEach(b => play(t + s + b * BEAT, `${chord}/.5`, { v: v * k, hold: 0.55 }));
    drive(0, 'A', 'E2'); stabs(0, 'A3+C4+E4', [0, 1.5]); stabs(0, 'A3+C4+F4', [3]);
    drive(2, 'F', 'C2', 2); drive(3, 'G', 'D2', 2); stabs(2, 'A3+C4+F4', [0]); stabs(3, 'B3+D4+G4', [0, 1.5]);
    drive(4, 'D', 'A1', 2); drive(5, 'E', 'B1', 2); stabs(4, 'A3+D4+F4', [0, 1.5]); stabs(5, 'G#3+B3+E4', [0]);
    drive(6, 'A', 'E2', 2); drive(7, 'F', 'C2', 2); stabs(6, 'A3+C4+E4', [0, 1.5]); stabs(7, 'A3+C4+F4', [0, 1.5]);
    drive(8, 'D', 'A1', 2); drive(9, 'E', 'B1', 2); stabs(8, 'A3+D4+F4', [0]); stabs(9, 'G#3+D4+E4', [0, 1]);
    // 高音斷斷續續的主題
    play(t + 2, '-/2 G5+B5!/.5 A5/.5 B5/.5 D6/.5', { v: 0.52, hold: 0.6 });
    play(t + 4, 'D6!/.5 -/1.5 E6!/.5 D6/.5 B5/.5 G#5/.5', { v: 0.52, hold: 0.6 });
    play(t + 6, 'E6!/1.5 D6/.5 C6/1 A5/1', { v: 0.54, hold: 0.7 });
    play(t + 8, 'F6!/.5 E6/.5 D6/.5 A5/.5 G#5/.5 B5/.5 D6/.5 E6/.5', { v: 0.54, grow: 1.12, hold: 0.6 });
    // 鹹魚三下：F、Dm6、E7，最後一下拖長
    play(t + 10, 'F1+F2+A3+C4+F4!/1 F1+F2+A4+C5+F5!/1 D1+D2+B4+D5+F5!/1 E1+E2+G#4+B4+D5+E5!/1.4', { v: 0.66, hold: 0.55 });
    play(t + 10, 'F4/.25 A4/.25 C5/.25 E5/.25', { v: 0.36, hold: 0.8 });

    const cast = (t, voices, ms = 0, gain = 1) => cue(t, voices, ms, gain * soft), S = SPELLS, of = move => DUEL_HITS.find(d => d.move === move);
    const hit = (move, gain = 1, down = 0.62) => { const d = of(move); cast(t + d.hit, S[move].hit, 0, gain); duck(t + d.hit, down, 0.28); return d; };
    cast(t, S.fire.charge, 560, 0.75); cast(t + 0.52, S.fire.cast, 480, 0.8); hit('fire', 1.05, 0.5); cast(t + of('fire').gone, S.fire.vanish, 0, 0.7);
    cast(t + 2, S.thunder.cast, 500, 0.8); hit('thunder', 0.95, 0.5);
    cast(t + 3, S.ice.cast, 250, 0.8); hit('ice', 0.8); cast(t + of('ice').gone, S.ice.vanish, 0, 0.95);
    cast(t + 4, S.claw.cast, 240, 0.8); [4.25, 4.5, 4.75].forEach((s, i) => { cast(t + s, S.claw.hit, 0, 0.8 + i * 0.12); duck(t + s, 0.6, 0.14); }); cast(t + 4.86, [meow('A5', 0, 0.2, 0.3)]);
    cast(t + 5, S.bone.cast, 500, 0.95); hit('bone', 1.05);
    cast(t + 6, S.portal.cast, 0, 0.7); hit('portal', 0.8, 0.6); cast(t + of('portal').gone, S.portal.vanish, 0, 0.8);
    cast(t + 7, S.yarn.cast, 250, 0.7); hit('yarn', 1, 0.6); cast(t + of('yarn').gone - 0.02, S.yarn.vanish, 0, 0.8);
    cast(t + 8, [woof('G3', 0, 0.7), thump(0, 0.4, 'G2'), woof('A3', 0.2, 0.72), thump(0.2, 0.4, 'A2'), woof('C4', 0.38, 0.5)]); duck(t + 8, 0.6, 0.4);
    cast(t + 8.5, S.bubble.cast, 160, 0.6); hit('bubble', 0.85, 0.7); cast(t + of('bubble').gone, S.bubble.vanish, 0, 1);
    hit('quake', 0.85, 0.6); cast(t + 9.42, [n('C4', 0, 0.3, { len: 0.3, bend: [0, 12] })]);
    cast(t + 9.48, S.stars.cast, 0, 0.8); hit('stars', 0.85, 0.6);
    cast(t + 10.1, S.fish.cast, 400, 0.85); of('fish').slaps.forEach((s, i) => { cast(t + s, S.fish.hit, 0, [0.95, 1.05, 1.25][i]); cast(t + s, [thump(0, [0.4, 0.5, 0.9][i], ['F1', 'D1', 'E1'][i])]); });
    cast(t + 11.6, S.fish.vanish, 0, 0.6);
  }

  /* ─── 對轟：44 到 50 秒 ─── */
  {
    const t = at('clash'), MEET = CLASH.meet, BLAST = CLASH.blast;
    play(t, 'A1+A2!/2', { v: 0.5, hold: 1.6 });
    for (let i = 0; i < 8; i++) play(t + i * 0.25, `${i % 2 ? 'E3' : 'A2'}/.5`, { v: 0.24 + 0.03 * i, hold: 0.5 });
    play(t + 0.25, 'E5/.5 F5/.5 -/.5 E5/.5', { v: 0.36, hold: 0.8 });                              // 互看一眼
    cue(t + 0.95, SPELLS.ice.charge, 1000, 0.7);                                                   // 兩邊一起蓄力
    cue(t + 0.95, SPELLS.fire.charge, 1050, 0.6);
    cue(t + MEET, STAGE.clash.meet, 0, 1.1);
    duck(t + MEET, 0.4, 0.3);
    cue(t + MEET, STAGE.clash.strain, (BLAST - MEET) * 1000, 0.72);
    // 半音半音往上爬，越來越大聲
    for (let i = 0; i < 12; i++) {
      const v = 0.36 + 0.042 * i;
      play(t + MEET + i * 0.25, `${['E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B', 'C', 'C#', 'D', 'Eb'][i]}${i < 8 ? 2 : 3}/.5`, { v, hold: 0.9 });
      play(t + MEET + i * 0.25, `${['E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B', 'C', 'C#', 'D', 'Eb'][i]}${i < 8 ? 1 : 2}/.5`, { v: v * 0.95, hold: 0.9 });
      for (const j of [0, 1]) ['G#4', 'B4', 'D5', 'F5'].forEach((x, k) => { if ((k + j) % 2 === 0) note(t + MEET + i * 0.25 + j * 0.125, midi(x) + Math.floor(i / 2), 0.11, v * 0.72); });
    }
    cue(t + BLAST, [...['A0', 'Bb0', 'E1', 'A1', 'Bb1', 'E2'].map(x => n(x, 0, 0.62, { force: 'ff', len: 1.1, release: 0.7, bend: [0, -1, -4] })), ...['C4', 'F#4', 'B4', 'F5', 'Bb5'].map(x => n(x, 0, 0.36, { force: 'ff', len: 0.3, release: 0.3 })),
      ...gliss('C8', 'C3', 0.42, [0.4, 0.2], { len: 0.06 }), thump(0, 1, 'A0'), thump(0.16, 0.6, 'C1'), thump(0.3, 0.4, 'A0')], 0, 1.15);
    cue(t + BLAST + 0.62, [tick('E6', 0, 0.3), tick('F6', 0.004, 0.24), tick('E6', 0.14, 0.26), tick('F6', 0.144, 0.2)]);                    // 眨眨眼
  }

  /* ─── 三滴血：50 到 56 秒 ─── */
  {
    const t = at('hearts');
    for (let i = 0; i < 4; i++) cue(t + i, [thump(0, 0.62 + 0.06 * i, 'C2', { cut: 360 }), thump(0.2, 0.46 + 0.06 * i, 'A1', { cut: 360 })]);                          // 心跳
    play(t, 'A2+E3+C4/2 -/1', { v: 0.32, hold: 1.3 });
    play(t, 'E5/.5 A5/.5 E5/.5 B5/.5 E5/.5 C6/.5', { v: 0.34, hold: 1.4 });
    play(t + 1.5, 'E5/.5 B5/.5', { v: 0.3, hold: 1.4 });
    play(t + 2, 'F2+C3+A3/2', { v: 0.36, hold: 1 }); play(t + 2, 'F5/.5 C6/.5 F5/.5 A5/.5', { v: 0.36, hold: 1.4 });
    play(t + 3, 'D2+A2+F3/1 E2+B2+G#3/1', { v: 0.42, grow: 1.2, hold: 1 }); play(t + 3, 'D5/.5 A5/.5 E5/.5 G#5/.5', { v: 0.4, grow: 1.2, hold: 1.2 });
    HEART_HITS.forEach((s, i) => { cue(t + s, GAME.land, 0, 0.8); cue(t + s, STAGE.heart.crack, 0, 0.92 + 0.08 * i); cue(t + s, [n(['E6', 'F6', 'G#6'][i], 0, 0.34, { len: 0.1 }), n(['D#6', 'E6', 'G6'][i], 0, 0.26, { len: 0.1 })]); duck(t + s, 0.5, 0.3); });
    cue(t + CROWN_POP, STAGE.mate.pop, 0, 1);
    cue(t + CROWN_POP + 0.42, gliss('A5', 'A3', 0.5, [0.26, 0.12], { len: 0.09 }), 0, 0.8);                    // 慢慢倒下去
    cue(t + KING_DOWN, [...['C1', 'C#1', 'G1'].map(x => n(x, 0, 0.62, { force: 'ff', len: 0.4 })), thump(0, 0.8, 'C1'), n('E4', 0.05, 0.3, { len: 0.3, bend: [0, 1, -4], cut: 1800 })]);
    cue(t + KING_DOWN + 0.02, STAGE.mate.clink, 0, 0.6);
    // 也算贏
    play(t + 5.25, 'G4/.167 C5/.167 E5/.166 G4+C5+E5+G5!/1', { v: 0.5, grow: 1.2, hold: 0.95 });
    play(t + 5.5, 'C2+C3+G3+E4!/1', { v: 0.52, hold: 0.95 });
  }

  /* ─── 連線：56 到 64 秒，主題換成大調 ─── */
  const CHORD = { C: [0, 4, 7], F: [5, 9, 0], Dm: [2, 5, 9], G: [7, 11, 2] };
  {
    const t = at('online');
    play(t, 'E6!/1.5 D6/.5 C6/1 G5/1', { v: 0.52, hold: 1.02 });
    play(t + 2, 'A5!/1.5 B5/.5 C6/1 E6/1', { v: 0.52, hold: 1.02 });
    play(t + 4, 'D6!/1.5 C6/.5 B5/.5 C6/.5 D6/1', { v: 0.54, hold: 1.02 });
    play(t, 'C3/.5 G3/.5 E4/.5 G3/.5 C4/.5 G3/.5 E4/.5 G3/.5', { v: 0.33, hold: 2.4 });
    play(t + 2, 'F2/.5 C3/.5 A3/.5 C4/.5 E4/.5 C4/.5 A3/.5 C3/.5', { v: 0.33, hold: 2.4 });
    play(t + 4, 'D3/.5 A3/.5 C4/.5 F4/.5 G2/.5 D3/.5 F3/.5 B3/.5', { v: 0.35, hold: 2 });
    play(t, 'C2/4', { v: 0.36, hold: 1 }); play(t + 2, 'F1/4', { v: 0.34, hold: 1 });
    ['wp', 'bp', 'wn', 'bn', 'wb', 'bn', 'wp'].forEach((id, i) => {
      const s = MOVES_AT[i];
      cue(t + s, [...MOVES[id].map(x => ({ ...x, gain: x.gain * 0.62 })), thump(0, 0.3, 'C2')], 0, 1, { chord: s < 2 ? CHORD.C : s < 4 ? CHORD.F : s < 5 ? CHORD.Dm : CHORD.G });
      cue(t + s + 0.02, gliss(...(i % 2 ? ['G6', 'G5'] : ['G5', 'G6']), 0.18, [0.1, 0.13], { len: 0.04, release: 0.05 }));                                // 沿著毛線傳過去
    });
    // 吵架：貓在高音、狗在低音，一人一句
    play(t + 6, 'G5+C6+E6!/.5 -/1.5 A5+C6+F6!/.5 -/1.5', { v: 0.5, hold: 0.5 });
    play(t + 6, 'C2+C3/.5 -/.5 F#2+D#3+A3!/.5 -/.5 F2+F3/.5 -/.5 G1+G2+B3+F4!/.7 -/.3', { v: 0.55, hold: 0.6 });
    const say = {
      cat: { angry: [n('F#4', 0, 0.42, { force: 'ff', len: 0.32, bend: [0, 4, 5, -3], cut: 2400 }), n('G4', 0, 0.3, { force: 'ff', len: 0.32, bend: [0, 4, 5, -3], cut: 2400 })], happy: [meow('E5', 0, 0.18, 0.42), meow('G5', 0.21, 0.2, 0.42)] },
      dog: { surprised: [n('C4', 0, 0.44, { len: 0.26, bend: [0, 7, 14], cut: 2600 }), ...['C5', 'Eb5', 'F#5', 'A5'].map(x => n(x, 0, 0.2, { len: 0.1 }))], angry: [woof('F3', 0, 0.72), woof('G3', 0.2, 0.74), thump(0, 0.5, 'G1')] },
    };
    for (const [s, who, mood] of FACES) cue(t + s, say[who][mood], 0, 1);
    [0, 0.5, 1, 1.5].forEach((s, i) => cue(t + 6 + s, [pop(['E5', 'C4', 'G5', 'D4'][i], 0, 0.3, 7), thump(0, 0.36, 'C2')]));
  }

  /* ─── 黑暗中的眼睛：64 到 66 秒，G7(b9) ─── */
  {
    const t = at('sides');
    play(t, 'G1+G2/4', { v: 0.46, hold: 0.9 });
    ['Ab5', 'B5', 'D6', 'F6', 'Ab6'].forEach((x, i) => note(t + 0.02 + i * 0.09, x, 1.4, 0.34));         // 貓的眼睛
    ['B3', 'D4', 'F4', 'Ab4', 'B4'].forEach((x, i) => note(t + 0.77 + i * 0.09, x, 0.8, 0.4));          // 狗的眼睛
    cue(t + 1.62, [tick('F7', 0, 0.18), tick('B6', 0.03, 0.16)]);
    cue(t + 1.2, gliss('G1', 'G3', 0.78, [0.06, 0.34], { keys: [7, 9, 11, 2, 5], len: 0.2 }));
  }
  swell(at('title'), 0.8, 'G3 D4', 0.24);

  /* ─── 片名：66 到 79 秒 ─── */
  {
    const t = at('title');
    // P2P 西洋棋：一個字一下；寵物跳上來回一句
    play(t, 'E4+G4+C5+E5!/.5 E4+G4+C5+E5/.5 G4+C5+E5+G5!/.75 -/.25 A4+C5+F5+A5!/.5 A4+C5+F5+A5/.5 B4+D5+G5+B5!/.75 -/.25', { v: 0.7, hold: 0.8 });
    play(t, 'C2+C3!/.5 C3/.5 G1+G2/.75 -/.25 F1+F2!/.5 F2/.5 G1+G2!/.75 -/.25', { v: 0.66, hold: 0.8 });
    play(t + 2, 'C6+E6/.5 D6+F6/.5 E6+G6!/.75 -/.25 F6+A6/.5 E6+G6/.5 D6+F6+B6!/.75 -/.25', { v: 0.5, hold: 0.5 });
    play(t + 2, 'C3/.5 G3+C4/.5 G2/.5 G3+C4/.5 F2/.5 A3+C4/.5 G2/.5 F3+B3/.5', { v: 0.4, hold: 0.45 });
    [0, 0.25, 0.5, 1, 1.25, 1.5].forEach((s, i) => { cue(t + s, [thump(0, 0.62, ['C2', 'E2', 'G2', 'F2', 'A2', 'G2'][i])]); cue(t + 2 + s, [thump(0, 0.3, 'C3'), tick(['C7', 'D7', 'E7', 'F7', 'E7', 'G7'][i], 0, 0.14)]); });
    // 全部轉頭看右邊：低音 A 越滾越大聲
    for (let i = 0; i < 12; i++) note(t + 4.25 + i * 0.0625, i % 2 ? 'A2' : 'A1', 0.08, 0.16 + 0.034 * i);
    // 「2」！D 大調
    const big = t + 5;
    cue(big, [thump(0, 1, 'D1'), thump(0.02, 0.7, 'A1'), n('D1', 0, 0.62, { force: 'ff', len: 1.4, release: 0.6 }), n('D2', 0, 0.5, { force: 'ff', len: 1.4, release: 0.6 })]);
    cue(big, gliss('D5', 'D7', 0.34, [0.3, 0.16], { keys: D_MAJOR, len: 0.3 }));
    cue(big + 0.3, Array.from({ length: 16 }, (_, i) => tick('D7 A6 F#7 B6 E7 A7 D7 F#6'.split(' ')[Math.floor(rnd(i * 7) * 8)], i * 0.082 + 0.03 * rnd(i), 0.2 - i * 0.008)));               // 彩帶
    play(big, 'F#5+A5+D6+F#6!/1.5 E5+E6/.5 D5+D6/1 A4+A5/1 B4+B5!/.5 C#5+C#6/.5 D5+D6/.5 E5+E6/.5 F#5+A5+D6+F#6!/1.1', { v: 0.72, hold: 0.94 });
    play(big, 'D2/.5 A2/.5 D3/.5 F#3/.5 A3/.5 F#3/.5 D3/.5 A2/.5 G2/.5 B2+D3+G3/.5 A2/.5 C#3+E3+G3/.5 D2+A2+D3!/1.1', { v: 0.52, hold: 1.08 });
    play(big, 'D3+F#3+A3+D4!/1 -/1 F#3+A3+D4/1 -/1 G3+B3+D4/1 G3+A3+C#4/1 F#3+A3+D4!/1.1', { v: 0.5, hold: 0.9 });
    // 黑貓躡手躡腳地上來，推一下、兩下、三下
    play(t + 8.62, 'D3/.4 Eb3/.4 E3/.4 F3/.4', { v: 0.38, hold: 0.35 });
    [[9.5, 'A2', 'Bb2'], [9.8, 'B2', 'C3'], [10.05, 'C#3', 'D3']].forEach(([s, a, b], i) => cue(t + s, [n(a, 0, 0.36 + 0.06 * i, { force: 'ff', len: 0.1, release: 0.06, bend: [0, 1.5], cut: 1500 }), n(b, 0.004, 0.3 + 0.06 * i, { force: 'ff', len: 0.1, release: 0.06, bend: [0, 1.5], cut: 1500 }), thump(0, 0.3, 'D2')]));
    // 掉下去……咚。狗跳下去撿，全黑：汪！
    cue(t + 10.25, [n('D6', 0, 0.42, { len: 0.72, bend: [0, -3, -10, -22], cut: 3200 }), ...gliss('D6', 'D4', 0.6, [0.2, 0.06], { keys: D_MAJOR, len: 0.07 })]);
    cue(t + 11.02, [thump(0, 0.7, 'D1', { cut: 300 }), thump(0.03, 0.4, 'A1', { cut: 300 })]);
    cue(t + 11.04, [n('D4', 0, 0.3, { len: 0.34, bend: [0, 6, 12], cut: 2600 })]);
    cue(t + 11.74, [woof('A3', 0, 0.55, { cut: 1300 }), woof('D4', 0, 0.3, { cut: 1300 })]);
  }
  return { music, cues, ducks, seconds: FILM_SECONDS };
}
