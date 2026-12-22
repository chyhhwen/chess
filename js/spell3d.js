// 3D 吃子過場的招式（像《哈利波特》的對決）：攻擊方留在原地出招，被吃的貓中了什麼招就有什麼反應。
// 每種棋子原本用哪一招在 look.js 的 DEFAULT_MOVES，玩家可以在大廳的「自定義」換成別招。
//
// - stars 星星連發（士兵）：三顆魔法星從左、右、上面繞過去，把對方打飛出去翻跟斗
// - fire 火球（騎士）：拖著火尾巴飛過去，對方被火柱包住、燒焦
// - thunder 落雷（主教）：對方頭上聚起烏雲，雷劈下來，全身發白亂抖
// - quake 地裂（城堡）：石柱一根接一根從地上冒出來，最後一叢把對方頂上天
// - ice 冰凍光線（皇后）：對方從腳開始結冰，凍成一整塊再碎掉
// - portal 黃金傳送門（國王）：對方飄起來越轉越快、越轉越小，被吸進頭上的門裡
// - claw 貓抓：一隻大貓掌飛過去，繞著對方連抓三下，留下三道爪痕
// - bone 丟骨頭：轉著圈的大骨頭敲在頭上彈開，對方頭上冒星星，暈倒
// - yarn 毛線球：毛線球滾過去，毛線把對方一圈一圈捆起來，轉得像陀螺
// - bark 汪汪音波：一圈一圈的聲波，把對方一路往後推
// - bubble 泡泡：一串泡泡合成一顆大的，把對方包起來飄上天，啵一聲破掉
// - fish 鹹魚巴掌：一條大魚左一巴掌、右一巴掌，第三下打飛出去
// - 同一種棋子互吃：魔法對轟（像哈利對佛地魔）。雙方飄到空中，對方也施法（綠色），兩道光在中間撞成一顆光球，
//   攻擊方差點被推倒，再一口氣推回去，把對方轟回地上，才中招
//
// 這裡只算「第幾毫秒的時候，哪裡有什麼方塊、被吃的貓什麼姿勢」，不碰 three.js，node --test 測得到（tests/spell3d.test.js）；
// 畫由 board3d.js 做，時間表是 cine3d.js 的 cinePlan。同樣的時間算出來永遠一樣（「隨機」也是算出來的），跳過、慢動作都不會亂。
// 位置的單位是格子（一格是 1，棋盤中心是 0），y 往上；顏色是 sRGB 的 0xrrggbb。
import { aimOf, bump, hold, lerp, mix, rnd, smooth, span } from './math3d.js';
import { MAX_CUBES, bag, circle, glyph, sparks } from './cubes3d.js';
import { CLASH_LIFT, clashSpots } from './cine3d.js';

const { sin, cos, PI, hypot, min, max, abs, floor, sqrt, atan2 } = Math;

/** 鹹魚三個巴掌各在中招後的什麼時候（0 到 1）；貓抓三下，SWIPES 是整段反應有幾下那麼長 */
const SLAPS = [0, 0.32, 0.64];
const SWIPES = 3.2;

/**
 * 每一招：
 * - fly：飛到對方身上要多久（毫秒），perSq 是每遠一格再加多少；react：中招之後到消失多久
 * - colors：亮的、主要的、暗的；light：照在旁邊棋子上的光
 * - shards：最後碎掉的方塊往哪個顏色偏（mix 是偏多少）
 * - beats：連續打好幾下的，每一下在反應的哪裡（0 到 1）；沒寫就是只有一開始那一下。打中的聲音每下播一次（hitTimes）
 */
export const SPELLS = {
  stars: { fly: 420, perSq: 45, react: 520, colors: [0xffffff, 0xff9ad5, 0xa56bff], light: 0xff9ad5, shards: { color: 0xff9ad5, mix: 0.25 } },
  fire: { fly: 380, perSq: 55, react: 700, colors: [0xfff2a8, 0xff8a1f, 0xd92b1c], light: 0xff7a1f, shards: { color: 0xff5a14, mix: 0.6 } },
  thunder: { fly: 560, perSq: 0, react: 520, colors: [0xffffff, 0xaed4ff, 0x5b7cff], light: 0xbfd8ff, shards: { color: 0xdfe9ff, mix: 0.45 } },
  quake: { fly: 380, perSq: 70, react: 760, colors: [0xc9b89a, 0x94826a, 0x655747], light: 0xffb35c, shards: { color: 0x94826a, mix: 0.3 } },
  ice: { fly: 420, perSq: 35, react: 780, colors: [0xffffff, 0x9be8ff, 0x3fa9f5], light: 0x7fdcff, shards: { color: 0xa8ecff, mix: 0.75 } },
  portal: { fly: 460, perSq: 35, react: 900, colors: [0xfff7cf, 0xffd24a, 0xe09a1a], light: 0xffd24a, shards: { color: 0xffd24a, mix: 1 } },
  claw: { fly: 380, perSq: 40, react: 780, colors: [0xffe9ea, 0xff3b4e, 0xa8122c], light: 0xff5a66, shards: { color: 0xff3b4e, mix: 0.2 }, beats: [0, 1, 2].map(k => k / SWIPES) },
  bone: { fly: 480, perSq: 50, react: 860, colors: [0xffffff, 0xfff1cf, 0xd9bd86], light: 0xffc566, shards: { color: 0xfff1cf, mix: 0.15 } },
  yarn: { fly: 480, perSq: 60, react: 860, colors: [0xffd6ec, 0xff5fb0, 0xb3247a], light: 0xff7fc0, shards: { color: 0xff5fb0, mix: 0.55 } },
  bark: { fly: 420, perSq: 30, react: 680, colors: [0xeafffb, 0x45dcc4, 0x12897c], light: 0x6ff0dc, shards: { color: 0x45dcc4, mix: 0.25 }, beats: [0, 0.2, 0.4, 0.6] },
  bubble: { fly: 520, perSq: 45, react: 900, colors: [0xffffff, 0xa9ecff, 0xe7a6ff], light: 0x8fdcff, shards: { color: 0xc4ecff, mix: 0.6 } },
  fish: { fly: 460, perSq: 40, react: 900, colors: [0xf3fbff, 0x8fb8d0, 0x47687f], light: 0x7cc4f0, shards: { color: 0x8fb8d0, mix: 0.2 }, beats: SLAPS },
};

/** 對轟時光束的顏色：攻擊方用自己那一招的（地裂是石頭色、鹹魚是灰的，不像光，換掉），對方一律用綠的 */
const BEAMS = { quake: [0xfff0c4, 0xffb35c, 0xc9742a], fish: [0xf3fbff, 0x5cc8ff, 0x2577c9] };
const RIVAL = [0xeaffd6, 0x5dff6f, 0x16a53f];

/** 這一招飛到 dist 格外要多久（毫秒） */
export const flyMs = (move, dist) => SPELLS[move].fly + SPELLS[move].perSq * dist;

/** 打中的聲音在過場的第幾毫秒播（動畫時間）。慢動作、短版的時候反應的長度不一樣，不能寫死在音效裡 */
export const hitTimes = (move, plan) => (SPELLS[move].beats ?? [0]).map(t => plan.impact + (plan.fall - plan.impact) * t);

/** 施法的光球在哪：頭上偏前面，從背後也看得到；對轟時從胸前射出去 */
const HAND = { ahead: 0.32, y: 1.3, clash: 0.82 };
/** 打在對方身體的哪個高度 */
const CHEST = 0.5;

/* ─── 蓄力：腳下（base 那麼高）的魔法陣、往光球聚過去的光點 ─── */

function charge(add, colors, from, hand, t, fade, ms, base = 0) {
  const size = smooth(span(t, 0, 0.35)) * fade, spin = ms / 420, [hi, mid] = colors;
  if (size <= 0) return;
  circle(add, colors, from, size, spin, base + 0.03);
  if (t >= 1) return;
  for (let i = 0; i < 22; i++) {         // 光點繞著圈往光球吸過去
    const u = (t * 1.6 + rnd(i)) % 1, r = 0.75 * (1 - u), a = i * 2.4 + u * 5;
    add(hand[0] + cos(a) * r, lerp(base + 0.1 + rnd(i + 50) * 0.8, hand[1], u), hand[2] + sin(a) * r, 0.05 * bump(u, 0, 1) * size, i % 3 ? mid : hi, { ry: a });
  }
  const orb = 0.17 * smooth(t);
  add(...hand, orb, hi, { ry: spin * 3, rx: spin * 2 });
  add(...hand, orb * 2, mid, { ry: -spin * 2, rx: spin, glass: true });
}

/* ─── 拿來丟、拿來打的東西 ─── */

/**
 * 一整個一起轉的東西：中心在 c，長的那邊朝著 d，在 d 和「上」的平面裡轉 spin 弧度（鏡頭在旁邊，剛好看到整個）。
 * 回傳的函式用自己的座標加方塊：a 沿著長邊、b 往上、w 往旁邊
 */
function rigid(add, c, d, spin, size = 1) {
  const ry = atan2(-d[1], d[0]), co = cos(spin), si = sin(spin);
  return (a, b, w, s, color, more = {}) => {
    const x = (a * co - b * si) * size, y = (a * si + b * co) * size, side = w * size;
    add(c[0] + d[0] * x - d[1] * side, c[1] + y, c[2] + d[1] * x + d[0] * side, (Array.isArray(s) ? s : [s, s, s]).map(v => v * size), color, { ry, rz: spin, ...more });
  };
}

function bone(add, c, d, spin, size, [hi, mid, lo]) {
  const put = rigid(add, c, d, spin, size);
  put(0, 0, 0, [0.5, 0.13, 0.13], mid);
  for (const end of [-1, 1]) for (const side of [-1, 1]) put(end * 0.27, side * 0.085, 0, 0.18, side > 0 ? hi : mid);
  put(0, -0.075, 0, [0.4, 0.03, 0.1], lo);
}

/** 頭在 +a 那邊；wag 是尾巴甩幾弧度 */
function fishBody(add, c, d, spin, size, [hi, mid, lo], wag = 0) {
  const put = rigid(add, c, d, spin, size);
  [[-0.3, 0.13], [-0.18, 0.24], [-0.04, 0.32], [0.1, 0.34], [0.24, 0.28], [0.35, 0.18]].forEach(([a, h], i) => {
    const sway = i < 2 ? sin(wag) * 0.08 * (2 - i) : 0;
    put(a, 0, sway, [0.15, h, 0.16], mid);
    put(a, -h * 0.34, sway, [0.14, h * 0.36, 0.17], hi);
    put(a, h * 0.42, sway, [0.14, h * 0.2, 0.17], lo);
  });
  for (const side of [-1, 1]) {
    put(-0.43, side * 0.11, sin(wag) * 0.2, [0.14, 0.17, 0.07], lo);     // 尾鰭
    put(0.27, 0.05, side * 0.09, [0.075, 0.075, 0.02], 0x20242e);        // 眼睛
    put(0.255, 0.065, side * 0.1, [0.03, 0.03, 0.02], 0xffffff);
  }
  put(0.02, 0.22, 0, [0.2, 0.1, 0.05], lo);                              // 背鰭
}

/** 泡泡帶著對方飄多高 */
const floatUp = t => 1.05 * smooth(t);

/* ─── 每一招。c：{ from, to, hand, d, dist, colors, fly: 飛到哪（0 到 1）, hit: 中招後（0 到 1，還沒中是 -1）, fade: 剩多少（1 到 0）, ms } ─── */

const DRAW = {
  // 三顆星星，各繞各的路，拖著尾巴
  stars(add, { hand, to, d, colors: [hi, mid, lo], fly, hit, fade, ms }) {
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
  fire(add, { hand, to, colors, fly, hit, fade, ms }) {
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
  thunder(add, { hand, to, colors: [hi, mid, lo], fly, hit, fade, ms }) {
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
  quake(add, { from, to, d, dist, colors, fly, hit, fade, ms }) {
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
  ice(add, { hand, to, colors: [hi, mid, lo], fly, hit, fade, ms }) {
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
  portal(add, { hand, to, colors: [hi, mid, lo], fly, hit, fade, ms }) {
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

  // 大貓掌：飛過去，繞著對方由上往下抓三下（一下順時針、一下逆時針），後面拖著三道爪痕
  claw(add, { hand, to, d, colors: [hi, mid, lo], fly, hit, fade, ms }) {
    const paw = (c, dir, size) => {      // 手掌、分開的四根腳趾、伸出來的爪子；兩面都畫粉紅色的肉球，鏡頭在後面也認得出來
      const put = rigid(add, c, dir, 0, size);
      put(0, -0.05, 0, [0.16, 0.26, 0.34], mid);
      put(0, -0.22, 0, [0.14, 0.12, 0.22], lo);                       // 手腕
      for (const side of [-1, 1]) put(side * 0.08, -0.07, 0, [0.03, 0.14, 0.18], hi);
      for (let i = 0; i < 4; i++) {
        const w = (i - 1.5) * 0.125, up = 0.2 - abs(i - 1.5) * 0.05;
        put(0.02, up, w, [0.15, 0.17, 0.095], mid);
        for (const side of [-1, 1]) put(0.02 + side * 0.075, up, w, [0.03, 0.07, 0.055], hi);
        put(0.1, up + 0.11, w, [0.13, 0.05, 0.04], 0xffffff);
      }
    };
    const start = atan2(-d[1], -d[0]);   // 從攻擊方這一側開始抓
    const at = (k, u, row = 0) => {
      const a = start + (k % 2 ? -1 : 1) * (u * 3.6 - 0.5);
      return [to[0] + cos(a) * 0.62, 1.3 - 1.05 * u + row * 0.25, to[1] + sin(a) * 0.62];
    };
    if (hit < 0) {
      const goal = at(0, 0), u = smooth(fly);
      paw([lerp(hand[0], goal[0], u), lerp(hand[1], goal[1], u) + 0.35 * sin(PI * u), lerp(hand[2], goal[2], u)], d, lerp(0.6, 1.6, u));
      for (let i = 1; i < 12; i++) {
        const v = u - i * 0.04;
        if (v > 0) add(lerp(hand[0], goal[0], v), lerp(hand[1], goal[1], v) + 0.35 * sin(PI * v), lerp(hand[2], goal[2], v), 0.12 * (1 - i / 12), i % 2 ? mid : lo, { ry: i });
      }
      return;
    }
    for (let k = 0; k < 3; k++) {
      const u = min(1, hit * SWIPES - k), old = max(0, hit * SWIPES - k - 1);
      if (u <= 0 || old >= 1.6) continue;
      const w = (1 - old / 1.6) * fade;
      for (let row = -1; row <= 1; row++) {
        for (let i = 0; i < 28; i++) {
          const v = i / 28;
          if (v > u) break;
          const s = 0.085 * sin(PI * lerp(0.08, 1, v)) * w;  // 兩頭尖尖的
          add(...at(k, v, row), s, i % 4 ? mid : hi, { ry: -v * 4 });
        }
      }
      if (u < 1) {
        const p = at(k, u), q = at(k, u + 0.03), len = hypot(q[0] - p[0], q[2] - p[2]) || 1;
        paw(p, [(q[0] - p[0]) / len, (q[2] - p[2]) / len], 1.6);
      }
      sparks(add, [hi, mid, lo], [to[0], 0.7, to[1]], u * 0.9, 12, 0.9);
    }
    if (fade < 1) sparks(add, [hi, mid, lo], [to[0], CHEST, to[1]], 1 - fade, 30, 1.2);
  },

  // 骨頭轉著圈畫一個大弧線，叩一聲敲在頭上彈開，頭上冒一圈星星
  bone(add, { hand, to, d, colors, fly, hit, fade, ms }) {
    const [hi, mid] = colors, spin = -ms / 62;
    if (hit < 0) {
      const at = u => [lerp(hand[0], to[0] - d[0] * 0.12, u), lerp(hand[1], 1.2, u) + 0.5 * sin(PI * u), lerp(hand[2], to[1] - d[1] * 0.12, u)];   // 再高就飛出畫面了
      bone(add, at(fly), d, spin, lerp(0.7, 1.35, smooth(fly)), colors);
      for (let i = 1; i < 16; i++) {     // 甩出來的殘影
        const u = fly - i * 0.02;
        if (u <= 0) break;
        const p = at(u), a = spin + i * 0.36, r = 0.3 * (1 - i / 16);
        for (const side of [-1, 1]) add(p[0] + d[0] * cos(a) * r * side, p[1] + sin(a) * r * side, p[2] + d[1] * cos(a) * r * side, 0.11 * (1 - i / 16), side > 0 ? hi : mid, { ry: a, glass: i > 4 });
      }
      return;
    }
    const off = span(hit, 0, 0.62);
    if (off < 1) bone(add, [to[0] - d[0] * (0.12 + 0.95 * off), 1.25 + 2.5 * off * (1 - off) - 1.05 * off * off, to[1] - d[1] * (0.12 + 0.95 * off)], d, spin * 0.6, 1.35 * (1 - off * 0.5), colors);
    sparks(add, [0xffffff, 0xffe27a, 0xffb347], [to[0], 1.2, to[1]], hit * 2.6, 26, 0.9);
    const dizzy = smooth(span(hit, 0.08, 0.25)) * fade;
    for (let i = 0; i < 5; i++) {        // 頭上轉圈的星星：中間一塊加四個角
      const a = (i / 5) * 2 * PI + ms / 210, p = [to[0] + cos(a) * 0.46, 1.32 + 0.06 * sin(ms / 120 + i * 2), to[1] + sin(a) * 0.46];
      add(...p, 0.095 * dizzy, 0xffe27a, { ry: a });
      for (let q = 0; q < 4; q++) add(p[0] + cos(q * PI / 2 + ms / 160) * 0.08 * dizzy * -d[0], p[1] + sin(q * PI / 2 + ms / 160) * 0.08 * dizzy, p[2] + cos(q * PI / 2 + ms / 160) * 0.08 * dizzy * -d[1], 0.05 * dizzy, 0xffc93c, { ry: a });
    }
    if (fade < 1) sparks(add, [0xffffff, 0xffe27a, mid], [to[0], 0.5, to[1]], 1 - fade, 30, 1);
  },

  // 毛線球沿著地上滾過去，線一路拉在後面；中招後線從腳往上一圈一圈捆
  yarn(add, { hand, from, to, d, dist, colors: [hi, mid, lo], fly, hit, fade, ms }) {
    const ball = (c, r, roll) => {
      for (let i = 0; i < 44; i++) {     // 球面上平均的點，滾的時候繞著旁邊那個軸轉
        const y = 1 - (2 * (i + 0.5)) / 44, w = sqrt(1 - y * y), a = i * 2.39996, u = cos(a) * w, v = y, side = sin(a) * w;
        const x = u * cos(roll) + v * sin(roll), up = v * cos(roll) - u * sin(roll);
        add(c[0] + (d[0] * x - d[1] * side) * r, c[1] + up * r, c[2] + (d[1] * x + d[0] * side) * r, r * 0.62, [mid, hi, mid, lo][i % 4], { ry: a, rz: roll });
      }
    };
    const thread = (reach, thin) => {    // 地上的線：從攻擊方腳邊彎彎曲曲拉過去
      const n = min(46, Math.ceil(dist * 9));
      for (let i = 0; i < n; i++) {
        const u = i / n;
        if (u > reach) break;
        const along = lerp(0.3, dist, u), side = 0.1 * sin(u * 16) * sin(PI * u);
        add(from[0] + d[0] * along - d[1] * side, 0.03, from[1] + d[1] * along + d[0] * side, [0.1 * thin, 0.045 * thin, 0.05 * thin], i % 3 ? mid : lo, { ry: atan2(-d[1], d[0]) });
      }
    };
    if (hit < 0) {
      const u = fly * fly * 0.35 + fly * 0.65, r = lerp(0.16, 0.33, u), drop = span(fly, 0, 0.18), along = lerp(0.32, dist - 0.3, u);
      ball([from[0] + d[0] * along, lerp(hand[1], r, drop * drop) + 0.1 * abs(sin(u * 9)) * (1 - u), from[1] + d[1] * along], r, along / r);
      if (drop >= 1) thread(u, 1);
      return;
    }
    thread(1, 1 - span(hit, 0, 0.35));
    const wrap = smooth(span(hit, 0, 0.7)), n = 150;
    for (let i = 0; i < n * wrap; i++) {
      const u = i / n, a = u * 30 + ms / 75, bulge = 0.4 + 0.16 * sin(PI * u) + (1 - fade) * 0.7;
      add(to[0] + cos(a) * bulge, 0.06 + u * 1.12, to[1] + sin(a) * bulge, [0.13 * fade, 0.065 * fade, 0.06 * fade], i % 7 === 0 ? hi : i % 3 ? mid : lo, { ry: -a - PI / 2 });
    }
    for (let i = 0; i < 12; i++) {       // 甩來甩去的線頭
      const a = wrap * 30 + ms / 75 - i * 0.13, r = 0.5 + i * 0.03;
      add(to[0] + cos(a) * r, 0.1 + wrap * 1.1 + 0.05 * sin(ms / 40 + i), to[1] + sin(a) * r, 0.06 * (1 - i / 16) * fade, mid, { ry: a });
    }
    if (fade < 1) sparks(add, [hi, mid, lo], [to[0], 0.6, to[1]], 1 - fade, 34, 1.2);
  },

  // 汪汪汪：一圈一圈往外擴的聲波（垂直於前進的方向），穿過對方的身體
  bark(add, { hand, to, d, colors: [hi, mid, lo], fly, hit, fade, ms }) {
    const ring = (along, r, s, k) => {
      const c = [lerp(hand[0], to[0], along), lerp(hand[1] - 0.25, 0.62, along), lerp(hand[2], to[1], along)];
      // 三圈一圈比一圈小、一圈比一圈前面，像一個碗：從旁邊看是「）」，從前面看是同心圓
      for (const [n, wide, ahead] of [[24, 1, 0], [18, 0.72, 0.24], [10, 0.36, 0.4]]) {
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 2 * PI, out = r * wide * (1 + 0.06 * sin(a * 6 + ms / 40 + k));   // 邊緣抖抖的
          const p = [c[0] - d[1] * cos(a) * out + d[0] * ahead * r, c[1] + sin(a) * out, c[2] + d[0] * cos(a) * out + d[1] * ahead * r];
          if (p[1] < 0.03) continue;
          add(...p, s * lerp(0.7, 1, wide), i % 3 ? mid : hi, { ry: atan2(-d[1], d[0]), rx: a });
          if (i % 3 === 0) add(...p, s * 2.1, k % 2 ? lo : mid, { ry: atan2(-d[1], d[0]), rx: a, glass: true });
        }
      }
    };
    const shout = bump(fly, -0.1, 0.5) + 0.8 * bump(fly, 0.4, 1);
    if (hit < 0) glyph(add, 'bang', [hand[0] - d[0] * 0.25, hand[1] + 0.42, hand[2] - d[1] * 0.25], 0.062 * min(1, shout * 1.4), atan2(-d[1], d[0]), { X: hi });
    for (let k = 0; k < 3; k++) {
      const u = span(fly, k * 0.17, 0.66 + k * 0.17);
      if (u > 0 && u < 1) ring(u * 0.95, lerp(0.1, 0.62, u), 0.085 * bump(u, -0.25, 1.1), k);
    }
    if (hit < 0) {
      for (let i = 0; i < 10; i++) add(hand[0] + d[0] * rnd(i) * 0.3, hand[1] - 0.25 + (rnd(i + 5) - 0.5) * 0.3, hand[2] + d[1] * rnd(i) * 0.3, 0.05 * (1 - fly * 0.7), i % 2 ? hi : mid, { ry: ms / 60 + i });
      return;
    }
    const per = 1 / hypot(to[0] - hand[0], to[1] - hand[2]);     // 一格是整段路的多少
    for (let k = 0; k < 4; k++) {
      const u = span(hit, k * 0.2, k * 0.2 + 0.42);
      if (u > 0 && u < 1) ring(1 + (lerp(-0.55, 1.05, u)) * per, lerp(0.6, 1, u), 0.1 * bump(u, -0.3, 1) * fade, k);
    }
    for (let i = 0; i < 30; i++) {       // 被風壓吹起來的灰塵，貼著地往後跑
      const u = (hit * 2.2 + rnd(i)) % 1, side = (rnd(i + 8) - 0.5) * 1.1, along = lerp(-0.4, 1.2, u);
      add(to[0] + d[0] * along - d[1] * side, 0.05 + 0.3 * rnd(i + 3) * u, to[1] + d[1] * along + d[0] * side, 0.075 * bump(u, 0, 1) * fade, i % 3 ? mid : hi, { ry: i + ms / 90 });
    }
  },

  // 一串泡泡飄過去，合成一顆大的包住對方往上飄
  bubble(add, { hand, to, d, colors: [hi, mid, lo], fly, hit, fade, ms }) {
    const drop = ([x, y, z], r, i) => {  // 小泡泡：半透明的方塊，角落一點反光
      add(x, y, z, r * 2, i % 2 ? mid : lo, { ry: ms / 400 + i, rx: ms / 520 + i, glass: true });
      add(x, y, z, r * 1.45, hi, { ry: -ms / 460 + i, rz: ms / 600 + i, glass: true });
      add(x - r * 0.45, y + r * 0.6, z + r * 0.45, r * 0.34, hi);
      add(x + r * 0.5, y - r * 0.5, z - r * 0.4, r * 0.2, i % 2 ? lo : mid);
    };
    if (hit < 0.35) {
      for (let i = 0; i < 16; i++) {
        const u = span(fly, i * 0.025, 0.6 + i * 0.026), after = hit < 0 ? 1 : 1 - span(hit, 0, 0.3);
        if (u <= 0 || after <= 0) continue;
        const wide = sin(PI * u) * 0.34, a = i * 2.4 + ms / 300;
        drop([lerp(hand[0], to[0], u) - d[1] * cos(a) * wide, lerp(hand[1], 0.6, u) + sin(a) * wide, lerp(hand[2], to[1], u) + d[0] * cos(a) * wide], (0.06 + 0.07 * rnd(i)) * min(1, u * 5) * after, i);
      }
    }
    if (hit < 0) return;
    const grow = smooth(span(hit, 0, 0.22)), r = 0.8 * grow * (1 + 0.03 * sin(ms / 70)), c = [to[0], 0.52 + floatUp(hit), to[1]];
    if (fade === 1) {
      for (let i = 0; i < 120; i++) {    // 大泡泡：球面上一片一片半透明的
        const y = 1 - (2 * (i + 0.5)) / 120, w = sqrt(1 - y * y), a = i * 2.39996 + ms / 900;
        const p = [c[0] + cos(a) * w * r, c[1] + y * r, c[2] + sin(a) * w * r];
        if (p[1] > 0.02) add(...p, 0.17 * grow, [mid, lo, hi, mid][(i + floor(ms / 160)) % 4], { ry: -a, rx: y, glass: true });
      }
      const face = [-d[1], d[0]];        // 兩面都有反光，鏡頭在哪一邊都看得到
      for (const s of [-1, 1]) for (const [along, up, size] of [[-0.42, 0.5, 0.13], [-0.28, 0.62, 0.1], [-0.52, 0.34, 0.08], [0.45, -0.42, 0.07]]) {
        const out = sqrt(max(0, 1 - along * along - up * up));
        add(c[0] + (d[0] * along + face[0] * out * s) * r, c[1] + up * r, c[2] + (d[1] * along + face[1] * out * s) * r, size * grow, hi, { ry: atan2(-d[1], d[0]) });
      }
      for (let i = 0; i < 12; i++) drop([to[0] + cos(i * 2.4) * (0.7 + 0.3 * rnd(i)), ((ms / 900 + rnd(i)) % 1) * 1.7, to[1] + sin(i * 2.4) * (0.7 + 0.3 * rnd(i))], 0.045 * bump((ms / 900 + rnd(i)) % 1, 0, 1), i);
    } else {                             // 啵！
      sparks(add, [hi, mid, lo], [to[0], c[1], to[1]], 1 - fade, 60, 1.25);
      for (let i = 0; i < 30; i++) {
        const a = (i / 30) * 2 * PI, out = 0.8 + (1 - fade) * 0.7;
        add(c[0] + d[0] * cos(a) * out, c[1] + sin(a) * out, c[2] + d[1] * cos(a) * out, 0.07 * fade, i % 2 ? hi : mid, { ry: a });
      }
    }
  },

  // 大魚游過去，尾巴那頭當握把，左右開弓三個巴掌
  fish(add, { hand, to, d, colors, fly, hit, fade, ms }) {
    const [hi, mid, lo] = colors, arrive = 0.72, size = 1.3;
    // 握在哪一邊（-1 攻擊方、1 對面）、舉起來多少：swing(t) 的 t 是中招後 0 到 1，負的是還沒打到
    const pose = (side, up) => {
      const low = lerp(-0.12, 1.15, up), angle = lerp(low, PI - low, (side + 1) / 2);   // 舉到 65 度就好，再直頭就跑到畫面外面
      const pivot = [to[0] + d[0] * side * 0.85, 0.95 + 0.2 * up, to[1] + d[1] * side * 0.85];
      return { c: [pivot[0] + d[0] * cos(angle) * 0.45 * size, pivot[1] + sin(angle) * 0.45 * size, pivot[2] + d[1] * cos(angle) * 0.45 * size], angle };
    };
    if (hit < 0) {
      const ready = pose(-1, 1), swim = smooth(span(fly, 0, arrive));
      if (fly < arrive) {                // 游過去，越游越大，快到的時候頭往上翹
        const c = [0, 1, 2].map(i => lerp(hand[i], ready.c[i], swim)), side = 0.25 * sin(swim * 9) * (1 - swim);
        fishBody(add, [c[0] - d[1] * side, c[1] + 0.12 * sin(swim * 7), c[2] + d[0] * side], d, ready.angle * smooth(span(swim, 0.5, 1)) + 0.2 * sin(swim * 12) * (1 - swim), lerp(0.55, size, swim), colors, ms / 45);
      } else {
        const p = pose(-1, 1 - span(fly, arrive, 1) ** 2);
        fishBody(add, p.c, d, p.angle, size, colors, ms / 45);
      }
      for (let i = 0; i < 18; i++) {     // 甩出來的水滴
        const u = (ms / 420 + rnd(i)) % 1, back = swim - 0.05 - u * 0.25;
        if (back > 0) add(lerp(hand[0], ready.c[0], back) - d[1] * (rnd(i + 4) - 0.5) * 0.5, lerp(hand[1], ready.c[1], back) + (rnd(i + 9) - 0.5) * 0.4 - u * u * 0.6, lerp(hand[2], ready.c[2], back) + d[0] * (rnd(i + 4) - 0.5) * 0.5, 0.065 * (1 - u), i % 3 ? 0x9fdcff : 0xffffff, { ry: i });
      }
      return;
    }
    const k = SLAPS.findLastIndex(t => hit >= t), next = SLAPS[k + 1];
    let side = k % 2 ? 1 : -1, up = 0;
    if (next !== undefined) {            // 打完停一下，翻到另一邊舉起來，再打下去
      const t = span(hit, SLAPS[k] + 0.05, next);
      up = t < 0.75 ? smooth(span(t, 0, 0.5)) : 1 - span(t, 0.75, 1) ** 2;
      side *= 1 - 2 * smooth(span(t, 0.15, 0.75));
    } else up = smooth(span(hit, 0.8, 1)) * 0.6;
    const p = pose(side, up);
    if (fade > 0.05) fishBody(add, p.c, d, p.angle, size * (fade < 1 ? fade : 1), colors, ms / 45);
    SLAPS.forEach((t, i) => {            // 啪！一圈水花
      const u = span(hit, t, t + 0.3), from = [to[0] + d[0] * (i % 2 ? 0.25 : -0.25), 0.95, to[1] + d[1] * (i % 2 ? 0.25 : -0.25)];
      sparks(add, [0xffffff, 0x9fdcff, mid], from, u, i === 2 ? 40 : 24, i === 2 ? 1.4 : 1);
      if (u > 0 && u < 0.5) for (let q = 0; q < 8; q++) add(from[0] + d[0] * cos(q * PI / 4) * (0.2 + u), from[1] + sin(q * PI / 4) * (0.2 + u), from[2] + d[1] * cos(q * PI / 4) * (0.2 + u), [0.2 * (1 - u * 2), 0.06, 0.06], q % 2 ? hi : 0xffe27a, { ry: atan2(-d[1], d[0]), rz: q * PI / 4 });
    });
    if (fade < 1) sparks(add, [hi, mid, lo], [to[0] + d[0] * 0.7, 0.9, to[1] + d[1] * 0.7], 1 - fade, 30, 1.1);
  },
};

/* ─── 魔法對轟 ─── */

/** 兩道光撞在哪裡：0 在攻擊方手上、1 打到對方。先被推回來，再慢慢推過去，最後一口氣推到底 */
function frontAt(plan, u) {
  const t = span(u, ...plan.clash);
  const wrestle = 0.5 - 0.21 * bump(t, 0.04, 0.66) + 0.14 * smooth(span(t, 0.6, 1)) + 0.012 * sin(u / 21) * bump(t, 0, 1);
  return lerp(wrestle, 1, smooth(span(u, plan.push, lerp(plan.push, plan.impact, 0.45))));
}

/**
 * 對轟到 u 毫秒時，雙方在哪裡（[x, y, z]，腳底）：先飄到空中面對面，攻擊方一直飄著，對方最後被轟回自己那格
 */
export function clashAt(plan, u, from, to) {
  const { d } = aimOf(from, to), spots = clashSpots(from, to);
  const up = smooth(span(u, 120, plan.windup + 160)), bob = 0.05 * sin(u / 190) * up;
  const front = u < plan.cast ? 0.5 : frontAt(plan, u), shove = (front - 0.5) * 0.5 * hold(u, plan.cast, plan.clash[0], plan.impact, plan.fall);
  const a = mix(from, spots.a, up), b = mix(to, spots.b, up), down = span(u, lerp(plan.push, plan.impact, 0.4), plan.impact) ** 2;
  return {
    a: [a[0] + d[0] * shove, CLASH_LIFT * up + bob, a[1] + d[1] * shove],
    b: [lerp(b[0] + d[0] * shove, to[0], down), (CLASH_LIFT * up - bob) * (1 - down), lerp(b[1] + d[1] * shove, to[1], down)],
    front,
  };
}

/** 一道抖來抖去的光束，外面繞著一圈小方塊 */
function beam(add, [hi, mid, lo], from, to, ms, seed) {
  const len = hypot(...from.map((v, i) => to[i] - v)), n = max(1, Math.ceil(len / 0.085)), { d } = aimOf([from[0], from[2]], [to[0], to[2]]);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, w = 0.06 * sin(PI * u), a = u * len * 8 - ms / 34 + seed;
    const p = mix(from, to, u), y = p[1] + w * sin(u * 13 - ms / 27 + seed), out = w * sin(u * 17 + ms / 31 + seed);
    const at = r => [p[0] - d[1] * (out + r * cos(a)), y + r * sin(a), p[2] + d[0] * (out + r * cos(a))];
    add(...at(0), 0.1, hi, { ry: a, rx: a });
    add(...at(0), 0.25, mid, { ry: a * 0.5, glass: true });
    if (i % 2) add(...at(0.17), 0.055, i % 4 === 1 ? mid : lo, { ry: a });
  }
}

/** 蓄力（雙方都有魔法陣）、兩道光撞在一起的光球和噴出來的火花 */
function clash(add, plan, u, from, to, colors) {
  const { d } = aimOf(from, to), { a, b, front } = clashAt(plan, u, from, to);
  const hand = ([x, y, z], dir) => [x + d[0] * HAND.ahead * dir, y + HAND.clash, z + d[1] * HAND.ahead * dir];
  const mine = hand(a, 1), theirs = hand(b, -1), ready = span(u, plan.windup, plan.cast);
  charge(add, colors, [a[0], a[2]], mine, ready, 1 - span(u, plan.fall, plan.hop), u, a[1]);
  charge(add, RIVAL, [b[0], b[2]], theirs, ready, 1 - span(u, plan.push, plan.push + 120), -u, b[1]);
  if (u < plan.cast) return { at: mix(mine, theirs, 0.5), power: 0.4 * ready };
  if (u >= plan.impact) return null;

  const [meet] = plan.clash, reach = smooth(span(u, plan.cast, meet)), broke = span(u, plan.push, plan.impact);
  const ball = mix(mine, theirs, front);
  beam(add, colors, mine, mix(mine, ball, reach), u, 0);
  if (broke < 0.45) beam(add, RIVAL, theirs, mix(theirs, ball, reach), u, 2);
  if (reach < 1) return { at: ball, power: 0.6 };

  const pulse = 1 + 0.18 * sin(u / 24) + 0.9 * broke, all = [...colors, ...RIVAL];
  for (let i = 0; i < 3; i++) add(...ball, 0.27 * pulse, i % 2 ? RIVAL[0] : colors[0], { ry: u / 70 + i, rx: u / 90 + i * 2, rz: i });
  add(...ball, 0.66 * pulse, colors[1], { ry: u / 110, rx: u / 80, glass: true });
  add(...ball, 0.52 * pulse, RIVAL[1], { ry: -u / 90, rz: u / 100, glass: true });
  for (let i = 0; i < 54; i++) {         // 往四面八方噴的火花，會往下掉
    const life = (u / 380 + rnd(i)) % 1, k = i * 7 + floor(u / 380 + rnd(i)) * 31, s = rnd(k) * 2 * PI, speed = 0.55 + 0.9 * rnd(k + 1);
    const side = cos(s) * speed * life, along = (rnd(k + 2) - 0.5) * 0.9 * life;
    add(ball[0] - d[1] * side + d[0] * along, ball[1] + sin(s) * speed * life - 0.55 * life * life, ball[2] + d[0] * side + d[1] * along, 0.09 * (1 - life), all[k % 6], { ry: s, rx: life * 8 });
  }
  const ring = (u / 330) % 1;            // 一圈一圈往外推的震波（垂直於光束）
  for (let i = 0; i < 22; i++) {
    const s = (i / 22) * 2 * PI, r = 0.2 + ring * 0.85;
    add(ball[0] - d[1] * cos(s) * r, ball[1] + sin(s) * r, ball[2] + d[0] * cos(s) * r, 0.07 * (1 - ring), i % 2 ? RIVAL[1] : colors[1], { ry: s });
  }
  return { at: ball, power: 1.5 + 0.5 * sin(u / 24) };
}

/**
 * 過場到 u 毫秒時，move 這一招長什麼樣子。from、to 是攻擊方、被吃的貓在哪（[x, z]）。
 * 回傳 { cubes: 實心的發光方塊, glass: 半透明的, light: { at, color, power } }（方塊的格式見 cubes3d.js）
 */
export function spellAt(move, plan, u, from, to) {
  const { colors, light } = SPELLS[move];
  const { d, dist } = aimOf(from, to);
  const start = plan.clash ? clashAt(plan, u, from, to).a : [from[0], 0, from[1]];   // 對轟時攻擊方飄在空中
  const hand = [start[0] + d[0] * HAND.ahead, start[1] + (plan.clash ? HAND.clash : HAND.y), start[2] + d[1] * HAND.ahead];
  const { cubes, glass, add } = bag(plan.clash ? MAX_CUBES * 2 : MAX_CUBES);   // 對轟是兩份魔法
  if (u < plan.windup || u >= plan.fall + plan.fade) return { cubes, glass, light: { at: hand, color: light, power: 0 } };

  const ready = span(u, plan.windup, plan.cast), fly = span(u, plan.push, plan.impact);
  const hit = u < plan.impact ? -1 : span(u, plan.impact, plan.fall), fade = 1 - span(u, plan.fall, plan.fall + plan.fade);
  if (plan.clash) {
    const glow = clash(add, plan, u, from, to, BEAMS[move] ?? colors);
    if (glow) return { cubes, glass, light: { color: floor(u / 70) % 2 ? RIVAL[1] : light, ...glow } };
  } else {
    charge(add, colors, from, hand, ready, 1 - span(u, plan.impact, plan.impact + 200), u);
  }
  if (u >= plan.push) DRAW[move](add, { from, to, hand, d, dist, colors, fly, hit, fade, ms: u });

  // 光：蓄力時在光球，飛的時候跟著過去，中招時最亮，之後閃爍著暗下去
  const at = [lerp(hand[0], to[0], fly), lerp(hand[1], 0.9, fly), lerp(hand[2], to[1], fly)];
  const power = hit < 0 ? 0.5 * ready + 0.5 * fly : (1 + 1.4 * (1 - span(hit, 0, 0.35)) + 0.25 * sin(u / 28)) * fade;
  return { cubes, glass, light: { at, color: light, power } };
}

/* ─── 被吃的貓 ─── */

const STILL = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, s: 1, glow: 0, dark: 0 };

// t：中招後 0 到 1；d：從攻擊方往被吃的貓的方向；ms：過場的時間（發抖用）。rx、rz 是照棋盤的方向歪
/** 往遠離攻擊方的方向倒 a 弧度 */
const away = (d, a) => ({ rx: d[1] * a, rz: -d[0] * a });
/** 被音波推了多遠（0 到 1）：四波，每一波推一下 */
const pushed = t => {
  const k = min(3, floor(t * 4));
  return (k + smooth(min(1, (t * 4 - k) * 1.6))) / 4;
};
const REACT = {
  stars: (t, d) => ({                        // 往後飛、翻跟斗
    x: d[0] * 0.95 * t, z: d[1] * 0.95 * t, y: 3.4 * t * (1 - t) + 0.15 * t,
    rx: d[1] * 2.2 * PI * t, rz: -d[0] * 2.2 * PI * t, glow: 0.7 * (1 - t),
  }),
  fire: (t, d, ms) => ({                    // 燒到跳腳，越來越焦
    y: 0.16 * abs(sin(t * 4 * PI)), rz: 0.14 * sin(ms / 32), ry: 0.5 * sin(t * 9), glow: 0.75 * bump(t, 0, 1), dark: 0.85 * smooth(span(t, 0.15, 0.9)),
  }),
  thunder: (t, d, ms) => ({                    // 電到離地、全身亂抖、一閃一閃
    x: 0.05 * sin(ms / 9), z: 0.05 * cos(ms / 11), y: 0.12 * bump(t, 0, 1), rz: 0.2 * sin(ms / 13),
    glow: floor(ms / 65) % 3 === 2 ? 0.15 : 0.95, dark: 0.5 * t,
  }),
  quake: t => ({                             // 被石柱頂上天，轉一圈摔下來
    y: 6.4 * t * (1 - t), rz: 2 * PI * smooth(t), rx: 0.5 * sin(PI * t), ry: 2 * t,
  }),
  ice: (t, d, ms) => {                     // 抖幾下就凍住，碎掉前冰塊震一下
    const frozen = smooth(span(t, 0, 0.55));
    return { rz: 0.1 * sin(ms / 18) * (1 - frozen) + 0.05 * sin(ms / 12) * span(t, 0.82, 1), glow: 0.6 * frozen };
  },
  portal: t => ({                             // 飄起來，越轉越快、越轉越小
    y: 1.55 * smooth(t), ry: 7 * PI * t * t, rz: 0.25 * sin(t * 8) * (1 - t), s: max(0.02, 1 - smooth(span(t, 0.35, 1))), glow: 0.6 * t,
  }),
  claw: (t, d) => {                      // 每抓一下就被扯得轉一次，最後一下轉一整圈
    const k = min(2, floor(t * SWIPES)), u = min(1, t * SWIPES - k), turn = [0, 1.1, -0.9, 2 * PI + 0.6];
    return { ry: lerp(turn[k], turn[k + 1], smooth(span(u, 0, 0.7))), ...away(d, (k % 2 ? -0.35 : 0.4) * bump(u, 0, 0.8)), y: 0.16 * bump(u, 0, 0.6), glow: 0.75 * bump(u, 0, 0.7) };
  },
  bone: (t, d) => ({                     // 頭上叩一下，暈得搖來搖去，往後倒
    ...away(d, 0.5 * bump(t, 0, 0.26) + 1.5 * span(t, 0.8, 1) ** 2), ry: 0.5 * sin(t * 11) * hold(t, 0.15, 0.3, 0.75, 0.9),
    y: 0.05 * abs(sin(t * 15)) * hold(t, 0.15, 0.3, 0.75, 0.85) - 0.18 * span(t, 0.8, 1) ** 2, s: 1 - 0.16 * bump(t, 0, 0.14), glow: 0.5 * bump(t, 0, 0.12),
  }),
  yarn: (t, d, ms) => ({                 // 捆起來轉得像陀螺，越轉越快
    ry: 9 * PI * t ** 1.6, rz: 0.14 * sin(ms / 45) * smooth(t), rx: 0.14 * cos(ms / 45) * smooth(t), y: 0.12 * smooth(t), s: 1 - 0.12 * smooth(t),
  }),
  bark: (t, d, ms) => ({                 // 一波一波往後推，身體越來越往後仰
    x: d[0] * 0.8 * pushed(t), z: d[1] * 0.8 * pushed(t), y: 0.1 * bump(t, 0, 1), ...away(d, 0.75 * smooth(t) + 0.08 * sin(ms / 13)), ry: 0.08 * sin(ms / 17), glow: 0.35 * abs(sin(t * 5 * PI)) * (1 - t),
  }),
  bubble: t => ({                        // 在泡泡裡慢慢翻、往上飄
    y: floatUp(t), ry: 1.3 * PI * t, rx: 0.35 * sin(t * 7), rz: 0.4 * sin(t * 5.5), s: 1 - 0.14 * smooth(span(t, 0, 0.3)), glow: 0.25 * smooth(t),
  }),
  fish: (t, d) => {                      // 往後歪、往前歪，第三下打飛出去
    const [, second, last] = SLAPS, f = span(t, last, 1);
    return {
      ...away(d, 0.75 * bump(t, 0, second) - 0.75 * bump(t, second, last) + 3 * PI * f), ry: 0.9 * bump(t, 0, second) - 0.9 * bump(t, second, last),
      x: d[0] * 1.15 * f, z: d[1] * 1.15 * f, y: 2.6 * f * (1 - f) + 0.1 * f, glow: 0.7 * max(bump(t, -0.06, 0.1), bump(t, second - 0.03, second + 0.12), bump(t, last - 0.03, last + 0.14)),
    };
  },
};

/**
 * 過場到 u 毫秒時，中了 move 這一招的貓什麼姿勢：x、y、z 挪幾格，rx、ry、rz 繞身體中間轉幾弧度，s 縮放，
 * glow 發出咒語顏色的光（0 到 1）、dark 變黑（0 到 1）。咒語飛過來的時候會怕得發抖
 */
export function victimPose(move, plan, u, from, to) {
  const { d } = aimOf(from, to);
  if (u >= plan.impact) return { ...STILL, ...REACT[move](span(u, plan.impact, plan.fall), d, u) };
  if (plan.clash) {                      // 飄在空中往前頂，最後往後仰著摔下去
    const { b } = clashAt(plan, u, from, to), push = 0.24 * hold(u, plan.cast, plan.cast + 150, plan.push, plan.push + 60) - 0.7 * bump(u, plan.push, plan.impact);
    const shake = 0.045 * sin(u / 12) * hold(u, plan.cast, plan.cast + 150, plan.push, plan.impact);
    return { ...STILL, x: b[0] - to[0], y: b[1], z: b[2] - to[1], rx: -d[1] * push + shake * d[0], rz: d[0] * push + shake * d[1], glow: bump(u, plan.push, plan.impact) };
  }
  if (u < plan.cast) return { ...STILL };
  return { ...STILL, rz: 0.05 * sin(u / 16) * span(u, plan.cast, plan.impact) };
}
