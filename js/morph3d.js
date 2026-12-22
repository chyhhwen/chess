// 3D 升變：兵走到底線，腳下亮起魔法陣，一道光柱把牠托到半空中，越轉越快、越來越亮，
// 一閃之後變成新的棋子，撒著光點落下來。計時的棋用短版（brief）：原地變身，不動鏡頭。
// 吃子同時升變時，先播吃子過場（cine3d.js），落地之後接著變身。
//
// 這裡只算「第幾毫秒的時候，棋子在哪、有什麼方塊」，不碰 three.js，node --test 測得到（tests/morph3d.test.js）；畫由 board3d.js 做。
import { bump, clamp01, lerp, rnd, smooth, span } from './math3d.js';
import { bag, circle, sparks } from './cubes3d.js';
import { BRIEF_MS, CINE_IN, CINE_OUT } from './cine3d.js';

const { sin, cos, PI } = Math;

/** 飄多高 */
const HIGH = 0.95;
/** 變身前、後各轉幾圈 */
const TURNS = 2.5;
/** 光柱、光點的顏色：亮的、主要的、暗的 */
const COLORS = [0xffffff, 0xfff0a8, 0xffc94a];
/** 碰到地面之後的餘光多久散掉（毫秒） */
const GLOW_MS = 420;

/**
 * 時間表（從開始算的毫秒）：start 兵跳過來、land 落在底線、rise 光柱亮起來、swap 變身、down 新的棋子落地、
 * back 鏡頭開始飛回去、end 結束、skip 跳過時直接到哪裡。hop：兵跳過來要多久，已經在格子上（吃子升變）是 0
 */
export function morphPlan({ hop, brief = false }) {
  if (brief) {
    const swap = hop + (BRIEF_MS - 220) * 0.55, down = hop + BRIEF_MS - 220;
    return { start: 0, land: hop, rise: hop, swap, down, back: down, end: down, skip: down };
  }
  const start = hop ? 160 : 0, land = start + hop, rise = Math.max(land, CINE_IN - 100), swap = rise + 1050, down = swap + 700, back = down + 350;
  return { start, land, rise, swap, down, back, end: back + CINE_OUT, skip: down };
}

/** 到 u 毫秒時棋子的姿勢：y 飄多高、ry 轉了幾弧度、s 縮放、glow 多亮（0 到 1）、after 是不是已經變成新的棋子 */
export function morphPose(plan, u) {
  const up = span(u, plan.rise, plan.swap), out = span(u, plan.swap, plan.down);
  if (u < plan.swap) {
    return { after: false, y: HIGH * smooth(up), ry: TURNS * 2 * PI * up ** 2, s: 1 - 0.18 * up ** 3, glow: smooth(span(up, 0.15, 1)) };
  }
  return {
    after: true,
    y: HIGH * (1 - span(out, 0.45, 1) ** 2),
    ry: TURNS * 2 * PI * (2 - (1 - out) ** 2),       // 越轉越慢，剛好轉完整數圈
    s: lerp(0.55, 1, smooth(span(out, 0, 0.3))) + 0.22 * bump(out, 0.1, 0.55),
    glow: 1 - smooth(span(out, 0.05, 0.7)),
  };
}

/** 到 u 毫秒時的光柱、光點。at 是哪一格（[x, z]），colors 是新的棋子的顏色（落地時噴的火花） */
export function morphAt(plan, u, [x, z], colors) {
  const { cubes, glass, add } = bag();
  const up = span(u, plan.rise, plan.swap), out = span(u, plan.swap, plan.down), late = (u - plan.down) / GLOW_MS;
  const open = smooth(span(up, 0, 0.3)) * (1 - smooth(span(out, 0.55, 1)));
  circle(add, COLORS, [x, z], smooth(span(up, 0, 0.25)) * (1 - span(late, 0, 1)), u / 300);

  if (open > 0) {
    const h = 3.4 * smooth(span(up, 0, 0.45));       // 光柱：外面寬、裡面窄，兩層疊起來中間比較亮
    add(x, h / 2, z, [0.98 * open, h, 0.98 * open], COLORS[1], { glass: true, ry: PI / 4 });
    add(x, h / 2, z, [0.6 * open, h, 0.6 * open], COLORS[0], { glass: true, ry: u / 500 });
    for (let i = 0; i < 64; i++) {                   // 繞著光柱往上竄的光點，越來越快
      const t = (u / lerp(1100, 520, up) + rnd(i)) % 1, a = i * 2.4 + t * 5 + u / 600, r = 0.5 + 0.16 * sin(i);
      add(x + cos(a) * r, 0.05 + t * 2.6, z + sin(a) * r, [0.04, 0.05 + 0.2 * up, 0.04].map(v => v * bump(t, 0, 1) * open), COLORS[i % 3], { ry: a });
    }
  }
  if (u >= plan.swap) {
    const boom = span(out, 0, 0.6);                  // 變身的那一下：一團白光和往外射的光芒
    const y = HIGH + 0.5, flash = 1.9 * bump(boom, 0, 0.7);
    add(x, y, z, flash, COLORS[0], { glass: true, ry: u / 200, rx: u / 300 });
    add(x, y, z, flash * 0.6, COLORS[1], { glass: true, ry: -u / 200, rz: u / 300 });
    for (let i = 0; i < 40 && boom < 1; i++) {
      const a = i * 2.4, tilt = (rnd(i) - 0.5) * PI * 0.9, r = 0.35 + 1.6 * smooth(boom) * (0.6 + 0.4 * rnd(i + 9));
      const len = 0.42 * (1 - boom);
      add(x + cos(a) * cos(tilt) * r, y + sin(tilt) * r, z + sin(a) * cos(tilt) * r, [len, 0.05 * (1 - boom), 0.05 * (1 - boom)], i % 2 ? COLORS[1] : colors[1], { ry: -a, rz: tilt });
    }
    for (let i = 0; i < 40; i++) {                   // 慢慢飄下來的光點
      const t = span(u, plan.swap + rnd(i) * 250, plan.down + 300), a = rnd(i + 20) * 2 * PI + t * 2, r = 0.25 + 0.7 * rnd(i + 40);
      if (t > 0 && t < 1) add(x + cos(a) * r, (y + 0.8) * (1 - t) + 0.05, z + sin(a) * r, 0.06 * bump(t, 0, 1), i % 2 ? COLORS[0] : colors[i % 3], { ry: a, rx: t * 6 });
    }
  }
  if (late > 0) {                                    // 落地：貼著地面往外推的一圈光
    sparks(add, [...colors, COLORS[0]], [x, 0.12, z], late, 40, 1.4);
    for (let i = 0; i < 26 && late < 1; i++) {
      const a = (i / 26) * 2 * PI, r = 0.45 + 0.9 * clamp01(late);
      add(x + cos(a) * r, 0.05, z + sin(a) * r, 0.09 * (1 - late), i % 2 ? COLORS[1] : colors[1], { ry: -a });
    }
  }
  const power = 0.9 * open * (0.3 + 0.7 * up) + 2.2 * bump(out, 0, 0.5) + 0.8 * (late > 0 ? Math.max(0, 1 - late) : 0);
  return { cubes, glass, light: { at: [x, HIGH + 0.3, z], color: COLORS[1], power } };
}
