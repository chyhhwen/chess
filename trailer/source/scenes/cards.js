// 「棋子，現在也可以是狗。」和六張狗狗的角色卡（版面跟第一支的貓咪角色卡一樣）
import { bag } from '../../../js/cubes3d.js';
import { Cubes, Pet, all, puff, wag } from '../props.js';
import { NIGHT, PLAIN, act, bump, caption, clamp01, ease, hop, idle, jolt, layer, path, plus, rnd, set, slam, smooth, span, spring, studioLight } from '../kit.js';
import { arena } from './battle.js';

const { sin, cos, PI, floor, max, min } = Math;

/* ─── 棋子，現在也可以是狗。2 秒 ─── */

/** 貓變成狗的那一波，從第幾秒開始、多久掃完 */
export const SWAP = [1, 0.62];

export function swap(engine) {
  const { world, put, air } = arena(engine, 5);
  const spots = [...'pppppppp'].map((type, i) => [type, i - 3.5, 0]).concat([...'rnbqkbnr'].map((type, i) => [type, i - 3.5, -1.15]));
  const pets = spots.map(([type, x, z], i) => ({ x, z, i, when: SWAP[0] + SWAP[1] * (x + 3.5) / 7 + (z < 0 ? 0.06 : 0), cat: put(new Pet(engine, PLAIN.cat.w, type)), dog: put(new Pet(engine, PLAIN.dog.w, type)), turn: type === 'b' ? 0.75 : type === 'n' ? 0.35 : 0 }));
  const smoke = pets.map(({ x, z, i }) => puff([x, 0.25, z], ['#ffffff', '#e6dcff', '#ffd954', '#cdb8ff'], { n: 16, seed: i * 7, speed: 1.3, up: 2.2, size: 0.06, life: 0.6 }));
  const cloud = put(new Cubes(engine, 700, { lit: true, self: 0.25, rough: 0.9 }));

  return {
    world,
    update(t) {
      air.update(t + 3);
      for (const { x, z, i, when, cat, dog, turn } of pets) {
        const h = hop(t, when - 0.13, { ms: 0.34, h: 8, squash: 0.24 }), changed = t >= when, pet = changed ? dog : cat;
        cat.visible = !changed;
        dog.visible = changed;
        const beat = t < 0.8 ? hop(t, 0.5, { ms: 0.24, h: 4, wind: 0.05 }) : h;
        pet.place([x, 0, z], turn + 2 * PI * smooth(span(t, when - 0.13, when + 0.21)))
          .pose(act(idle(t, i, { look: [0.12 * sin(t * 2 + i), 0, 0], tail: changed ? 4 : 0.8, blink: !changed }), beat)).shine({ eyes: 0.2 });
      }
      cloud.set(all(...pets.map(({ when }, i) => smoke[i](t - when))));
      const x = path(t, [[0, -1.9], [0.9, -0.75], [2, 1.5]]);
      return layer(NIGHT, {
        cam: { eye: [x, 1.02, path(t, [[0, 4.3], [2, 4.7]])], aim: [x + 0.12, 1.12, -0.4], fov: 33, lens: 0.055, focus: [x, 0.4, 0.2] },
        key: { at: [x - 3, 4.6, 8], to: [x, 0.4, 0], power: 1.1 }, region: [[x, 0.4, -0.4], 4.4], sky: { power: 0.3 },
      });
    },
    text(g, t) {
      caption(g, '棋子，', t, { x: 96, y: 58, px: 8, from: 0.08, to: 1.98, each: 0.09 });
      caption(g, '現在也可以是狗。', t, { x: 96, y: 166, px: 8, from: 1.02, to: 1.98, each: 0.05, mark: '狗' });
    },
  };
}

/* ─── 六張卡，各 1 秒 ─── */

const CARDS = [
  { type: 'p', side: 'w', name: '士兵', says: '尾巴停不下來', color: '#2ea394' },
  { type: 'n', side: 'b', name: '騎士', says: '丟了就追', color: '#ee9640' },
  { type: 'b', side: 'w', name: '主教', says: '守著消防栓', color: '#4777d6' },
  { type: 'r', side: 'b', name: '城堡', says: '其實是飯碗', color: '#ead9b8', ink: '#3a2a20' },
  { type: 'q', side: 'w', name: '皇后', says: '也愛漂亮', color: '#8b5fd0' },
  { type: 'k', side: 'b', name: '國王', says: '什麼都想做', color: '#4aa564' },
];

/** 紅白的球（一顆像素球） */
function ball(add, [x, y, z], size, turn) {
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) {
    const d = i * i + j * j + k * k;
    if (d > 5.2 || d < 2.2) continue;
    const c = cos(turn), s = sin(turn), px = i * c - j * s, py = i * s + j * c;
    add(x + px * size, y + py * size, z + k * size, size, abs1(i) ? 0xe8443a : 0xfff4e4, { rz: turn });
  }
}
const abs1 = i => i > -2 && i < 1;

export function cards(engine) {
  const parts = CARDS.map((card, n) => {
    const { world, put } = set(engine.backdrop(), engine.studio({ gloss: 0.4, shade: 0.8 }));
    const tm = PLAIN.dog[card.side], pet = put(new Pet(engine, tm, card.type));
    const extra = card.type === 'p' ? [1, 2, 3].map(() => put(new Pet(engine, tm, 'p'))) : [];
    const lit = put(new Cubes(engine, 700, { lit: true, rough: 0.5, self: 0.12 })), glow = put(new Cubes(engine, 300, { power: 1.15 }));
    return { ...card, n, world, pet, extra, lit, glow, light: studioLight(card.color, card.color) };
  });
  const land = puff([0, 0, 0], ['#ffffff', '#ffe9c8'], { n: 20, speed: 1.6 });

  /** 每張卡第 s 秒（0 到 1）的動作；X 是角色站的地方 */
  const X = 1.42, ACTS = {
    // 整隻被尾巴帶著晃，後面三隻也是
    p({ pet, extra, lit }, s) {
      const spots = [[X, 0, 0.35, 1], [X + 0.95, 0, -0.75, 1], [X - 0.62, 0, -0.95, 1], [X + 0.25, 0, -1.9, 1]];
      [pet, ...extra].forEach((q, i) => {
        const k = s + i * 0.07, w = sin(k * 2 * PI * 5.5), up = hop(s, (i % 2) * 0.12 + 0.02 + 0.5 * floor(max(0, s - (i % 2) * 0.12) / 0.5), { ms: 0.26, h: 5 });
        q.place(spots[i], -0.42 + 0.1 * w, 1.22).pose({ whole: { y: up.y, sx: up.sx, sy: up.sy, rz: 0.07 * w }, limbs: { tail: { rz: 1.0 * w - 0.15, ry: 0.5 * w }, head: { rz: -0.1 * w, ry: 0.32 }, earL: { rz: -0.35 - 0.4 * up.fall }, earR: { rz: 0.35 + 0.4 * up.fall } }, shut: i === 2 && s > 0.6 }).shine({ eyes: 0.15 });
      });
      lit.set([]);
    },
    // 球從左邊飛過去，追上去一口咬住
    n({ pet, lit, glow }, s) {
      const u = span(s, 0.08, 0.5), got = s >= 0.5, fall = span(s, 0.5, 0.78);
      const at = got ? [X - 0.3 + 0.12 * fall, 0.55 * (1 - fall * fall), 0.1] : [X - 1.9 + 1.6 * u, 0.55 * ease.out(u), 0.1];
      const squash = s > 0.78 ? 0.22 * sin(PI * span(s, 0.78, 0.95)) : s < 0.08 ? 0.2 : -0.08 * sin(PI * u);
      pet.place(at, 0.85, 1.12).pose({
        whole: { rx: got ? 0.15 * (1 - fall) : -0.42 + 0.5 * u, sx: 1 + squash * 0.6, sy: 1 - squash },
        parts: { pawL: { z: 3 * (1 - fall) }, pawR: { z: 3 * (1 - fall) } },
        limbs: { head: { rx: got ? -0.12 : -0.25 }, tail: got ? wag(s, 6, 0.8) : { rz: 0.2 }, earL: { rz: -1.2 * (got ? 1 - fall : u) }, earR: { rz: 1.2 * (got ? 1 - fall : u) } }, shut: s > 0.86,
      }).shine({ eyes: 0.2 });
      const mouth = pet.point(0.5, 17.5, 13), from = [-3.4, 0.7, 0.3], v = span(s, -0.12, 0.5), { cubes, add } = bag(700);
      ball(add, got ? mouth : [from[0] + (mouth[0] - from[0]) * v, from[1] + (mouth[1] - from[1]) * v + 1.5 * v * (1 - v) * 2, from[2] + (mouth[2] - from[2]) * v], 0.062, -s * 14);
      lit.set(all(cubes, land(s - 0.78).map(c => ({ ...c, p: plus(c.p, [X - 0.18, 0, 0.1]) }))));
      // 往左刷過去的速度線
      glow.set(Array.from({ length: 16 }, (_, i) => ({ p: [4.5 - ((s * (9 + 5 * rnd(i)) + rnd(i + 30) * 9) % 9), 0.5 + rnd(i + 60) * 2.4, -2.6], s: [0.5 + 0.7 * rnd(i + 90), 0.014, 0.014], color: '#fff6e6' })), 0.8);
    },
    // 抱著消防栓，水噴出來
    b({ pet, lit }, s) {
      const go = span(s, 0.46, 0.5), buzz = go * (1 - 0.5 * span(s, 0.8, 1)), y = hop(s, 0.5, { ms: 0.3, h: 5, squash: 0.2 });
      pet.place([X - 0.1, 0, 0], 1.02).pose({ whole: { y: y.y, sx: y.sx, sy: y.sy, rz: 0.03 * sin(s * 90) * buzz }, limbs: { tail: { rz: 0.7 * sin(s * 2 * PI * (go ? 7 : 3)) } }, shut: go > 0 }).shine({ eyes: 0.15 });
      const top = pet.point(10.5, 21, 0), drops = [];
      if (s > 0.46) {
        for (let i = 0; i < 230; i++) {
          const born = 0.46 + (i / 230) * 0.52, k = s - born;
          if (k < 0 || k > 0.7) continue;
          const a = rnd(i) * 2 * PI, out = 0.35 + rnd(i + 300) * 1.1, up = 5.2 + rnd(i + 600) * 1.7;
          drops.push({ p: [top[0] + cos(a) * out * k, top[1] + up * k - 7.5 * k * k, top[2] + sin(a) * out * k], s: 0.05 + 0.06 * rnd(i + 900) * (1 - k), r: [k * 9, k * 7, 0], color: ['#ffffff', '#bfe6ff', '#7cc4f5', '#e6f6ff'][i % 4] });
        }
      }
      lit.set(drops);
    },
    // 躲在碗裡，一下子冒出來
    r({ pet, lit }, s) {
      const down = 1 - spring(s - 0.3, 2.6, 6.5), hide = s < 0.3 ? 1 : down, wob = 0.05 * sin(s * 60) * bump(s, 0.02, 0.32), y = hop(s, 0.3, { ms: 0.22, h: 2.4, squash: 0.12 });
      const up = clamp01(1 - hide);
      pet.place([X, 0, 0.1], -0.28, 1.12).pose({ whole: { rz: wob, y: y.y, sx: y.sx, sy: y.sy }, parts: { cat: { y: -8.5 * hide + 3.5 * up, sx: 1 - 0.42 * clamp01(hide * 2), ry: 0.35 * sin(max(0, s - 0.5) * 9) * up } }, limbs: { earL: { rz: -1.3 * bump(s, 0.3, 0.72) }, earR: { rz: 1.3 * bump(s, 0.3, 0.72) } }, shut: s > 0.8 && s < 0.9 }).shine({ eyes: 0.2 });
      const c = pet.point(0.5, 13, 0);
      lit.set(Array.from({ length: 46 }, (_, i) => {
        const k = s - 0.3, a = rnd(i) * 2 * PI, v = 0.5 + rnd(i + 50) * 1.3;
        return k < 0 ? null : { p: [c[0] + cos(a) * v * k, max(0.03, c[1] + (2.6 + rnd(i + 80) * 2) * k - 6.5 * k * k), c[2] + sin(a) * v * k * 0.8 + 0.1], s: 0.07, r: [k * 8 + i, k * 9, 0], color: ['#c98a4a', '#a86a34', '#e0ab68'][i % 3] };
      }).filter(Boolean));
    },
    // 轉一圈，歪頭，撒彩帶
    q({ pet, glow, lit }, s) {
      const u = smooth(span(s, 0, 0.46)), done = smooth(span(s, 0.46, 0.58));
      pet.place([X, 0, 0.2], 2 * PI * u - 0.18 * done).pose({ whole: { y: 4 * bump(s, 0, 0.46), sy: 1 + 0.04 * bump(s, 0, 0.46) - 0.12 * bump(s, 0.46, 0.62) }, parts: { head: { rz: -0.24 * done } }, limbs: { tail: wag(s, 4, 0.5), earL: { rz: -1.1 * bump(s, 0.02, 0.6) }, earR: { rz: 1.1 * bump(s, 0.02, 0.6) } }, shut: s > 0.6 }).shine({ eyes: 0.15 });
      const c = [X, 1.1, 0.2];
      lit.set(Array.from({ length: 90 }, (_, i) => {
        const k = s - 0.06 - 0.4 * (i % 2), a = rnd(i) * 2 * PI, v = 0.7 + rnd(i + 50) * 1.5;
        return k < 0 ? null : { p: [c[0] + cos(a) * v * (1 - (1 - min(1, k)) ** 2), c[1] + (1.9 + rnd(i + 80) * 1.4) * k - 2.7 * k * k, c[2] + sin(a) * v * k], s: [0.085, 0.02, 0.05], r: [k * 11 + i, i, k * 8], color: ['#ff9ec2', '#ffd954', '#ffffff', '#9be8ff'][i % 4] };
      }).filter(Boolean));
      glow.set([]);
    },
    // 什麼都想做：這邊跳、那邊跳、轉一圈、再跳回來
    k({ pet, lit }, s) {
      const k = min(3, floor(s / 0.25)), u = (s - k * 0.25) / 0.25, xs = [X - 0.7, X + 0.3, X - 0.6, X + 0.25, X - 0.1], a = xs[k], b = xs[k + 1], v = span(u, 0.06, 0.82);
      const air = 4 * v * (1 - v), flat = 0.24 * (1 - span(u, 0, 0.12)) + 0.2 * span(u, 0.82, 1), face = b > a ? 0.75 : -0.75;
      pet.place([a + (b - a) * smooth(v), 0.36 * air, 0.15], k === 2 ? face + 2 * PI * v : face * (k === 3 ? 1 - span(u, 0.6, 1) : 1)).pose({
        whole: { sx: 1 + flat * 0.6, sy: 1 - flat + 0.06 * air, rz: (b > a ? -0.16 : 0.16) * sin(PI * v) }, parts: { crown: { y: 3 * sin(PI * clamp01(v)) } },
        limbs: { tail: wag(s, 6, 0.8), earL: { rz: -1.2 * air - 0.2 }, earR: { rz: 1.2 * air + 0.2 } },
      }).shine({ eyes: 0.2 });
      lit.set(all(...[0, 1, 2, 3].map(i => land(s - i * 0.25 - 0.205).map(c => ({ ...c, p: plus(c.p, [xs[i + 1], 0, 0.15]) })))));
    },
  };

  const scenes = parts.map(card => ({
    world: card.world,
    update(s) {
      ACTS[card.type](card, s);
      const shake = jolt(s, card.type === 'b' ? [[0.5, 0.05]] : card.type === 'r' ? [[0.3, 0.04]] : []);
      return layer(card.light, {
        cam: { eye: plus([0.34 + 0.1 * s, 1.0, 5.1 - 0.22 * s], shake), aim: plus([0.12, 0.72, 0], shake), fov: 26, lens: 0.035, focus: [X, 0.6, 0.45] },
        region: [[X, 0.7, -0.1], 2.6],
      });
    },
    text(g, s) {
      const ink = card.ink ?? '#fff4de';
      slam(g, card.name, s, { x: 92, y: 122, px: 21, from: -0.02, color: ink });
      caption(g, card.says, s, { x: 96, y: 424, px: 7, from: 0.16, each: 0.035, color: ink, shadow: null });
    },
  }));
  // 六張接成一場：引擎畫之前先問 at，在這裡換世界
  let k = 0;
  return {
    cuts: [1, 2, 3, 4, 5],
    world: scenes[0].world,
    at(t) { k = min(5, floor(t + 1e-6)); this.world = scenes[k].world; },
    update: t => scenes[k].update(t - k),
    text: (g, t) => scenes[k].text(g, t - k),
  };
}
