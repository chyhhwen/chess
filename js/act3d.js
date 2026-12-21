// 3D 棋盤：點到棋子時做的動作（照預告片「棋子，全都是貓」那段，一種棋子一個）。
// 這裡只算「第幾 % 的時候每個部位在哪」，不碰 three.js，node --test 測得到（tests/act3d.test.js）；畫由 board3d.js 做。
//
// - 士兵：剛學會走路，左右搖著跳兩下      - 騎士：看到就撲，蹲一下往前撲再跳回來
// - 主教：兩隻前腳輪流磨爪，掉木屑        - 城堡：貓躲進紙箱，再探出頭左右看
// - 皇后：愛漂亮，轉一圈、歪頭、撒彩帶    - 國王：什麼都不做，只有皇冠彈起來掉回頭上
//
// 單位：位移是像素（跟 pieces/cats.js 一樣，y 往上），角度是弧度。開頭和結尾都是原本的姿勢，才不會跳一下。

/** 每種棋子拆成幾個會各自動的部位：layers 是 PIECES_3D 的第幾層，pivot 是轉動、縮放的中心 [x, y] */
export const ACT_PARTS = {
  p: { all: { layers: [0], pivot: [0.5, 0] } },
  n: { all: { layers: [0], pivot: [0.5, 0] } },
  b: { still: { layers: [0, 1], pivot: [0, 0] }, pawUp: { layers: [2], pivot: [2, 15] }, pawDown: { layers: [3], pivot: [2, 10] } },
  r: { still: { layers: [0, 2], pivot: [0, 0] }, cat: { layers: [1], pivot: [0.5, 13] } },
  q: { body: { layers: [0], pivot: [0.5, 0] }, head: { layers: [1, 2], pivot: [0.5, 14] } },
  k: { body: { layers: [0], pivot: [0.5, 0] }, head: { layers: [1], pivot: [0.5, 14] }, crown: { layers: [2], pivot: [0.5, 21] } },
};

/** 動作多久（毫秒） */
export const ACT_MS = { p: 900, n: 850, b: 1200, r: 1500, q: 1400, k: 1100 };

/** 什麼時候撒碎片：at 是第幾 %（0 到 1）、from 從哪裡（像素 [x, y]）、n 幾塊、colors 調色盤代號 */
export const ACT_BITS = {
  p: [], n: [], r: [],
  b: [0.2, 0.4, 0.6, 0.8].map(at => ({ at, from: [10, 14], n: 5, colors: ['Ts', 'Tr', 'Sl'] })),
  q: [{ at: 0.1, from: [0.5, 24], n: 14, colors: ['Rb', 'Rl', 'Al'] }, { at: 0.45, from: [0.5, 24], n: 14, colors: ['Rb', 'Rl', 'Al'] }],
  k: [{ at: 0.6, from: [0.5, 25], n: 18, colors: ['Au', 'Al', 'Ad'] }],
};

const { sin, PI } = Math;
/** t 在 a 到 b 之間走了多少（0 到 1，外面夾住） */
const span = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const smooth = u => u * u * (3 - 2 * u);
/** 在 a 到 b 之間鼓起來一次：0 → 1 → 0 */
const bump = (t, a, b) => sin(PI * span(t, a, b));
/** a 到 b 慢慢變 1，停住，c 到 d 慢慢變回 0 */
const hold = (t, a, b, c, d) => smooth(span(t, a, b)) * (1 - smooth(span(t, c, d)));
/** 壓扁：u 是壓多扁 */
const squash = u => ({ sx: 1 + u * 0.6, sy: 1 - u });

const POSES = {
  p(t) {
    const hop = Math.abs(sin(2 * PI * t));
    return { whole: { y: 7 * hop, rz: 0.2 * sin(2 * PI * t), ...squash(0.14 * bump(t, 0.44, 0.56)) }, shut: t > 0.44 && t < 0.58 };
  },
  n(t) {
    const out = bump(t, 0.2, 0.6), back = bump(t, 0.68, 0.95);
    return {
      whole: {
        y: 11 * out + 4 * back,
        z: 8 * hold(t, 0.2, 0.55, 0.68, 0.95),
        rx: -0.15 * bump(t, 0, 0.25) + 0.4 * bump(t, 0.2, 0.65),
        ...squash(0.25 * bump(t, 0, 0.22) + 0.18 * bump(t, 0.58, 0.7)),
      },
    };
  },
  b(t) {
    const s = 2.5 * sin(8 * PI * t) * bump(t, 0, 1);
    return { parts: { pawUp: { y: s }, pawDown: { y: -s } }, shut: t > 0.45 && t < 0.75 };
  },
  r(t) {
    const down = hold(t, 0, 0.14, 0.3, 0.42);
    return {
      // 躲下去時縮小一點，臉才不會從箱子前面穿出來
      parts: { cat: { sx: 1 - 0.45 * Math.min(1, down * 2.5), y: -9 * down + 3 * bump(t, 0.36, 0.52), ry: 0.5 * (bump(t, 0.52, 0.7) - bump(t, 0.7, 0.9)) } },
      shut: t > 0.88 && t < 0.97,
    };
  },
  q(t) {
    return {
      whole: { ry: 2 * PI * smooth(span(t, 0, 0.5)), y: 2 * bump(t, 0, 0.5) },
      parts: { head: { rz: -0.22 * hold(t, 0.5, 0.62, 0.86, 1) } },
      shut: t > 0.68 && t < 0.8,
    };
  },
  k(t) {
    const hit = bump(t, 0.58, 0.78);
    return {
      parts: { head: squash(0.16 * hit), crown: { y: 13 * bump(t, 0, 0.6) - 1.2 * hit, ry: 2 * PI * smooth(span(t, 0, 0.58)) } },
      shut: t > 0.58 && t < 0.76,
    };
  },
};

const REST = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1 };

/** 棋子 type 的動作在 t（0 到 1）時的姿勢：{ whole, parts: { 部位: … }, shut: 有沒有閉眼 } */
export function actPose(type, t) {
  const { whole, parts = {}, shut = false } = POSES[type](t);
  return {
    whole: { ...REST, ...whole },
    parts: Object.fromEntries(Object.keys(ACT_PARTS[type]).map(k => [k, { ...REST, ...parts[k] }])),
    shut,
  };
}
