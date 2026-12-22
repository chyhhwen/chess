// 3D 棋盤：點到棋子時做的動作、被拿起來時的掙扎（照預告片「棋子，全都是貓」那段，一種棋子一個）。
// 這裡只算「第幾 % 的時候每個部位在哪」，不碰 three.js，node --test 測得到（tests/act3d.test.js）；畫由 board3d.js 做。
//
// - 士兵：剛學會走路，左右搖著跳兩下      - 騎士：看到就撲，蹲一下往前撲再跳回來
// - 主教：兩隻前腳輪流磨爪，掉木屑        - 城堡：貓躲進紙箱，再探出頭左右看
// - 皇后：愛漂亮，轉一圈、歪頭、撒彩帶    - 國王：什麼都不做，只有皇冠彈起來掉回頭上
//
// 單位：位移是像素（跟 pieces/cats.js 一樣，y 往上），角度是弧度。開頭和結尾都是原本的姿勢，才不會跳一下。
import { bump, clamp01, hold, smooth, span } from './math3d.js';
import { CAST_AT } from './cine3d.js';

/**
 * 每種棋子拆成幾個會各自動的部位：layers 是 PIECES_3D 的第幾層，pivot 是轉動、縮放的中心 [x, y]。
 * 狗的嘴巴、耳朵和裝飾是多出來的圖層，排在這些後面，自己寫了跟著哪個部位動（見 partLayers）
 */
export const ACT_PARTS = {
  p: { all: { layers: [0], pivot: [0.5, 0] } },
  n: { all: { layers: [0, 1, 2, 3], pivot: [0.5, 0] }, pawL: { layers: [4], pivot: [-2.5, 11] }, pawR: { layers: [5], pivot: [3.5, 11] } },
  b: { still: { layers: [0, 1], pivot: [0, 0] }, pawUp: { layers: [2], pivot: [2, 15] }, pawDown: { layers: [3], pivot: [2, 10] } },
  r: { still: { layers: [0, 2], pivot: [0, 0] }, cat: { layers: [1], pivot: [0.5, 13] } },
  q: { body: { layers: [0], pivot: [0.5, 0] }, head: { layers: [1, 2], pivot: [0.5, 14] } },
  k: { body: { layers: [0], pivot: [0.5, 0] }, head: { layers: [1], pivot: [0.5, 14] }, crown: { layers: [2], pivot: [0.5, 21] } },
};

/** 部位 name 是 layers 的第幾層：ACT_PARTS 列的，加上第四個設定 { part } 寫了跟著它動的 */
export const partLayers = (type, name, layers) => layers.flatMap((layer, i) => (ACT_PARTS[type][name].layers.includes(i) || layer[3]?.part === name ? [i] : []));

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
      parts: { pawL: { z: 3 * out }, pawR: { z: 3 * out } },   // 撲出去時前腳伸得更長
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

// 被拿起來（拖曳中）：s 是拿起來幾秒，一直重複到放開。身體拉長一點，整隻的左右甩由 board3d.js 照手的速度算
const HELD = {
  p: s => ({ whole: { rz: 0.16 * sin(11 * s), ry: 0.25 * sin(5.5 * s), ...squash(-0.07 - 0.04 * sin(11 * s)) } }),          // 扭來扭去
  n: s => ({ whole: { rx: 0.15 * sin(6.5 * s), ...squash(-0.04) }, parts: { pawL: { y: 2 * sin(13 * s), z: 2 * Math.cos(13 * s) }, pawR: { y: -2 * sin(13 * s), z: -2 * Math.cos(13 * s) } } }),   // 前腳在空中一直划
  b: s => ({ whole: { rz: 0.05 * sin(7 * s) }, parts: { pawUp: { y: 2.5 * sin(16 * s) }, pawDown: { y: -2.5 * sin(16 * s) } } }),   // 抱著柱子猛抓
  r: s => ({ whole: { rz: 0.05 * sin(9 * s) }, parts: { cat: { y: 2 + 1.2 * sin(6 * s), ry: 0.6 * sin(4 * s) } } }),        // 箱子晃，貓探出來東張西望
  q: s => ({ whole: { ry: 0.3 * sin(4 * s), ...squash(-0.05) }, parts: { head: { rz: 0.18 * sin(6 * s) } } }),              // 優雅地搖頭
  k: s => ({ whole: squash(-0.05 - 0.02 * sin(8 * s)), parts: { head: { rz: 0.08 * sin(4 * s) }, crown: { y: 3 * Math.abs(sin(8 * s)), rz: 0.08 * sin(4 * s) } } }),   // 皇冠一直跳
};
/** 剛拿起來時，從原本的姿勢花幾秒變成掙扎的姿勢 */
const HELD_IN = 0.2;

/** 棋子 type 被拿起來 s 秒時的姿勢，格式跟 actPose 一樣 */
export function heldPose(type, s) {
  const { whole, parts = {} } = HELD[type](s);
  const k = smooth(span(s, 0, HELD_IN));
  const mix = p => Object.fromEntries(Object.entries(REST).map(([f, v]) => [f, v + ((p?.[f] ?? v) - v) * k]));
  return fullPose(type, { whole: mix(whole), parts: Object.fromEntries(Object.keys(parts).map(n => [n, mix(parts[n])])), shut: s % 2 > 1.85 });
}

/** 棋子 type 的動作在 t（0 到 1）時的姿勢：{ whole, parts: { 部位: … }, shut: 有沒有閉眼 } */
export const actPose = (type, t) => fullPose(type, POSES[type](t));

/** 沒寫到的部位、數值補成原本的姿勢 */
export function fullPose(type, { whole, parts = {}, shut = false }) {
  return {
    whole: { ...REST, ...whole },
    parts: Object.fromEntries(Object.keys(ACT_PARTS[type]).map(k => [k, { ...REST, ...parts[k] }])),
    shut,
  };
}

// 吃子過場（cine3d.js）裡，攻擊方施法的動作：一種棋子一個，開頭、結尾都是原本的姿勢。
// 做到 60%（CAST_AT）時咒語飛出去（spell3d.js），之後是收尾
// - 士兵：壓低身體扭屁股蓄力，放的時候彈起來    - 騎士：往後仰、前腳在空中划，蓄力
// - 主教：舉起爪子，用力往下一揮                - 城堡：貓縮進紙箱，箱子轟隆隆地震動地面
// - 皇后：優雅地轉一圈，歪頭瞇眼                - 國王：皇冠彈起來，重重踩一下地

/** 施法的動作多久（毫秒） */
export const ATTACK_MS = { p: 850, n: 900, b: 900, r: 950, q: 900, k: 950 };

const ATTACKS = {
  p(t) {
    const low = hold(t, 0, 0.25, 0.5, 0.62);
    return { whole: { y: 6 * bump(t, 0.55, 0.95), rx: -0.12 * low, rz: 0.15 * sin(8 * PI * t) * bump(t, 0.1, 0.6), ...squash(0.2 * low) } };
  },
  n(t) {
    const rear = hold(t, 0.1, 0.4, 0.8, 1), paddle = 2 * sin(10 * PI * t) * rear;
    return {
      whole: { rx: -0.35 * rear, y: 3 * bump(t, 0.1, 0.85) },
      parts: { pawL: { y: 4 * rear, z: paddle }, pawR: { y: 4 * rear, z: -paddle } },
    };
  },
  b(t) {
    const swipe = bump(t, 0.55, 0.85);
    return {
      whole: { rz: 0.08 * bump(t, 0.5, 0.9) },
      parts: { pawUp: { y: 5 * hold(t, 0.05, 0.35, 0.55, 0.7), rz: -0.6 * swipe }, pawDown: { y: -2 * swipe } },
      shut: t > 0.55 && t < 0.78,
    };
  },
  r(t) {
    const down = hold(t, 0, 0.15, 0.85, 1), shake = bump(t, 0.1, 1);
    return {
      whole: { rz: 0.1 * sin(14 * PI * t) * shake, y: 2 * Math.abs(sin(7 * PI * t)) * shake },
      parts: { cat: { sx: 1 - 0.45 * Math.min(1, down * 2.5), y: -9 * down } },
    };
  },
  q(t) {
    return {
      whole: { ry: 2 * PI * smooth(span(t, 0, 0.6)), y: 3 * bump(t, 0, 0.6) },
      parts: { head: { rz: 0.25 * hold(t, 0.6, 0.7, 0.9, 1) } },
      shut: t > 0.62 && t < 0.85,
    };
  },
  k(t) {
    const stomp = bump(t, 0.6, 0.8);
    return {
      whole: squash(0.2 * stomp),
      parts: { head: squash(0.12 * stomp), crown: { y: 10 * bump(t, 0, 0.55), ry: 2 * PI * smooth(span(t, 0, 0.55)) } },
      shut: t > 0.6 && t < 0.8,
    };
  },
};

/** 棋子 type 施法到 t（0 到 1）時的姿勢，格式跟 actPose 一樣 */
export const attackPose = (type, t) => fullPose(type, ATTACKS[type](t));

/** 往前傾 u 弧度（whole 的欄位）：主教是側身，臉朝 +x */
export const lean = (type, u) => (type === 'b' ? { rz: -u } : { rx: u });

/**
 * 過場到 u 毫秒時，攻擊方施法的姿勢（plan 是 cine3d.js 的 cinePlan）。
 * 魔法對轟時停在咒語飛出去的那一刻，整隻往前頂、一直發抖，推過去之後才收尾
 */
export function castPose(type, plan, u) {
  const t = (Math.min(u, plan.cast) - plan.windup + Math.max(0, u - plan.push)) / plan.act;
  const pose = attackPose(type, clamp01(t));
  if (!plan.clash) return pose;
  const strain = hold(u, plan.cast, plan.cast + 150, plan.push, plan.impact);
  const push = lean(type, 0.24 * strain), shake = 0.045 * sin(u / 13) * strain;
  pose.whole.rx += push.rx ?? shake;
  pose.whole.rz += push.rz ?? shake;
  return pose;
}

/** 三滴血：國王被將軍、少一顆心，痛得縮一下、甩甩頭（t 從 0 到 1） */
export const HURT_MS = 520;
export const hurtPose = (type, t) => fullPose(type, {
  whole: { x: 1.6 * sin(9 * PI * t) * (1 - t), y: 3 * bump(t, 0, 0.35), ...squash(0.16 * bump(t, 0, 0.4)) },
  parts: { head: { rz: 0.22 * sin(7 * PI * t) * (1 - t) }, crown: { y: 4 * bump(t, 0, 0.5) } },
  shut: t < 0.75,
});
