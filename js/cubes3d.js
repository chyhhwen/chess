// 3D 特效的方塊：魔法、煙火、頭上的符號全部是一顆一顆的小方塊，由 board3d.js 一次畫完。
// 這裡是大家共用的畫法（收集方塊、魔法陣、火花、像素符號），不碰 three.js。
//
// 每個方塊是 { p: 中心 [x, y, z], s: [寬, 高, 深], r: [rx, ry, rz], color }；
// 位置的單位是格子（一格是 1，棋盤中心是 0），y 往上；顏色是 sRGB 的 0xrrggbb。
import { bump, rnd } from './math3d.js';

const { sin, cos, PI, max, min, floor } = Math;

/** 一個咒語最多畫幾個方塊（實心的、半透明的各自算） */
export const MAX_CUBES = 320;

/** 收集方塊：add(x, y, z, 大小（數字或 [寬, 高, 深]）, 顏色, { rx, ry, rz, glass: 半透明 }) */
export function bag(limit = MAX_CUBES) {
  const cubes = [], glass = [];
  const add = (x, y, z, s, color, { rx = 0, ry = 0, rz = 0, glass: clear = false } = {}) => {
    const size = Array.isArray(s) ? s : [s, s, s], list = clear ? glass : cubes;
    if (min(...size) > 0.001 && list.length < limit) list.push({ p: [x, y, z], s: size, r: [rx, ry, rz], color });
  };
  return { cubes, glass, add };
}

/** 腳下的魔法陣：外圈和兩個反著轉的三角形（疊成六角星）。size 0 到 1，spin 轉了幾弧度，y 在多高 */
export function circle(add, [hi, mid, lo], [x, z], size, spin, y = 0.03) {
  if (size <= 0) return;
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * 2 * PI + spin;
    add(x + cos(a) * 0.62 * size, y, z + sin(a) * 0.62 * size, 0.06 * size, i % 4 ? mid : hi, { ry: -a });
  }
  for (let i = 0; i < 24; i++) {
    const tri = i % 2, k = floor(i / 2), side = floor(k / 4), f = (k % 4) / 4;
    const p = [side, side + 1].map(j => (j / 3) * 2 * PI + (tri * PI) / 3 - spin * 0.7);
    const px = cos(p[0]) + (cos(p[1]) - cos(p[0])) * f, pz = sin(p[0]) + (sin(p[1]) - sin(p[0])) * f;
    add(x + px * 0.5 * size, y, z + pz * 0.5 * size, 0.045 * size, lo);
  }
}

/** 往外噴的光點：t 從 0 到 1，噴到 reach 格遠 */
export function sparks(add, colors, at, t, n = 26, reach = 0.9) {
  if (t <= 0 || t >= 1) return;
  for (let i = 0; i < n; i++) {
    const a = rnd(i) * 2 * PI, up = rnd(i + 99) * 1.6 - 0.5, r = reach * (0.4 + rnd(i + 7) * 0.6) * (1 - (1 - t) ** 2);
    add(at[0] + cos(a) * r, max(0.04, at[1] + up * r), at[2] + sin(a) * r, 0.08 * (1 - t), colors[i % colors.length], { ry: a + t * 6, rx: t * 5 });
  }
}

/** 像素符號，一個字元一格（'.' 是空的）：字元是哪個顏色由畫的人給 */
export const GLYPHS = {
  heart: ['.XX.XX.', 'XoXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'],
  halfL: ['.XX', 'XoX', 'XXX.', '.XXX', '..X.', '...X'].map(r => r.padEnd(4, '.')),   // 裂成兩半的心
  halfR: ['XX.', '.XXX', 'XXXX', '.XX', 'XX', 'X'].map(r => r.padEnd(4, '.')),
  note: ['..XXXX', '..X..X', '..X..X', '..X..X', 'XXX.XX', 'XX..XX'],
  bang: ['XX', 'XX', 'XX', 'XX', '..', '..', 'XX'],   // 空兩格：從上面斜斜看下來，空一格會被下面那一點蓋住
  query: ['.XXX.', 'XX.XX', '...XX', '..XX.', '.....', '..XX.'],
  vein: ['.X..X.', 'XX..XX', '......', '......', 'XX..XX', '.X..X.'],   // 💢
  z: ['XXXXX', '...X.', '..X..', '.X...', 'XXXXX'],
  drop: ['.X.', 'XXX', 'XoX', '.X.'],
  cat: ['X.......X', 'XX.....XX', 'XXXXXXXXX', 'XXXXXXXXX', 'XXoXXXoXX', 'XXXXXXXXX', 'XXXXoXXXX', '.XXXXXXX.', '..XXXXX..'],
  moon: ['..XXX.', '.XX...', 'XX....', 'XX....', 'XX....', '.XX..X', '..XXX.'],
  paw: ['..X...X..', '.XX...XX.', '.XX...XX.', 'X..XXX..X', 'X.XXXXX.X', '..XXXXX..', '...X.X...'],
};

/**
 * 把符號立起來畫在 at（中心），每格 px 大，正面朝著 face（鏡頭在哪個方位，從 +z 往 +x 轉幾弧度）。
 * colors：{ X: 顏色, o: 顏色 }；同一列連在一起的同色格合成一條。more 是給 add 的設定（半透明）
 */
export function glyph(add, name, [x, y, z], px, face, colors, more = {}) {
  const rows = GLYPHS[name], w = rows[0].length, h = rows.length;
  const right = [cos(face), -sin(face)];
  rows.forEach((row, j) => {
    for (let i = 0; i < w;) {
      const c = row[i];
      let k = i + 1;
      while (k < w && row[k] === c) k++;
      if (c !== '.') {
        const out = ((i + k) / 2 - w / 2) * px;
        add(x + right[0] * out, y + (h / 2 - j - 0.5) * px, z + right[1] * out, [(k - i) * px, px, px], colors[c] ?? colors.X, { ry: face, ...more });
      }
      i = k;
    }
  });
}

/** 用一點一點的光排成符號（煙火）：每格隔 gap、每點 size 大，其他跟 glyph 一樣 */
export function dots(add, name, [x, y, z], gap, size, face, colors) {
  const rows = GLYPHS[name], w = rows[0].length, h = rows.length;
  rows.forEach((row, j) => [...row].forEach((c, i) => {
    if (c === '.') return;
    const out = (i + 0.5 - w / 2) * gap;
    add(x + cos(face) * out, y + (h / 2 - j - 0.5) * gap, z - sin(face) * out, size, colors[c] ?? colors.X, { ry: face + i, rx: j });
  }));
}

/** 慢慢往上飄、左右晃、頭尾縮小的符號（愛心、音符、Zzz）：t 從 0 到 1，rise 飄多高 */
export function floating(add, name, [x, y, z], t, { face, colors, px = 0.05, rise = 1, sway = 0.12, seed = 0 }) {
  if (t <= 0 || t >= 1) return;
  const s = px * min(1, bump(t, 0, 1) * 1.6), off = sway * sin(t * 6 + seed);
  glyph(add, name, [x + cos(face) * off, y + rise * t, z - sin(face) * off], s, face, colors);
}
