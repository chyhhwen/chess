// 3D 吃子過場的魔法（像《哈利波特》的對決）：攻擊方留在原地施法，被吃的貓中了什麼咒語就有什麼反應，一種棋子一個。
//
// - 士兵：星星連發，三顆魔法星從左、右、上面繞過去，把對方打飛出去翻跟斗
// - 騎士：火球，拖著火尾巴飛過去，對方被火柱包住、燒焦
// - 主教：閃電，對方頭上聚起烏雲，雷劈下來，全身發白亂抖
// - 城堡：地裂，石柱一根接一根從地上冒出來，最後一叢把對方頂上天
// - 皇后：冰凍光線，對方從腳開始結冰，凍成一整塊再碎掉
// - 國王：黃金傳送門，對方飄起來越轉越快、越轉越小，被吸進頭上的門裡
//
// 這裡只算「第幾毫秒的時候，哪裡有什麼方塊、被吃的貓什麼姿勢」，不碰 three.js，node --test 測得到（tests/spell3d.test.js）；
// 畫由 board3d.js 做，時間表是 cine3d.js 的 cinePlan。同樣的時間算出來永遠一樣（「隨機」也是算出來的），跳過、慢動作都不會亂。
// 位置的單位是格子（一格是 1，棋盤中心是 0），y 往上；顏色是 sRGB 的 0xrrggbb。

const { sin, cos, PI, hypot, min, max, abs, floor } = Math;
const clamp01 = u => min(1, max(0, u));
const span = (t, a, b) => clamp01((t - a) / (b - a));
const smooth = u => u * u * (3 - 2 * u);
const bump = (t, a, b) => sin(PI * span(t, a, b));
const lerp = (a, b, u) => a + (b - a) * u;
/** 第 i 個的「隨機」數（0 到 1），每次都一樣 */
const rnd = i => {
  const v = sin(i * 127.1 + 11.7) * 43758.5453;
  return v - floor(v);
};

/**
 * 每種棋子的咒語：
 * - fly：飛到對方身上要多久（毫秒），perSq 是每遠一格再加多少；react：中招之後到消失多久
 * - colors：亮的、主要的、暗的；light：照在旁邊棋子上的光
 * - shards：最後碎掉的方塊往哪個顏色偏（mix 是偏多少）
 */
export const SPELLS = {
  p: { fly: 420, perSq: 45, react: 520, colors: [0xffffff, 0xff9ad5, 0xa56bff], light: 0xff9ad5, shards: { color: 0xff9ad5, mix: 0.25 } },
  n: { fly: 380, perSq: 55, react: 700, colors: [0xfff2a8, 0xff8a1f, 0xd92b1c], light: 0xff7a1f, shards: { color: 0xff5a14, mix: 0.6 } },
  b: { fly: 560, perSq: 0, react: 520, colors: [0xffffff, 0xaed4ff, 0x5b7cff], light: 0xbfd8ff, shards: { color: 0xdfe9ff, mix: 0.45 } },
  r: { fly: 380, perSq: 70, react: 760, colors: [0xc9b89a, 0x94826a, 0x655747], light: 0xffb35c, shards: { color: 0x94826a, mix: 0.3 } },
  q: { fly: 420, perSq: 35, react: 780, colors: [0xffffff, 0x9be8ff, 0x3fa9f5], light: 0x7fdcff, shards: { color: 0xa8ecff, mix: 0.75 } },
  k: { fly: 460, perSq: 35, react: 900, colors: [0xfff7cf, 0xffd24a, 0xe09a1a], light: 0xffd24a, shards: { color: 0xffd24a, mix: 1 } },
};

/** 一次最多畫幾個方塊（實心的、半透明的各自算） */
export const MAX_CUBES = 320;
/** 對方消失之後，剩下的魔法多久散掉（毫秒） */
export const FADE_MS = 320;

/** 咒語飛到 dist 格外要多久（毫秒） */
export const flyMs = (type, dist) => SPELLS[type].fly + SPELLS[type].perSq * dist;

/** 施法的光球在哪：頭上偏前面，從背後也看得到 */
const HAND = { ahead: 0.32, y: 1.3 };
/** 打在對方身體的哪個高度 */
const CHEST = 0.5;

const aimOf = (from, to) => {
  const dx = to[0] - from[0], dz = to[1] - from[1], dist = hypot(dx, dz);
  return dist < 1e-6 ? { d: [0, -1], dist: 0 } : { d: [dx / dist, dz / dist], dist };
};

/* ─── 蓄力：腳下的魔法陣、往光球聚過去的光點 ─── */

function charge(add, [hi, mid, lo], from, hand, t, fade, ms) {
  const size = smooth(span(t, 0, 0.35)) * fade;
  if (size <= 0) return;
  const spin = ms / 420;
  for (let i = 0; i < 28; i++) {         // 外圈
    const a = (i / 28) * 2 * PI + spin;
    add(from[0] + cos(a) * 0.62 * size, 0.03, from[1] + sin(a) * 0.62 * size, 0.06 * size, i % 4 ? mid : hi, { ry: -a });
  }
  for (let i = 0; i < 24; i++) {         // 裡面兩個反著轉的三角形，疊成六角星
    const tri = i % 2, k = floor(i / 2), side = floor(k / 4), f = (k % 4) / 4;
    const p = [side, side + 1].map(j => (j / 3) * 2 * PI + (tri * PI) / 3 - spin * 0.7);
    const x = lerp(cos(p[0]), cos(p[1]), f), z = lerp(sin(p[0]), sin(p[1]), f);
    add(from[0] + x * 0.5 * size, 0.03, from[1] + z * 0.5 * size, 0.045 * size, lo);
  }
  if (t >= 1) return;
  for (let i = 0; i < 22; i++) {         // 光點繞著圈往光球吸過去
    const u = (t * 1.6 + rnd(i)) % 1, r = 0.75 * (1 - u), a = i * 2.4 + u * 5;
    add(hand[0] + cos(a) * r, lerp(0.1 + rnd(i + 50) * 0.8, hand[1], u), hand[2] + sin(a) * r, 0.05 * bump(u, 0, 1) * size, i % 3 ? mid : hi, { ry: a });
  }
  const orb = 0.17 * smooth(t);
  add(...hand, orb, hi, { ry: spin * 3, rx: spin * 2 });
  add(...hand, orb * 2, mid, { ry: -spin * 2, rx: spin, glass: true });
}

/** 中招的那一下往外噴的光點 */
function sparks(add, colors, at, t, n = 26, reach = 0.9) {
  if (t <= 0 || t >= 1) return;
  for (let i = 0; i < n; i++) {
    const a = rnd(i) * 2 * PI, up = rnd(i + 99) * 1.6 - 0.5, r = reach * (0.4 + rnd(i + 7) * 0.6) * (1 - (1 - t) ** 2);
    add(at[0] + cos(a) * r, max(0.04, at[1] + up * r), at[2] + sin(a) * r, 0.08 * (1 - t), colors[i % colors.length], { ry: a + t * 6, rx: t * 5 });
  }
}

/* ─── 每種咒語。c：{ from, to, hand, d, dist, colors, fly: 飛到哪（0 到 1）, hit: 中招後（0 到 1，還沒中是 -1）, fade: 剩多少（1 到 0）, ms } ─── */

const DRAW = {
  // 三顆星星，各繞各的路，拖著尾巴
  p(add, { hand, to, d, colors: [hi, mid, lo], fly, hit, fade, ms }) {
    if (fly < 1) {
      const paths = [[-0.9, 0.1], [0.9, 0.1], [0, 1]];
      paths.forEach(([side, up], k) => {
        for (let i = 0; i < 12; i++) {
          const u = span(fly, k * 0.09, 0.82 + k * 0.09) - i * 0.035;
          if (u <= 0 || u >= 1) continue;
          const arc = sin(PI * u), s = 0.15 * (1 - i / 12);
          const p = [lerp(hand[0], to[0], u) - d[1] * side * arc, lerp(hand[1], CHEST, u) + up * arc, lerp(hand[2], to[1], u) + d[0] * side * arc];
          add(...p, s, i ? (i % 2 ? mid : lo) : hi, { ry: ms / 60 + i, rx: ms / 80 });
          if (!i) {                      // 星星的四個角
            for (let q = 0; q < 4; q++) add(p[0] + cos(q * PI / 2 + ms / 70) * 0.13, p[1] + sin(q * PI / 2 + ms / 70) * 0.13, p[2], 0.07, mid);
            add(...p, 0.32, mid, { glass: true });
          }
        }
      });
    }
    if (hit >= 0) sparks(add, [hi, mid, lo], [to[0], CHEST, to[1]], 0.05 + hit * 0.7 + (1 - fade) * 0.25, 36, 1.3);
  },

  // 火球；中招後一柱火焰往上竄
  n(add, { hand, to, colors, fly, hit, fade, ms }) {
    const [hi, mid, lo] = colors;
    if (fly > 0 && fly < 1) {
      const at = u => [lerp(hand[0], to[0], u), lerp(hand[1], CHEST, u) + 0.35 * sin(PI * u), lerp(hand[2], to[1], u)];
      const head = at(fly);
      for (let i = 0; i < 26; i++) {     // 一團滾動的火
        const a = rnd(i) * 2 * PI + ms / 90, b = rnd(i + 31) * PI, r = 0.17;
        add(head[0] + cos(a) * sin(b) * r, head[1] + cos(b) * r, head[2] + sin(a) * sin(b) * r, 0.13, colors[i % 3], { ry: a, rx: b });
      }
      add(...head, 0.62, mid, { ry: ms / 100, glass: true });
      for (let i = 1; i < 34; i++) {     // 火尾巴，越後面越小、越紅
        const u = fly - i * 0.013;
        if (u <= 0) break;
        const p = at(u), w = 0.1 * (i / 34 + 0.4);
        add(p[0] + (rnd(i) - 0.5) * 2 * w, p[1] + (rnd(i + 9) - 0.5) * 2 * w + i * 0.004, p[2] + (rnd(i + 17) - 0.5) * 2 * w, 0.14 * (1 - i / 34), i < 8 ? hi : i < 20 ? mid : lo, { ry: i });
      }
    }
    if (hit < 0) return;
    sparks(add, colors, [to[0], CHEST, to[1]], hit * 1.8, 30, 1.2);
    const grow = smooth(span(hit, 0, 0.25)) * fade;
    for (let i = 0; i < 90; i++) {
      const u = (ms / 480 + rnd(i)) % 1, a = rnd(i + 200) * 2 * PI + u * 2.5, r = lerp(0.46, 0.08, u) * (0.75 + 0.35 * rnd(i + 5));
      add(to[0] + cos(a) * r, 0.05 + u * 1.7 * grow, to[1] + sin(a) * r, 0.17 * (1 - u * 0.8) * grow, u < 0.25 ? hi : u < 0.6 ? mid : lo, { ry: a, rx: u * 3 });
    }
  },

  // 先在對方頭上聚烏雲，雷劈下來好幾次，每次的形狀都不一樣
  b(add, { hand, to, colors: [hi, mid, lo], fly, hit, fade, ms }) {
    const cloud = smooth(span(fly, 0.05, 0.6)) * fade, top = 1.95;
    for (let i = 0; i < 26 && cloud > 0; i++) {
      const a = rnd(i) * 2 * PI + ms / 1400, r = 0.62 * Math.sqrt(rnd(i + 3)) * (2 - cloud);
      add(to[0] + cos(a) * r, top + (rnd(i + 8) - 0.4) * 0.28, to[1] + sin(a) * r, (0.2 + 0.16 * rnd(i + 2)) * cloud, [0x3d4263, 0x565c85, 0x2b2e48][i % 3], { ry: a });
    }
    if (fly > 0 && fly < 0.7) {          // 咒語先射到雲裡
      for (let i = 0; i < 14; i++) {
        const u = span(fly, 0, 0.6) - i * 0.03;
        if (u > 0 && u < 1) add(lerp(hand[0], to[0], u), lerp(hand[1], top, u) + 0.4 * sin(PI * u), lerp(hand[2], to[1], u), 0.11 * (1 - i / 14), i ? mid : hi, { ry: i });
      }
    }
    if (hit < 0 || hit > 0.8 || fade < 1) return;
    const strike = floor(ms / 65);
    if (strike % 3 === 2) return;        // 一閃一閃
    const bolt = (seed, x0, y0, z0, x1, y1, z1, n, size) => {
      let prev = [x0, y0, z0];
      for (let k = 1; k <= n; k++) {
        const u = k / n, j = k < n ? 0.3 : 0;
        const next = [lerp(x0, x1, u) + (rnd(seed + k) - 0.5) * j, lerp(y0, y1, u), lerp(z0, z1, u) + (rnd(seed + k + 40) - 0.5) * j];
        for (let q = 0; q < 5; q++) {
          const p = prev.map((v, i) => lerp(v, next[i], q / 5));
          add(...p, size, hi);
          add(...p, size * 2.4, mid, { glass: true });
        }
        prev = next;
      }
    };
    bolt(strike * 13, to[0], top, to[1], to[0], 0.05, to[1], 8, 0.075);
    for (let k = 0; k < 3; k++) {        // 沿著地上爬開的電
      const a = rnd(strike * 5 + k) * 2 * PI;
      bolt(strike * 7 + k * 100, to[0], 0.06, to[1], to[0] + cos(a) * 0.75, 0.06, to[1] + sin(a) * 0.75, 3, 0.045);
    }
    sparks(add, [hi, mid, lo], [to[0], CHEST, to[1]], hit * 1.25, 24, 0.9);
  },

  // 石柱沿路一根一根冒出來又縮回去，最後一叢大的
  r(add, { from, to, d, dist, colors, fly, hit, fade, ms }) {
    const n = max(3, Math.round(dist * 4));
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n, along = lerp(0.35, max(0.4, dist - 0.4), u), after = hit >= 0 ? 1 + hit * 1.6 : fly;
      const h = bump(after, u * 0.85, u * 0.85 + 0.55) * 0.42;
      if (h <= 0.01) continue;
      const side = (rnd(i) - 0.5) * 0.35;
      const x = from[0] + d[0] * along - d[1] * side, z = from[1] + d[1] * along + d[0] * side;
      add(x, h / 2, z, [0.17, h, 0.17], colors[i % 3], { ry: rnd(i + 4) * 3, rz: (rnd(i + 6) - 0.5) * 0.5 });
      for (let q = 0; q < 2; q++) add(x + (rnd(i * 3 + q) - 0.5) * 0.5, h * (1 + q * 0.5), z + (rnd(i * 5 + q) - 0.5) * 0.5, 0.06, colors[(i + q) % 3], { ry: ms / 90 });
    }
    if (hit < 0) return;
    const up = smooth(span(hit, 0, 0.14)) * (1 - 0.45 * smooth(span(hit, 0.45, 0.9))) * fade;
    for (let i = 0; i < 13; i++) {
      const a = i * 2.4, r = 0.12 * Math.sqrt(i), h = (1.05 - r * 1.3) * up;
      if (h > 0.01) add(to[0] + cos(a) * r, h / 2, to[1] + sin(a) * r, [0.19, h, 0.19], colors[i % 3], { ry: a, rz: -cos(a) * r * 0.6, rx: sin(a) * r * 0.6 });
    }
    sparks(add, colors, [to[0], 0.15, to[1]], hit * 1.5, 34, 1.2);
  },

  // 一道冰光，中招後冰從腳往上長
  q(add, { hand, to, colors: [hi, mid, lo], fly, hit, fade, ms }) {
    const reach = smooth(span(fly, 0, 0.95)), gone = hit < 0 ? 0 : span(hit, 0.3, 0.5);
    if (fly > 0 && gone < 1) {
      const end = [to[0], CHEST, to[1]], len = hypot(...hand.map((v, i) => end[i] - v)), n = min(64, Math.ceil(len / 0.09));
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n;
        if (u > reach || u < gone) continue;
        const p = hand.map((v, j) => lerp(v, end[j], u)), a = u * len * 7 - ms / 45;
        add(...p, 0.085, hi, { ry: a });
        add(...p, 0.2, mid, { ry: a, glass: true });
        add(p[0] + cos(a) * 0.13, p[1] + sin(a) * 0.13, p[2], 0.05, i % 2 ? mid : lo, { ry: a });   // 繞著光線轉的雪花
      }
    }
    if (hit < 0) return;
    const ice = smooth(span(hit, 0.02, 0.6)) * (fade < 1 ? 0 : 1);
    if (ice > 0) {
      add(to[0], 0.62 * ice, to[1], [1, 1.24 * ice, 0.8], mid, { glass: true });
      for (let i = 0; i < 16; i++) {     // 冰塊外面的冰刺
        const a = (i / 16) * 2 * PI, h = (0.25 + 0.5 * rnd(i)) * smooth(span(hit, 0.05 + 0.3 * rnd(i + 3), 0.6));
        if (h > 0.01) add(to[0] + cos(a) * 0.5, h / 2, to[1] + sin(a) * 0.44, [0.11, h, 0.11], i % 3 ? mid : hi, { ry: a, rz: -cos(a) * 0.35, rx: sin(a) * 0.35 });
      }
    }
    for (let i = 0; i < 24; i++) {       // 雪花慢慢飄
      const u = (ms / 1100 + rnd(i)) % 1, a = rnd(i + 60) * 2 * PI + u;
      add(to[0] + cos(a) * 0.8, 1.7 * (1 - u), to[1] + sin(a) * 0.8, 0.05 * bump(u, 0, 1) * fade * smooth(span(hit, 0, 0.3)), hi, { ry: a, rx: u * 4 });
    }
  },

  // 金色的帶子繞過去，對方腳下、頭上各開一個門
  k(add, { hand, to, colors: [hi, mid, lo], fly, hit, fade, ms }) {
    if (fly > 0 && fly < 1) {
      for (let i = 0; i < 60; i++) {
        const u = smooth(fly) * 1.25 - i * 0.008, a = u * 14 + (i % 2) * PI;
        if (u <= 0 || u >= 1) continue;
        const r = 0.2 * sin(PI * u);
        add(lerp(hand[0], to[0], u) + cos(a) * r, lerp(hand[1], CHEST, u) + sin(a) * r, lerp(hand[2], to[1], u) + cos(a) * r, 0.09 * (1 - i / 60), i % 3 ? mid : hi, { ry: a });
      }
    }
    const open = smooth(span(fly, 0.6, 1)) * fade;
    if (open <= 0) return;
    for (const [y, dir] of [[0.04, 1], [2.05, -1]]) {
      for (let ring = 0; ring < 3; ring++) {
        const n = 30 - ring * 8, r = (0.66 - ring * 0.19) * open;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 2 * PI + (dir * (ring % 2 ? -1 : 1) * ms) / (300 - ring * 60);
          add(to[0] + cos(a) * r, y, to[1] + sin(a) * r, (0.08 - ring * 0.012) * open, [mid, hi, lo][ring], { ry: -a });
        }
      }
    }
    if (hit < 0) return;
    for (let i = 0; i < 48; i++) {       // 往上捲的金光
      const u = (ms / 650 + rnd(i)) % 1, a = i * 2.4 + u * 7, r = lerp(0.6, 0.2, u);
      add(to[0] + cos(a) * r, 0.05 + u * 2, to[1] + sin(a) * r, 0.065 * bump(u, 0, 1) * fade, i % 3 ? mid : hi, { ry: a });
    }
    if (fade < 1) sparks(add, [hi, mid, lo], [to[0], 2.05, to[1]], 1 - fade, 40, 1);
  },
};

/**
 * 過場到 u 毫秒時，魔法長什麼樣子。from、to 是攻擊方、被吃的貓在哪（[x, z]）。
 * 回傳 { cubes: 實心的發光方塊, glass: 半透明的, light: { at, color, power } }；
 * 每個方塊是 { p: 中心 [x, y, z], s: [寬, 高, 深], r: [rx, ry, rz], color }
 */
export function spellAt(type, plan, u, from, to) {
  const { colors, light } = SPELLS[type];
  const { d, dist } = aimOf(from, to);
  const hand = [from[0] + d[0] * HAND.ahead, HAND.y, from[1] + d[1] * HAND.ahead];
  const cubes = [], glass = [];
  const add = (x, y, z, s, color, { rx = 0, ry = 0, rz = 0, glass: clear = false } = {}) => {
    const size = Array.isArray(s) ? s : [s, s, s], list = clear ? glass : cubes;
    if (min(...size) > 0.001 && list.length < MAX_CUBES) list.push({ p: [x, y, z], s: size, r: [rx, ry, rz], color });
  };
  const none = { cubes, glass, light: { at: hand, color: light, power: 0 } };
  if (u < plan.windup || u >= plan.fall + FADE_MS) return none;

  const ready = span(u, plan.windup, plan.cast), fly = span(u, plan.cast, plan.impact);
  const hit = u < plan.impact ? -1 : span(u, plan.impact, plan.fall), fade = 1 - span(u, plan.fall, plan.fall + FADE_MS);
  charge(add, colors, from, hand, ready, 1 - span(u, plan.impact, plan.impact + 200), u);
  if (u >= plan.cast) DRAW[type](add, { from, to, hand, d, dist, colors, fly, hit, fade, ms: u });

  // 光：蓄力時在光球，飛的時候跟著過去，中招時最亮，之後閃爍著暗下去
  const at = [lerp(hand[0], to[0], fly), lerp(hand[1], 0.9, fly), lerp(hand[2], to[1], fly)];
  const power = hit < 0 ? 0.5 * ready + 0.5 * fly : (1 + 1.4 * (1 - span(hit, 0, 0.35)) + 0.25 * sin(u / 28)) * fade;
  return { cubes, glass, light: { at, color: light, power } };
}

/* ─── 被吃的貓 ─── */

const STILL = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, s: 1, glow: 0, dark: 0 };

// t：中招後 0 到 1；d：從攻擊方往被吃的貓的方向；ms：過場的時間（發抖用）
const REACT = {
  p: (t, d) => ({                        // 往後飛、翻跟斗
    x: d[0] * 0.95 * t, z: d[1] * 0.95 * t, y: 3.4 * t * (1 - t) + 0.15 * t,
    rx: d[1] * 2.2 * PI * t, rz: -d[0] * 2.2 * PI * t, glow: 0.7 * (1 - t),
  }),
  n: (t, d, ms) => ({                    // 燒到跳腳，越來越焦
    y: 0.16 * abs(sin(t * 4 * PI)), rz: 0.14 * sin(ms / 32), ry: 0.5 * sin(t * 9), glow: 0.75 * bump(t, 0, 1), dark: 0.85 * smooth(span(t, 0.15, 0.9)),
  }),
  b: (t, d, ms) => ({                    // 電到離地、全身亂抖、一閃一閃
    x: 0.05 * sin(ms / 9), z: 0.05 * cos(ms / 11), y: 0.12 * bump(t, 0, 1), rz: 0.2 * sin(ms / 13),
    glow: floor(ms / 65) % 3 === 2 ? 0.15 : 0.95, dark: 0.5 * t,
  }),
  r: t => ({                             // 被石柱頂上天，轉一圈摔下來
    y: 6.4 * t * (1 - t), rz: 2 * PI * smooth(t), rx: 0.5 * sin(PI * t), ry: 2 * t,
  }),
  q: (t, d, ms) => {                     // 抖幾下就凍住，碎掉前冰塊震一下
    const frozen = smooth(span(t, 0, 0.55));
    return { rz: 0.1 * sin(ms / 18) * (1 - frozen) + 0.05 * sin(ms / 12) * span(t, 0.82, 1), glow: 0.6 * frozen };
  },
  k: t => ({                             // 飄起來，越轉越快、越轉越小
    y: 1.55 * smooth(t), ry: 7 * PI * t * t, rz: 0.25 * sin(t * 8) * (1 - t), s: max(0.02, 1 - smooth(span(t, 0.35, 1))), glow: 0.6 * t,
  }),
};

/**
 * 過場到 u 毫秒時，被 type 的咒語打中的貓什麼姿勢：x、y、z 挪幾格，rx、ry、rz 繞身體中間轉幾弧度，s 縮放，
 * glow 發出咒語顏色的光（0 到 1）、dark 變黑（0 到 1）。咒語飛過來的時候會怕得發抖
 */
export function victimPose(type, plan, u, from, to) {
  if (u < plan.cast) return { ...STILL };
  if (u < plan.impact) return { ...STILL, rz: 0.05 * sin(u / 16) * span(u, plan.cast, plan.impact) };
  return { ...STILL, ...REACT[type](span(u, plan.impact, plan.fall), aimOf(from, to).d, u) };
}
