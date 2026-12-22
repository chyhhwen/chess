// 每一場共用的：動作的緩急、字幕、燈光、角色的隊伍。時間都是秒，一拍 0.5 秒（一分鐘 120 拍，跟配樂 score.js 對齊）
import { makeTeam } from '../../js/team.js';
import { DEFAULT_LOOK, TYPES, shift } from '../../js/look.js';
import { bump, clamp01, hold, lerp, rnd, smooth, span } from '../../js/math3d.js';
import { T } from './engine.js';
import { ears, wag } from './props.js';
import { GLYPHS, ROWS } from './glyphs.js';

export { bump, clamp01, hold, lerp, rnd, smooth, span };
export const BEAT = 0.5;
const { sin, cos, PI, abs, max, min, exp } = Math;

/* ─── 緩急 ─── */

export const ease = {
  in: u => u ** 3, out: u => 1 - (1 - u) ** 3, both: smooth, flat: u => u,
  /** 衝過頭一點再回來 */
  back: u => 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2,
};
export const between = (a, b, u) => (typeof a === 'number' ? lerp(a, b, u) : a.map((v, i) => lerp(v, b[i], u)));
/** 照關鍵格走：[[秒, 值（數字或陣列）, 怎麼過去的（預設頭尾慢）], …] */
export function path(t, keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [b, to, e = smooth] = keys[i], [a, from] = keys[i - 1];
    if (t < b) return between(from, to, e(span(t, a, b)));
  }
  return keys.at(-1)[1];
}
/** 從 0 彈到 1：t 是過了幾秒 */
export const spring = (t, hz = 2.6, damp = 7) => (t <= 0 ? 0 : 1 - exp(-damp * t) * cos(2 * PI * hz * t));
/** 撞擊讓鏡頭震動：hits 是 [[第幾秒, 震多大（格）, 多久停], …]，回傳 [x, y, z] */
export function jolt(t, hits) {
  const out = [0, 0, 0];
  for (const [at, size, decay = 0.16] of hits) {
    if (t < at || t > at + decay * 7) continue;
    const k = size * exp(-(t - at) / decay), w = (t - at) * 2 * PI;
    out[0] += k * sin(w * 13 + 1) * 0.8;
    out[1] += k * cos(w * 11);
    out[2] += k * sin(w * 9 + 2) * 0.5;
  }
  return out;
}
export const plus = (a, b) => a.map((v, i) => v + b[i]);

/**
 * 跳一下（給 pose 的 whole）：at 起跳、ms 在空中幾秒、h 跳多高（像素）。
 * 起跳前蹲、空中拉長、落地壓扁。回傳 { y, sx, sy, fall: 往下掉多快（0 到 1，耳朵會飄起來） }
 */
export function hop(t, at, { ms = 0.4, h = 7, wind = 0.1, land = 0.18, squash = 0.2 } = {}) {
  const u = span(t, at, at + ms), air = u > 0 && u < 1;
  const k = t < at ? squash * smooth(span(t, at - wind, at)) : air ? -squash * 0.7 * abs(1 - 2 * u) : squash * 1.2 * sin(PI * span(t, at + ms, at + ms + land));
  return { y: h * 4 * u * (1 - u), sx: 1 + k * 0.6, sy: 1 - k, fall: air ? max(0, 2 * u - 0.7) : max(0, 0.6 - span(t, at + ms, at + ms + 0.25)) * (t >= at + ms ? 1 : 0) };
}

/** 平常坐著的樣子：呼吸、眨眼、尾巴、耳朵。seed 每隻不一樣；look 是頭轉哪 [左右, 上下, 歪] */
export function idle(t, seed = 0, { look = [0, 0, 0], tail = 0.7, blink = true } = {}) {
  const k = t + seed * 1.37, shut = blink && (k % 2.9) < 0.11;
  return {
    whole: { sy: 1 + 0.012 * sin(k * 2.6), sx: 1 - 0.008 * sin(k * 2.6) }, shut,
    limbs: { head: { ry: look[0], rx: look[1], rz: look[2] }, tail: wag(k, tail, 0.22) },
    parts: { head: { ry: look[0], rx: look[1], rz: look[2] }, cat: { ry: look[0] } },
  };
}
/** 把跳的姿勢合進 idle：狗的耳朵跟著飄 */
export const act = (base, h, more = {}) => ({
  ...base, ...more,
  whole: { ...base.whole, y: h.y, sx: h.sx, sy: h.sy, ...more.whole },
  limbs: { ...base.limbs, ...ears(h.fall), ...more.limbs },
});

/* ─── 字幕（座標、大小都照 1280×720 算，畫的時候再放大） ─── */

export const INK = '#fbf4e4', GOLD = '#ffd954';
const PUNCT = new Set('，。、！？：');

function dots(g, ch, x, y, px, color, shadow) {
  const [w, rows] = GLYPHS[ch] ?? (() => { throw new Error(`glyphs.js 沒有「${ch}」`); })();
  for (const [dx, dy, c] of shadow ? [[1, 1, shadow], [0, 0, color]] : [[0, 0, color]]) {
    g.fillStyle = c;
    rows.forEach((bits, j) => {
      for (let i = 0; i < w;) {
        if (!(bits >> (w - 1 - i) & 1)) { i++; continue; }
        let k = i;
        while (k < w && bits >> (w - 1 - k) & 1) k++;
        g.fillRect(x + (i + dx * 0.6) * px, y + (j + dy * 0.6) * px, (k - i) * px, px);
        i = k;
      }
    });
  }
}
/** 一行字多寬（點） */
export const wide = (text, gap = 1) => [...text].reduce((n, ch) => n + GLYPHS[ch][0] + gap, -gap);

/**
 * 一行像素字：一個字一個字冒出來。
 * x、y 左上角（align: 'center' 是正中間、'right' 是右邊）、px 一點幾像素、from 開始的時間、to 消失的時間、each 每個字隔多久、
 * mark 這幾個字換成金色、drop 字從上面多遠掉下來（點）
 */
export function caption(g, text, t, { x, y, px = 6, align = 'left', from = 0, to = 1e9, each = 0.055, color = INK, mark = '', drop = -3, gap = 1, shadow = 'rgba(10,4,24,.62)', out = 0.16 }) {
  if (t < from || t >= to + out) return;
  const k = g.canvas.height / 720, P = max(1, Math.round(px * k)), total = wide(text, gap) * P;
  let at = Math.round(x * k - (align === 'center' ? total / 2 : align === 'right' ? total : 0));
  const top = Math.round(y * k), gone = clamp01((t - to) / out), marked = mark ? [...text].map((_, i, all) => { const s = all.join('').indexOf(mark); return i >= s && i < s + [...mark].length && s >= 0; }) : [];
  [...text].forEach((ch, i) => {
    const u = span(t, from + i * each, from + i * each + 0.13);
    if (u > 0 && ch !== ' ') {
      g.globalAlpha = min(1, u * 1.4) * (1 - gone);
      dots(g, ch, at, top + Math.round((1 - ease.back(u)) * drop * P), P, marked[i] ? GOLD : color, shadow);
    }
    at += (GLYPHS[ch][0] + gap) * P;
  });
  g.globalAlpha = 1;
}
/** 大字：整個字從大縮小「啪」一聲到位（角色介紹用） */
export function slam(g, text, t, { x, y, px = 14, from = 0, each = 0.07, color = INK, gap = 2, shadow = null }) {
  const k = g.canvas.height / 720, P = Math.round(px * k);
  let at = Math.round(x * k);
  [...text].forEach((ch, i) => {
    const u = span(t, from + i * each, from + i * each + 0.12), w = GLYPHS[ch][0] * P, h = ROWS * P;
    if (u > 0) {
      const s = 1 + 0.55 * (1 - ease.out(u));
      g.save();
      g.globalAlpha = min(1, u * 2);
      g.translate(at + w / 2, y * k + h / 2);
      g.scale(s, s);
      dots(g, ch, -w / 2, -h / 2, P, color, shadow);
      g.restore();
    }
    at += w + gap * P;
  });
}
export { PUNCT };

/* ─── 燈光 ─── */

/** 晚上的棋盤：左前方一盞暖光、後面紫色的邊光、背景接近黑的紫 */
export const NIGHT = {
  key: { at: [-5, 9, 5.5], to: [0, 0, 0], color: '#ffeed6', power: 1.15, size: 0.8 },
  sky: { high: '#b9abff', low: '#5b48a6', power: 0.3, bounce: '#c4b0e0', bounceK: 0.26 },
  rim: { from: [2.5, 3.2, -6], color: '#9a7dff', power: 0.75 },
  bg: { high: '#07050f', low: '#1a1230', glow: '#2a1a4c', glowAt: [0, -0.02, -1], glowPow: 9 },
};
/** 彩色的攝影棚：背景、地板同一個顏色（上面深一點），反彈的光也是那個顏色 */
export const studioLight = (color, deep = shift(color, -0.09)) => ({
  key: { at: [-3.6, 6.2, 5.4], to: [0.6, 0.4, 0], color: '#fff4e2', power: 1.2, size: 0.8 },
  sky: { high: '#ffffff', low: shift(color, 0.1, 0.5), power: 0.4, bounce: shift(color, 0.16, 0.42), bounceK: 0.42 },
  rim: { from: [2.6, 2.6, -4], color: '#ffffff', power: 0.4 },
  bg: { high: deep, low: color, glow: '#000000', glowAt: [0, 0, -1], glowPow: 4, power: 0.8 },
  post: { vignette: 0.34, bloom: 0.2, knee: 1.8 },
});
/** 片名的架子：紫色、背後一團光（跟第一支的結尾一樣） */
export const SHELF_LIGHT = {
  key: { at: [-5.4, 6.4, 7], to: [0, 0.4, 0], color: '#fff1da', power: 1.36, size: 0.7 },
  sky: { high: '#d9ccff', low: '#7a62c8', power: 0.38, bounce: '#c8b4ea', bounceK: 0.28 },
  rim: { from: [3, 4, -5], color: '#b48cff', power: 0.6 },
  bg: { high: '#120c26', low: '#2d1d4c', glow: '#74427f', glowAt: [0, 0.03, -1], glowPow: 34 },
};
/** 把幾份設定疊起來（每一項再往下疊一層） */
export const layer = (...parts) => parts.reduce((all, part) => {
  for (const [k, v] of Object.entries(part ?? {})) all[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...all[k], ...v } : v;
  return all;
}, {});

/* ─── 隊伍 ─── */

const pieces = more => Object.fromEntries(TYPES.map(t => [t, { ...DEFAULT_LOOK.pieces[t], ...(more[t] ?? more.all) }]));
/** 一份自定義的設定：more 是 { k: { gear, color }, …, all: 其他的 } */
export const look = (pet, colors = {}, more = {}) => ({ ...DEFAULT_LOOK, pet, ...colors, pieces: pieces(more) });
export const team = (l, side) => makeTeam(l, side);
/** 原本的貓、狗，白的和黑的 */
export const PLAIN = {
  cat: { w: team(look('cat'), 'w'), b: team(look('cat'), 'b') },
  dog: { w: team(look('dog'), 'w'), b: team(look('dog'), 'b') },
};

/** 開一場：一個空的世界，put 把東西放進去（給 Pet、Cubes 也可以） */
export function set(...things) {
  const world = new T.Scene();
  const put = (...list) => { for (const o of list.flat()) world.add(o.root ?? o.mesh ?? o); return list[0]; };
  put(...things);
  return { world, put };
}
/** 網頁的截圖（ui/ 裡的檔案）→ 貼圖 */
const images = new Map();
export const picture = name => {
  if (!images.has(name)) {
    images.set(name, new T.TextureLoader().loadAsync(new URL(`ui/${name}`, import.meta.url).href).then(map => {
      Object.assign(map, { colorSpace: T.SRGBColorSpace, anisotropy: 8, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter });
      return map;
    }));
  }
  return images.get(name);
};
