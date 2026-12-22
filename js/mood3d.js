// 3D 表情：連線對下時送出表情，那一方的貓全部跟著做動作，國王頭上冒符號。
//
// - 開心：左右搖著跳，冒音符        - 驚訝：一起嚇得跳起來，頭上驚嘆號
// - 思考：歪著頭想，頭上問號、點點  - 哭哭：縮成一團發抖，眼淚一直掉
// - 生氣：全部炸毛、前後抖，冒青筋  - 愛心：靠過來搖，冒愛心
//
// 也畫三滴血的心（國王頭上的血量）。這裡只算姿勢和方塊，不碰 three.js，node --test 測得到（tests/mood3d.test.js）；畫由 board3d.js 做。
import { bump, hold, rnd, smooth, span } from './math3d.js';
import { bag, floating, glyph, sparks } from './cubes3d.js';

const { sin, cos, PI, abs, max } = Math;

/** 一次多久（毫秒） */
export const MOOD_MS = 2600;

const YELLOW = { X: 0xf6cf4e }, RED = { X: 0xff4d4d }, HEART = { X: 0xff6b8b, o: 0xffffff }, TEAR = { X: 0x6ab8e6, o: 0xffffff };

// t：0 到 1；ms：從開始算；i：第幾隻（節奏錯開一點）。頭尾都是原本的樣子
const POSES = {
  happy(t, ms, i) {
    const on = hold(t, 0, 0.08, 0.86, 1), k = (ms / 420 + rnd(i) * 0.25) * PI, hop = abs(sin(k));
    return { y: 0.2 * hop * on, rz: 0.16 * sin(k) * on, sy: 1 - 0.1 * (1 - hop) ** 4 * on, sx: 1 + 0.06 * (1 - hop) ** 4 * on, shut: on > 0.5 };
  },
  surprised(t, ms, i) {
    const at = 0.04 + 0.05 * rnd(i), jump = bump(t, at, at + 0.2), stare = hold(t, at, at + 0.06, 0.6, 0.85);
    return { y: 0.42 * jump, sy: 1 + 0.16 * stare, sx: 1 - 0.07 * stare, rz: 0.05 * sin(ms / 22) * stare * (1 - span(t, 0.2, 0.5)) };
  },
  thinking(t, ms, i) {
    const on = hold(t, 0, 0.15, 0.82, 1), side = i % 2 ? 1 : -1;
    return { rz: 0.17 * on * side, ry: 0.35 * sin(ms / 520 + i) * on, y: 0.02 * on * abs(sin(ms / 380)), shut: on > 0.4 && (ms + i * 170) % 1300 > 980 };
  },
  crying(t, ms, i) {
    const on = hold(t, 0, 0.12, 0.85, 1), sob = max(0, sin(ms / 150 + i)) * on;
    return { sy: 1 - 0.14 * on + 0.05 * sob, sx: 1 + 0.05 * on, x: 0.012 * sin(ms / 24 + i) * on, shut: on > 0.3 };
  },
  angry(t, ms, i) {
    const on = hold(t, 0, 0.06, 0.8, 1), puff = on * (1 + 0.05 * sin(ms / 40 + i));
    return { sx: 1 + 0.24 * puff, sy: 1 + 0.13 * puff, x: 0.022 * sin(ms / 17 + i) * on, rz: 0.03 * sin(ms / 21 + i) * on };
  },
  love(t, ms, i) {
    const on = hold(t, 0, 0.12, 0.85, 1);
    return { rz: 0.15 * sin(ms / 260 + (i % 2) * PI) * on, y: 0.06 * abs(sin(ms / 260)) * on, shut: on > 0.4 };
  },
};

/** 送了 emote 之後 ms 毫秒，那一方的第 i 隻貓整隻的姿勢：x、y 挪幾格，ry、rz 轉幾弧度（rz 是照畫面左右歪），sx、sy 縮放，shut 閉眼 */
export const moodPose = (emote, ms, i) => ({ x: 0, y: 0, ry: 0, rz: 0, sx: 1, sy: 1, shut: false, ...POSES[emote](span(ms, 0, MOOD_MS), ms, i) });

const BITS = {
  happy(add, t, ms, [x, , z], face, top) {
    for (let i = 0; i < 6; i++) {
      const out = (rnd(i) - 0.5) * 1.1;
      floating(add, 'note', [x + cos(face) * out, top, z - sin(face) * out], span(t, i * 0.13, i * 0.13 + 0.34), { face, colors: { X: [0xf6cf4e, 0xff9ad5, 0x9be8ff][i % 3] }, px: 0.045, rise: 0.8, seed: i });
    }
  },
  surprised(add, t, ms, [x, , z], face, top) {
    const pop = smooth(span(t, 0.05, 0.14)) * (1 + 0.5 * bump(t, 0.05, 0.22)) * (1 - span(t, 0.88, 1));
    glyph(add, 'bang', [x, top + 0.6, z], 0.085 * pop, face, YELLOW);   // 高一點，不然下面那一點會被皇冠擋住
  },
  thinking(add, t, ms, [x, , z], face, top) {
    const on = hold(t, 0.05, 0.18, 0.85, 1);
    for (let i = 0; i < 2; i++) {          // 泡泡一顆比一顆大
      const s = (0.08 + 0.05 * i) * smooth(span(t, 0.03 + i * 0.05, 0.1 + i * 0.05)) * (1 - span(t, 0.9, 1)), out = 0.26 - 0.09 * i;
      add(x + cos(face) * out, top + 0.02 + 0.14 * i, z - sin(face) * out, s, 0xffffff, { ry: face });
    }
    glyph(add, 'query', [x, top + 0.52 + 0.03 * sin(ms / 240), z], 0.075 * on, face, YELLOW);
  },
  crying(add, t, ms, [x, y, z], face) {
    const on = hold(t, 0.04, 0.15, 0.82, 1), front = [sin(face), cos(face)];
    for (let i = 0; i < 12 && on > 0; i++) { // 兩道眼淚往外噴、掉下來
      const u = (ms / 620 + i / 12) % 1, side = i % 2 ? 1 : -1, out = (0.16 + 0.36 * u) * side;
      glyph(add, 'drop', [x + cos(face) * out + front[0] * 0.3, y - 0.42 + 0.5 * u - 1.05 * u * u, z - sin(face) * out + front[1] * 0.3], 0.036 * on * (1 - u * 0.5), face, TEAR);
    }
  },
  angry(add, t, ms, [x, y, z], face, top) {
    const on = hold(t, 0.03, 0.1, 0.85, 1), beat = 1 + 0.16 * sin(ms / 60);
    glyph(add, 'vein', [x + cos(face) * 0.2, top + 0.3, z - sin(face) * 0.2], 0.07 * on * beat, face, RED);
    for (let i = 0; i < 14; i++) {         // 頭頂兩邊噴氣
      const u = (ms / 420 + rnd(i)) % 1, side = i % 2 ? 1 : -1, out = side * (0.2 + 0.45 * u);
      add(x + cos(face) * out, y - 0.1 + 0.3 * u, z - sin(face) * out, 0.1 * bump(u, 0, 1) * on, 0xf4f1ff, { ry: i, glass: i % 3 === 0 });
    }
  },
  love(add, t, ms, [x, , z], face, top) {
    for (let i = 0; i < 9; i++) {
      const out = (rnd(i + 2) - 0.5) * 1.3;
      floating(add, 'heart', [x + cos(face) * out, top - 0.05, z - sin(face) * out], span(t, i * 0.085, i * 0.085 + 0.3), { face, colors: HEART, px: 0.034 + 0.03 * rnd(i), rise: 1, seed: i });
    }
  },
};

/** 送了 emote 之後 ms 毫秒，國王頭上的符號。at 是頭頂 [x, y, z]，face 是鏡頭在哪個方位；lift：符號再高多少（三滴血的心已經在頭上了，要讓開） */
export function moodAt(emote, ms, at, face, lift = 0) {
  const { cubes, glass, add } = bag();
  if (ms > 0 && ms < MOOD_MS) BITS[emote](add, ms / MOOD_MS, ms, at, face, at[1] + lift);
  return { cubes, glass };
}

/* ─── 三滴血：國王頭上的心 ─── */

/** 一顆心碎掉多久（毫秒） */
export const CRACK_MS = 620;
const FULL = { X: 0xff4f5e, o: 0xffffff }, LOST = { X: 0x4a4463, o: 0x4a4463 };

/**
 * 國王頭上一排心。at 是心的中心 [x, y, z]，left 剩幾顆、total 本來幾顆；
 * crack：最右邊那顆剛碎掉幾毫秒（沒有是 null）——先抖著脹大，再裂成兩半往下掉
 */
export function heartsAt(add, at, left, total, face, crack = null) {
  const px = 0.043, gap = 0.36, right = [cos(face), -sin(face)];
  for (let i = 0; i < total; i++) {
    const out = (i - (total - 1) / 2) * gap, spot = [at[0] + right[0] * out, at[1], at[2] + right[1] * out];
    glyph(add, 'heart', spot, px * (i < left ? 1 : 0.8), face, i < left ? FULL : LOST);
    if (i !== left || crack === null || crack >= CRACK_MS) continue;
    const t = crack / CRACK_MS, swell = 1 + 1.1 * bump(t, 0, 0.5), shake = 0.03 * sin(crack / 11) * (1 - span(t, 0.3, 0.5));
    const front = [sin(face) * 0.05, cos(face) * 0.05];   // 畫在灰色的心前面
    if (t < 0.45) {
      glyph(add, 'heart', [spot[0] + right[0] * shake + front[0], spot[1], spot[2] + right[1] * shake + front[1]], px * swell, face, FULL);
      continue;
    }
    const fall = span(t, 0.45, 1);
    for (const [name, side] of [['halfL', -1], ['halfR', 1]]) {
      const x = side * (0.1 + 0.25 * fall);
      glyph(add, name, [spot[0] + right[0] * x + front[0], spot[1] + 0.12 * fall - 0.75 * fall * fall, spot[2] + right[1] * x + front[1]], px * 1.8 * (1 - fall), face, FULL);
    }
    sparks(add, [0xff4f5e, 0xffa0a8, 0xffffff], spot, fall, 20, 0.6);
  }
}
