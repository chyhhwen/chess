// 背景音樂的譜：一首給貓的慢圓舞曲（原創，C 大調，三拍子），用 piano.js 的鋼琴錄音彈。
//
// - calm：平常。前奏 → A → A' → B → A' → C → B → A' → 尾奏，休息兩小節再從頭來，一輪大約兩分半；
//   每一輪換一種彈法（原本的、高八度像音樂盒、加上和聲），聽久了不會一模一樣
// - tense：緊張的時候（被將軍、剩一顆心、時間快到了）。換到 A 小調，比較快，左手一直跑，八小節循環
//
// 這裡只有譜：bar(哪一種, 第幾小節) 回傳那一小節有哪些音，不碰 Web Audio，node --test 測得到（tests/music.test.js）。
// 什麼時候換、怎麼排時間由 sound.js 決定。和弦也給音效用：走子的聲音會挑現在這個和弦裡的音，跟音樂合得起來。
import { rnd } from './math3d.js';
import { midi } from './piano.js';

/** 一小節幾拍、每種的速度（一分鐘幾拍） */
export const BEATS = 3;
const TEMPO = { calm: 76, tense: 104 };

// 一小節寫成「低音 | 左手的和弦（由低到高）| 右手的旋律」，旋律是 音/幾拍，- 是休息
const PARTS = {
  intro: [
    'C2 | E3 G3 B3 | -/3',
    'F2 | E3 A3 C4 | -/3',
    'C2 | E3 G3 B3 | -/1 G4/1 B4/1',
    'F2 | E3 A3 C4 | A4/2 D5/1',
  ],
  // 起：mi re do sol、la do fa mi re，走到 G 停一下
  a: [
    'C2 | E3 G3 B3 | E5/2 D5/1',
    'A2 | E3 G3 C4 | C5/2 G4/1',
    'D2 | F3 A3 C4 | A4/1 C5/1 F5/1',
    'G2 | F3 A3 B3 | E5/1 D5/2',
    'E2 | D3 G3 D4 | D5/2 C5/1',
    'A2 | C3 E3 G3 | B4/2 E4/1',
    'D2 | F3 A3 C4 | F4/1 A4/1 C5/1',
    'G2 | F3 A3 D4 | B4/3',
  ],
  // 合：一樣的開頭，回到 C 結束
  a2: [
    'C2 | E3 G3 B3 | E5/2 D5/1',
    'A2 | E3 G3 C4 | C5/2 G4/1',
    'D2 | F3 A3 C4 | A4/1 C5/1 F5/1',
    'G2 | F3 A3 B3 | E5/1 D5/2',
    'E2 | D3 G#3 B3 | E5/1 D5/1 B4/1',
    'A2 | E3 G3 C4 | C5/2 E5/1',
    'G2 | F3 B3 D4 | D5/1 F5/1 B4/1',
    'C2 | E3 G3 A3 | C5/3',
  ],
  b: [
    'F2 | E3 A3 C4 | A4/1 C5/1 E5/1',
    'G2 | F3 B3 D4 | D5/2 G5/1',
    'E2 | D3 G3 B3 | G5/1 E5/1 D5/1',
    'A2 | E3 G3 C4 | E5/3',
    'D2 | F3 A3 C4 | F5/1 E5/1 D5/1',
    'G2 | F3 A3 B3 | B4/1 D5/1 F5/1',
    'C2 | E3 G3 B3 | E5/2 B4/1',
    'G2 | F3 A3 C4 | G4/1 C5/1 D5/1',
  ],
  // 轉到小調，旋律晚一拍才進來
  c: [
    'A2 | E3 G3 C4 | -/1 E5/1 D5/1',
    'F2 | E3 A3 C4 | C5/3',
    'C3 | E3 G3 B3 | -/1 G5/1 E5/1',
    'G2 | D3 G3 B3 | D5/3',
    'A2 | E3 G3 C4 | -/1 E5/1 A5/1',
    'F2 | E3 A3 C4 | G5/1 E5/2',
    'D2 | F3 A3 C4 | F5/1 E5/1 C5/1',
    'G2 | F3 A3 C4 | D5/3',
  ],
  outro: [
    'F2 | E3 A3 C4 | A4/1 C5/2',
    'F2 | D3 G#3 C4 | G#4/1 C5/2',
    'C2 | E3 G3 B3 | G4/1 B4/1 D5/1',
    'C2 | E3 G3 A3 | E5/3',
  ],
  rest: ['- | - | -/3', '- | - | -/3'],
  tense: [
    'A2 | E3 A3 C4 | E5/2 F5/1',
    'A2 | E3 A3 C4 | E5/3',
    'F2 | F3 A3 C4 | C5/1 A4/1 C5/1',
    'E2 | E3 G#3 B3 | B4/3',
    'A2 | E3 A3 C4 | A5/2 G5/1',
    'D2 | F3 A3 D4 | F5/2 E5/1',
    'B2 | F3 A3 D4 | D5/1 F5/1 D5/1',
    'E2 | E3 G#3 D4 | E5/1 D5/1 B4/1',
  ],
};

// 左手怎麼彈：[第幾拍, 哪個音（b 低音、B 低八度的低音、0–2 和弦由低到高的第幾個）, 多用力]
const chord = (at, v) => [[at, 0, v], [at + 0.02, 1, v], [at + 0.04, 2, v]];
const LEFT = {
  slow: [[0, 'b', 0.5], ...chord(1, 0.32)],                                  // 低音一下，和弦一下，很空
  waltz: [[0, 'b', 0.5], ...chord(1, 0.32), ...chord(2, 0.26)],              // 蹦恰恰
  broken: [[0, 'b', 0.48], [0.5, 0, 0.3], [1, 1, 0.32], [1.5, 2, 0.34], [2, 1, 0.3], [2.5, 0, 0.27]],   // 一個一個彈
  roll: [[0, 'b', 0.46], [0.16, 0, 0.3], [0.32, 1, 0.3], [0.48, 2, 0.32]],   // 由下往上滾
  run: [[0, 'B', 0.55], [0, 'b', 0.5], [0.5, 0, 0.36], [1, 1, 0.38], [1.5, 'b', 0.46], [2, 2, 0.4], [2.5, 1, 0.36]],
};

const FORMS = {
  calm: [['intro', 'slow'], ['a', 'slow'], ['a2', 'waltz'], ['b', 'broken'], ['a2', 'waltz'], ['c', 'roll'], ['b', 'broken'], ['a2', 'slow'], ['outro', 'slow'], ['rest', 'slow']],
  tense: [['tense', 'run']],
};

const parse = line => {
  const [bass, hand, tune] = line.split('|').map(s => s.trim());
  let at = 0;
  const melody = tune.split(' ').flatMap(s => {
    const [note, beats] = s.split('/'), from = at;
    at += Number(beats);
    return note === '-' ? [] : [{ m: midi(note), at: from, len: Number(beats) }];
  });
  return { bass: bass === '-' ? null : midi(bass), hand: hand === '-' ? [] : hand.split(' ').map(midi), melody };
};
const SCORE = Object.fromEntries(Object.entries(FORMS).map(([mood, form]) => [mood, form.flatMap(([part, left]) => PARTS[part].map(line => ({ ...parse(line), part, left })))]));

/** 現在該放哪一種：有人被將軍、三滴血剩一顆心、正在想的那方快沒時間了（low）就緊張 */
export const moodOf = ({ over, check, hearts, low }) => (!over && (check || low || (hearts && Math.min(hearts.w, hearts.b) <= 1)) ? 'tense' : 'calm');

/** 一輪幾小節；從緊張回到平常時從 A 開始，不用再聽一次前奏 */
export const LENGTH = { calm: SCORE.calm.length, tense: SCORE.tense.length };
export const ENTRY = { calm: PARTS.intro.length, tense: 0 };

/**
 * mood（'calm'、'tense'）的第 i 小節（一直往上數，超過一輪就換下一種彈法）：
 * notes 是 [{ m: MIDI 音高, at: 第幾秒, len: 按多久（秒）, v: 多用力（0 到 1）}]，chord 是和弦裡的音名（0 到 11），seconds 是這一小節多長
 */
export function bar(mood, i) {
  const score = SCORE[mood], { bass, hand, melody, part, left } = score[i % score.length], round = Math.floor(i / score.length) % 3;
  const beat = 60 / TEMPO[mood] * (part === 'outro' ? 1.06 + 0.06 * (i % score.length - (score.length - 6)) : 1);   // 尾奏慢下來
  const notes = [];
  // 人彈的不會每次一樣準、一樣用力
  const add = (m, at, len, v) => {
    const k = i * 31 + notes.length * 7;
    notes.push({ m, at: Math.max(0, at + 0.014 * (rnd(k) - 0.3)) * beat, len: len * beat, v: v * (0.92 + 0.16 * rnd(k + 3)) });
  };
  const pitch = { b: bass, B: bass - 12, 0: hand[0], 1: hand[1], 2: hand[2] };
  const how = mood === 'calm' && round === 1 && left === 'slow' ? 'roll' : left;
  // 踏板踩著，左手的音一直響到這一小節結束
  if (bass !== null) for (const [at, which, v] of LEFT[how]) add(pitch[which], at, BEATS - at, v);
  const high = mood === 'calm' && round === 1 && part !== 'c' ? 12 : 0;   // 音樂盒
  const tones = [bass, ...hand].map(m => m % 12);
  for (const { m, at, len } of melody) {
    const v = (at === 0 ? 0.64 : 0.57) * (high ? 0.8 : 1) * (part === 'intro' || part === 'outro' ? 0.85 : 1);
    add(m + high, at, len, v);
    if (mood === 'calm' && round === 2 && len >= 1 && at === 0) {          // 旋律下面加一個和弦裡的音
      let low = m - 3;
      while (!tones.includes(low % 12) || hand.some(h => (low - h) % 12 === 1)) low--;   // 跟左手差小九度會刺耳
      if (low > Math.max(...hand)) add(low, at + 0.02, len, v * 0.6);
    }
  }
  return { notes, chord: bass === null ? [0, 4, 7] : [...new Set(tones)], seconds: BEATS * beat };
}
