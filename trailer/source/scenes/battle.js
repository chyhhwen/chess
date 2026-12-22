// 魔法對決（十二招各一下）、同一種棋子對轟、三滴血
import { hurtPose, HURT_MS } from '../../../js/act3d.js';
import { bag, sparks } from '../../../js/cubes3d.js';
import { CROWN_ON, crownAt, kingPose, stageFinale } from '../../../js/finale3d.js';
import { CRACK_MS, heartsAt } from '../../../js/mood3d.js';
import { hitTimes } from '../../../js/spell3d.js';
import { Duel } from '../duel.js';
import { T } from '../engine.js';
import { Cubes, Pet, VOXEL, all, board, dust, faceTo, puff, square, wag } from '../props.js';
import { NIGHT, PLAIN, act, bump, caption, ease, hop, idle, jolt, layer, look, path, plus, set, smooth, span, team } from '../kit.js';

/** 上下黑邊佔畫面高度的幾成 */
const BAR = 0.075;
/** 下面正中間的字；招式的名字大一點，在左下角 */
const under = (g, text, t, more) => caption(g, text, t, { x: 640, y: 560, align: 'center', each: 0.045, ...more });
const called = (g, text, t, from, to) => caption(g, text, t, { x: 64, y: 548, px: 8, from, to, each: 0.018, out: 0.001, color: '#ffd954' });

/** 晚上的棋盤，加上灰塵 */
export function arena(engine, seed = 0) {
  const stage = set(engine.backdrop()), floor = stage.put(board(engine));
  const air = stage.put(dust(engine, { n: 80, range: [11, 4.5, 6], at: [0, 2, -2.2], size: 0.014, power: 0.4, color: '#bfa8ff', seed }));
  return { ...stage, floor, air };
}

/** 聚光燈：只照中間那一圈，旁邊的棋子暗下來不搶戲 */
const spotlight = ([x, , z], power = 1.05) => ({ key: { at: [x - 3.4, 8.5, z + 4.6], to: [x, 0, z], power, size: 0.6, cone: [9, 17] }, sky: { power: 0.2, bounceK: 0.2 }, rim: { power: 0.9 } });

/* ─── 十二招，12 秒 ─── */

const cat = (fur, mark, more = {}, side = 'w', eyes = null) => team(look('cat', { fur, mark, eyes }, more), side);
const dog = (fur, mark, more = {}, side = 'w', eyes = null) => team(look('dog', { fur, mark, eyes }, more), side);

/**
 * at：第幾秒開始；hit：打中；gone：消失（對拍子用，中間的動作自動變快變慢）；name：字幕。貓永遠在左邊、狗在右邊。
 * cam：k 是這一段走了多少（0 到 1），d 是 Duel → [鏡頭在哪, 看哪, 視角]
 */
const CLIPS = [
  { move: 'fire', name: '火球', at: 0, hit: 1, gone: 1.62, a: ['cat', 'n', '#fff3e0', '#e2743a', { n: { gear: 'cape', color: '#d8402f' } }], b: ['dog', 'p', '#4d3527', null, {}, 'b'], from: [-1.6, 0.4], to: [1.3, -0.5],
    cam: (k, d) => [path(k, [[0, d.spot(-0.62, 1.15, 1.75)], [0.42, d.spot(-0.35, 1.45, 1.5)], [0.52, d.spot(0.5, 2.9, 1.05)], [1, d.spot(0.62, 2.6, 0.95)]]), path(k, [[0, d.spot(0.5, 0, 0.75)], [0.42, d.spot(0.6, 0, 0.7)], [0.52, d.spot(0.9, 0, 0.72)], [1, d.spot(0.96, 0, 0.78)]]), 38] },
  { move: 'thunder', name: '落雷', at: 2, hit: 2.5, gone: 2.92, a: ['dog', 'b', '#ffd9a0', '#c07a34', { b: { gear: 'shades', color: '#20202a' } }], b: ['cat', 'q', '#3c3650', null, {}, 'b'], from: [1.7, -0.6], to: [-1, 0.3],
    cam: (k, d) => [d.spot(0.95, 3.7 - 0.4 * k, 0.5), d.spot(0.78, 0, 1.12), 38] },
  { move: 'ice', name: '冰凍光線', at: 3, hit: 3.25, gone: 3.75, a: ['cat', 'q', '#d3ecff', '#7fb4e0', { q: { gear: 'wings', color: '#ffffff' } }], b: ['dog', 'r', '#e8b070', '#8a4d22', {}], from: [-1.5, -0.7], to: [1.1, 0.2],
    cam: (k, d) => [d.spot(0.95 - 0.15 * k, 2.9, 1.1), d.spot(0.74, 0, 0.62), 38] },
  { move: 'claw', name: '貓抓', at: 4, hit: 4.25, gone: 5.05, a: ['cat', 'p', '#ffc2dc', '#e07aa8', { p: { gear: 'flower', color: '#ffd954' } }], b: ['dog', 'k', '#35508a', '#1d2c54', {}, 'b'], from: [-1.3, 0.5], to: [0.9, -0.2],
    cam: (k, d) => [d.spot(0.6 + 0.1 * k, 3.4, 0.7), d.spot(0.74, 0, 0.92), 38] },
  { move: 'bone', name: '丟骨頭', at: 5, hit: 5.5, gone: 6.3, a: ['dog', 'n', '#fff0c8', '#d89a3c', { n: { gear: 'scarf', color: '#3f7fe0' } }], b: ['cat', 'k', '#c8f3dd', '#5fb89a', {}], from: [1.6, 0.6], to: [-1.1, -0.2],
    cam: (k, d) => [d.spot(0.55, 3.7 - 0.35 * k, 0.9), d.spot(0.62, 0, 0.92), 38] },
  { move: 'portal', name: '黃金傳送門', at: 6, hit: 6.25, gone: 6.92, a: ['dog', 'k', '#ffcfe0', '#e27aa4', { k: { gear: 'cape', color: '#7a4be0' } }], b: ['cat', 'p', '#ffe9a0', '#e0a83c', { p: { gear: 'bowtie', color: '#d8402f' } }], from: [1.5, -0.5], to: [-0.9, 0.2],
    cam: (k, d) => [d.spot(0.75, 3.8, 0.6 + 0.2 * k), d.spot(0.72, 0, 1.05 + 0.2 * k), 40] },
  { move: 'yarn', name: '毛線球', at: 7, hit: 7.25, gone: 7.95, a: ['cat', 'b', '#fff6ea', '#e6b27a', { b: { gear: 'phones', color: '#ff7fb0' } }], b: ['dog', 'n', '#5b3a2a', null, { n: { gear: 'collar', color: '#ffd954' } }, 'b'], from: [-1.6, 0.4], to: [1, 0],
    cam: (k, d) => [d.spot(0.7, 3.2 - 0.3 * k, 0.8), d.spot(0.8, 0, 0.72), 38] },
  { move: 'bark', name: '汪汪音波', at: 8, hit: 8.13, gone: 8.6, a: ['dog', 'p', '#b5dcff', '#4a86c8', { p: { gear: 'party', color: '#ff7fb0' } }], b: ['cat', 'n', '#43395c', null, {}, 'b'], from: [1.2, 0.3], to: [-0.8, 0],
    cam: (k, d) => [d.spot(0.4 + 0.3 * k, 3.2, 0.72), d.spot(0.58, 0, 0.72), 38] },
  { move: 'bubble', name: '泡泡', at: 8.5, hit: 8.6, gone: 8.96, a: ['cat', 'n', '#d9ccff', '#8f78d8', { n: { gear: 'wings', color: '#ffffff' } }], b: ['dog', 'q', '#ffdcb0', '#c8742c', {}], from: [-1.3, -0.3], to: [1, 0.2],
    cam: (k, d) => [d.spot(0.85, 3.5, 0.6), d.spot(0.82, 0, 1.05), 40] },
  { move: 'quake', name: '地裂', at: 9, hit: 9.12, gone: 9.62, a: ['dog', 'r', '#a34a44', '#5e221f', {}, 'b'], b: ['cat', 'b', '#fff6ea', '#f0b8c8', {}], from: [1.5, 0.2], to: [-0.9, -0.1],
    cam: (k, d) => [d.spot(0.75, 3.9, 0.5), d.spot(0.72, 0, 1.25), 42] },
  { move: 'stars', name: '星星連發', at: 9.5, hit: 9.62, gone: 10.1, a: ['cat', 'p', '#ffffff', '#b8b0d8', { p: { gear: 'tophat', color: '#2a2a3a' } }], b: ['dog', 'p', '#ffd08a', '#b8662a', {}], from: [-1.2, 0.2], to: [0.7, 0],
    cam: (k, d) => [d.spot(0.75 + 0.35 * k, 3.2, 0.8), d.spot(0.95 + 0.3 * k, 0, 0.92), 38] },
  { move: 'fish', name: '鹹魚巴掌', at: 10, hit: 10.5, gone: 11.98, slaps: [10.5, 11, 11.5], a: ['cat', 'k', '#3c3650', '#6a5f90', { k: { gear: 'shades', color: '#15151d' } }, 'b', '#ffd23e'], b: ['dog', 'k', '#fff0d8', '#e0a050', {}], from: [-1.2, 0.2], to: [0.75, 0],
    cam: (k, d) => [path(k, [[0, d.spot(0.5, 3.6, 0.95)], [0.72, d.spot(0.72, 3.1, 0.85)], [1, d.spot(1.05, 3.1, 0.8)]]), path(k, [[0, d.spot(0.56, 0, 0.86)], [0.72, d.spot(0.8, 0, 0.88)], [1, d.spot(1.25, 0, 1.0)]]), 38] },
];
const make = (pet, type, fur, mark, more, side = 'w', eyes = null) => ({ team: (pet === 'cat' ? cat : dog)(fur, mark ?? null, more, side, eyes), type });

/** 每一招打中的時間（秒，從這一場開始算），配樂、旁邊的棋子嚇一跳都照這個 */
export const DUEL_HITS = CLIPS.map(({ at, hit, name, move, slaps, gone }) => ({ at, hit, name, move, slaps, gone }));

export function duels(engine) {
  const { world, put, air } = arena(engine, 1);
  const clips = CLIPS.map((c, i) => {
    const duel = new Duel(engine, put, { a: { ...make(...c.a), at: c.from }, b: { ...make(...c.b), at: c.to }, move: c.move }), { plan } = duel, end = CLIPS[i + 1]?.at ?? 12;
    // 真的時間 → 動畫時間：打中、消失剛好在拍子上；鹹魚的三下各在一拍，第三下放慢
    const clock = c.slaps ? hitTimes(c.move, plan).map((u, k) => [c.slaps[k], u, ease.flat]).concat([[c.slaps[2] + 0.26, plan.impact + (plan.fall - plan.impact) * 0.7, ease.flat], [c.gone, plan.fall, ease.flat]])
      : [[c.hit, plan.impact, ease.flat], ...(c.move === 'fire' ? [[c.hit + 0.22, plan.impact + 70, ease.flat]] : []), [c.gone, plan.fall, ease.flat]];
    const lead = [c.at, plan.impact - (c.hit - c.at) * 1000 * (c.move === 'fire' ? 1.15 : 1), ease.flat];
    return { ...c, duel, end, clock: t => (t > c.gone ? plan.fall + (t - c.gone) * 1000 : path(t, [lead, ...clock])) };
  });
  // 旁邊看的：貓在左後面、狗在右後面
  const crowd = [
    [PLAIN.cat.w, 'r', [-3.5, -3.4]], [PLAIN.cat.w, 'p', [-2.5, -3.2]], [PLAIN.cat.b, 'q', [-1.4, -3.6]], [PLAIN.dog.w, 'p', [1.5, -3.4]], [PLAIN.dog.b, 'k', [2.5, -3.6]], [PLAIN.dog.w, 'r', [3.6, -3.3]], [PLAIN.dog.b, 'p', [0.2, -3.7]],
  ].map(([tm, type, at], i) => ({ pet: put(new Pet(engine, tm, type)), at, i }));
  const jolts = clips.flatMap(c => (c.slaps ?? [c.hit]).map((h, k) => [h, c.move === 'quake' ? 0.09 : k === 2 ? 0.12 : 0.05, 0.13]));

  return {
    cuts: CLIPS.map(c => c.at),
    world,
    update(t) {
      air.update(t);
      const now = clips.findLast(c => t >= c.at) ?? clips[0];
      for (const c of clips) if (c !== now) c.duel.visible = false;
      const fast = wag(t, now.a[0] === 'dog' ? 3.4 : 0.9, 0.35), light = now.duel.at(now.clock(t), { limbsA: { tail: fast }, limbsB: { tail: wag(t, 1.2, 0.2) } });
      for (const { pet, at, i } of crowd) {
        const h = hop(t, now.hit + 0.02 * i, { ms: 0.26, h: 6, wind: 0.01 }), mid = now.duel.spot(0.5, 0, 0);
        pet.place([at[0], 0, at[1]], faceTo(at, [mid[0], mid[2] + 1.4])).pose(act(idle(t, i, { tail: 0.8 }), h)).shine({ eyes: 0.3 });
      }
      const [eye, aim, fov] = now.cam(span(t, now.at, now.end), now.duel), shake = jolt(t, jolts.filter(([h]) => h >= now.at));
      const flash = now.move === 'thunder' ? bump(t, now.hit - 0.03, now.hit + 0.16) : 0;
      return layer(NIGHT, {
        cam: { eye: plus(eye, shake), aim: plus(aim, shake.map(v => v * 0.5)), fov, lens: 0.05, focus: now.duel.spot(path(span(t, now.at, now.hit), [[0, 0.35], [1, 0.95]]), 0, 0.6) },
        ...spotlight(now.duel.spot(0.5, 0, 0)), points: [light], region: [now.duel.spot(0.5, 0, 0.5), 3.6],
        ...(flash ? { sky: { power: 0.2 + 0.6 * flash } } : {}), post: { bars: BAR * smooth(span(t, 0, 0.35)), bloom: 0.42 },
      });
    },
    text(g, t) {
      under(g, '吃子，就是魔法對決。', t, { from: 0.25, to: 1.85, mark: '魔法對決' });
      for (const c of clips.slice(1, -1)) called(g, c.name, t, c.at, c.end - 0.02);
      called(g, '鹹魚巴掌', t, 10, 10.95);
      under(g, '十二招，隨你配。', t, { from: 11, to: 12, each: 0.04, mark: '隨你配' });
    },
  };
}

/* ─── 對轟，6 秒 ─── */

/** 兩道光撞上、炸開的時間（秒） */
export const CLASH = { meet: 2, blast: 5 };

export function clash(engine) {
  const { world, put, air } = arena(engine, 2);
  const MEET = CLASH.meet, BLAST = CLASH.blast;
  const a = { team: cat('#ffe3ef', '#f0a0c4', { q: { gear: 'cape', color: '#c03a6a' } }, 'w', '#3f9fe0'), type: 'q', at: [-1.9, 0.1] };
  const b = { team: dog('#3a4f86', '#22305c', { q: { gear: 'wings', color: '#dfe8ff' } }, 'b', '#ffc23e'), type: 'q', at: [1.9, -0.1] };
  const duel = new Duel(engine, put, { a, b, move: 'ice', clash: true, hold: (BLAST - MEET) * 1000 - 1050 }), { plan } = duel;
  const crowd = [
    [PLAIN.cat.w, 'p', [-3.4, -1.7]], [PLAIN.cat.b, 'r', [-2.6, -3]], [PLAIN.cat.w, 'n', [-1.2, -3.4]], [PLAIN.dog.w, 'n', [1.3, -3.4]], [PLAIN.dog.b, 'r', [2.6, -2.9]], [PLAIN.dog.w, 'p', [3.4, -1.6]], [PLAIN.dog.b, 'p', [0.1, -3.6]],
  ].map(([tm, type, at], i) => ({ pet: put(new Pet(engine, tm, type)), at, i }));
  const boom = put(new Cubes(engine, 900, { power: 1.8 })), soot = put(new Cubes(engine, 260, { lit: true, rough: 0.9 }));
  const burst = puff([0, 1.7, 0], ['#ffffff', '#ffd9ec', '#9be8ff', '#5dff6f', '#ffd954'], { n: 260, speed: 6, up: 5, size: 0.09, ring: 0.2, life: 1.2 });
  const smoke = [-1.15, 1.15].map((x, i) => puff([x, 0.7, 0], ['#6b6480', '#4a4460', '#8a839c'], { n: 26, speed: 0.5, up: 2.1, size: 0.07, ring: 0.2, life: 0.9, seed: 7 * i }));

  return {
    cuts: [0.95, BLAST + 0.22],
    world,
    update(t) {
      air.update(t + 9);
      const u = plan.clash[0] + (t - MEET) * 1000, fight = t < BLAST + 0.22;
      let points;
      if (fight) {
        const glare = 0.5 + 0.5 * Math.sin(t * 9), light = duel.at(u, { limbsA: { tail: wag(t, 1.2, 0.3) }, limbsB: { tail: wag(t, 2.2, 0.3), ...(t > 1 ? { earL: { rz: -0.5 - 0.2 * glare }, earR: { rz: 0.5 + 0.2 * glare } } : {}) }, bright: 1.5 });
        points = [light, ...(t > MEET ? [{ at: duel.spot(0.2, 0.4, 1.8), color: '#7fdcff', power: 0.7, reach: 2.5 }, { at: duel.spot(0.8, 0.4, 1.8), color: '#5dff6f', power: 0.7, reach: 2.5 }] : [])];
      } else {
        // 煙散掉：兩隻都坐在地上，燻得黑黑的，眨眨眼
        duel.magic.set([]); duel.mist.set([]); duel.bits.set([]);
        for (const [pet, x, turn, s] of [[duel.a, -1.15, 0.5, 1], [duel.b, 1.15, -0.5, -1]]) {
          const drop = hop(t, BLAST + 0.22, { ms: 0.05, h: 0, wind: 0.01, squash: 0.25 }), blink = (t > 5.62 && t < 5.7) || (t > 5.76 && t < 5.84);
          pet.visible = true;
          pet.place([x, 0, 0.1], turn).pose({ whole: { sx: drop.sx, sy: drop.sy, rz: 0.05 * s }, parts: { head: { rz: -0.2 * s, ry: path(t, [[5.5, 0], [5.62, 0.35 * s]]) } }, shut: blink || t < 5.4 }).shine({ dark: 0.72, eyes: 1.6 });
        }
        points = [];
      }
      const blow = 1 - span(t, BLAST, BLAST + 0.8);
      for (const { pet, at, i } of crowd) {
        const h = t > BLAST ? hop(t, BLAST + 0.01 * i, { ms: 0.5, h: 16, wind: 0.01, squash: 0.28 }) : hop(t, MEET + 0.02 * i, { ms: 0.28, h: 6, wind: 0.01 }), back = t > MEET && t < BLAST ? 0.12 : 0;
        pet.place([at[0], 0, at[1]], faceTo(at, [0, 0.8])).pose({ ...act(idle(t, i, { tail: 1.2, look: [0, -0.3, 0] }), h), whole: { y: h.y, sx: h.sx, sy: h.sy, ...(pet.type === 'b' ? { rz: back } : { rx: -back }) } }).shine({ eyes: 0.3 });
      }
      boom.set(burst(t - BLAST));
      soot.set(all(...smoke.map(s => s(t - BLAST - 0.24))));
      const strain = t > MEET && t < BLAST ? 0.012 + 0.03 * span(t, MEET, BLAST) : 0, buzz = [strain * Math.sin(t * 71), strain * Math.cos(t * 83), 0], shake = plus(buzz, jolt(t, [[MEET, 0.07], [BLAST, 0.22, 0.22]]));
      const cam = t < 0.95 ? { eye: [path(t, [[0, -0.35], [0.95, 0.1]]), 0.75, 5.0], aim: [0, 0.6, 0], fov: 38 }
        : fight ? { eye: path(t, [[0.95, [-1.5, 1.2, 4.7]], [2, [-0.8, 1.75, 5.3]], [5, [0.7, 1.95, 4.5]]]), aim: path(t, [[0.95, [0, 1.1, 0]], [2, [0, 1.95, 0]], [5, [0.05, 2.0, 0]]]), fov: 38 }
          : { eye: [0, 0.8, path(t, [[5.2, 4.6], [6, 4.2]])], aim: [0, 0.52, 0], fov: 34 };
      return layer(NIGHT, {
        cam: { ...cam, eye: plus(cam.eye, shake), aim: plus(cam.aim, shake.map(v => v * 0.4)), lens: 0.05, focus: [0, 0.7, 0.05] },
        key: { power: path(t, [[0.9, 0.95], [2, 0.6], [5, 0.5], [5.3, 1]]) }, points, region: [[0, 1.2, -0.4], 4.2],
        post: { bars: BAR * (1 - smooth(span(t, BLAST + 0.1, BLAST + 0.35))), bloom: 0.45, fade: t >= BLAST && t < BLAST + 0.5 ? path(t, [[BLAST, 1, ease.flat], [BLAST + 0.16, 1], [BLAST + 0.48, 0]]) : 0, fadeColor: '#ffffff', exposure: 1 + 0.25 * span(t, BLAST - 0.5, BLAST) + 0 * blow },
      });
    },
    text(g, t) {
      under(g, '同一種棋子？', t, { from: 0.2, to: 1.75, mark: '同一種', each: 0.06 });
      under(g, '硬碰硬。', t, { from: MEET + 0.05, to: BLAST - 0.05, each: 0.1, mark: '硬碰硬' });
    },
  };
}

/* ─── 三滴血，6 秒 ─── */

/** 三次將軍；皇冠彈飛；倒在地上（秒） */
export const HEART_HITS = [1.5, 2.5, 3.5], CROWN_POP = 4, KING_DOWN = 5;

export function hearts(engine) {
  const { world, put, air, floor } = arena(engine, 3);
  const mine = cat('#fff1dc', '#e8a860', { n: { gear: 'scarf', color: '#d8402f' }, p: { gear: 'party', color: '#ff7fb0' }, b: { gear: 'shades', color: '#20202a' } }), theirs = PLAIN.dog.b;
  const kingSq = 'e8', kingAt = square(kingSq);
  // 將軍的三隻：騎士、主教、士兵，各從不同的方向跳進來
  const checks = [['n', 'd6', 'c4'], ['b', 'g6', 'e4'], ['p', 'd7', 'c6']].map(([type, sq, from], i) => ({ type, sq, at: square(sq), from: square(from), pet: put(new Pet(engine, mine, type)), when: HEART_HITS[i], i }));
  const guards = [['r', 'h8'], ['p', 'g7'], ['p', 'h7'], ['q', 'c8'], ['p', 'b7'], ['r', 'a8']].map(([type, sq], i) => ({ type, sq, at: square(sq), pet: put(new Pet(engine, theirs, type)), i }));
  const king = put(new Pet(engine, theirs, 'k')), crown = put(looseCrown(engine, theirs));
  const cats = [{ sq: kingSq, id: 'bk', at: kingAt, turn: 0 }, ...checks.map(c => ({ sq: c.sq, id: `w${c.type}`, at: c.at, turn: Math.PI })), ...guards.map(g => ({ sq: g.sq, id: `b${g.type}`, at: g.at, turn: 0 }))];
  const script = stageFinale({ winner: 'w', reason: 'hearts' }, cats, 0.2);
  Object.assign(script, { crown: 0.35, fall: Math.PI / 2, flat: true });
  const glow = put(new Cubes(engine, 700, { power: 1.35 })), bits = put(new Cubes(engine, 300, { lit: true }));
  const land = checks.map(c => puff([c.at[0], 0, c.at[1]], ['#cbb8f0', '#efe3cb'], { n: 16, seed: c.i * 11 }));
  const thud = puff([kingAt[0] + 0.6, 0, kingAt[1]], ['#cbb8f0', '#efe3cb', '#a58fd6'], { n: 40, speed: 2, ring: 0.4 });

  return {
    world,
    update(t) {
      air.update(t + 20);
      const u = path(t, [[CROWN_POP - 0.5, 200, ease.flat], [CROWN_POP, script.plan.pop, ease.flat], [KING_DOWN, script.plan.thud, ease.flat], [KING_DOWN + 1.2, script.plan.thud + 900, ease.flat]]), done = t >= CROWN_POP - 0.35;
      floor.paint(kingSq, t > HEART_HITS[0] ? '#e06a62' : null);
      const lost = checks.filter(c => t >= c.when).length, last = checks[lost - 1]?.when ?? -9;
      // 國王：被將軍就痛一下；第三下之後照遊戲的結局演
      const calm = idle(t, 0, { look: [path(t, [[0, 0], [1.1, 0], [1.3, 0.5], [2.1, 0], [2.3, -0.5], [3.1, 0]]), 0, 0], tail: 2 });
      const fall = done ? leanOf(script, u) : 0;
      king.place([kingAt[0], 0.27 * Math.sin(fall), kingAt[1]], 0);
      king.root.rotation.set(0, 0, -fall, 'XZY');
      king.pose(done ? { ...kingPose(script, u), limbs: { tail: wag(t, 1, 0.1), earL: { rz: -0.8 * bump(u, 700, 1200) }, earR: { rz: 0.8 * bump(u, 700, 1200) } } } : t < last + HURT_MS / 1000 ? { ...hurtPose('k', span(t, last, last + HURT_MS / 1000)), limbs: { earL: { rz: -0.9 * bump(t, last, last + 0.4) }, earR: { rz: 0.9 * bump(t, last, last + 0.4) } } } : calm).shine({ eyes: 0.3 });
      crown.pose(done ? crownAt(script, u) : null);
      for (const { pet, type, at, from, when, i } of checks) {
        const v = span(t, when - 0.36, when), h = hop(t, when - 0.36, { ms: 0.36, h: 0, squash: 0.26 }), cheer = t > KING_DOWN ? hop(t, KING_DOWN + 0.1 + 0.42 * Math.floor((t - KING_DOWN - 0.1) / 0.42) + i * 0.05, { ms: 0.34, h: 7 }) : null, pos = path(v, [[0, from, ease.flat], [1, at, ease.flat]]);
        pet.place([pos[0], 4 * 0.8 * v * (1 - v), pos[1]], faceTo(at, kingAt)).pose(act(idle(t, i, { tail: 0.9 }), cheer ?? { y: 0, sx: h.sx, sy: h.sy, fall: 0 })).shine({ eyes: 0.35 });
        pet.visible = t > when - 0.7;
        void type;
      }
      for (const { pet, at, i } of guards) {
        const h = hop(t, last + 0.02 * i, { ms: 0.24, h: 5, wind: 0.01 }), sad = smooth(span(t, KING_DOWN + i * 0.05, KING_DOWN + 0.4));
        pet.place([at[0], 0, at[1]], faceTo(at, [kingAt[0], kingAt[1] + 2.5])).pose({ ...act(idle(t, i + 5, { tail: 1.5 }), h), whole: { y: h.y, sx: h.sx * (1 + 0.05 * sad), sy: h.sy * (1 - 0.12 * sad) }, shut: sad > 0.5 }).shine({ eyes: 0.3 });
      }
      // 頭上三顆心
      const { cubes, add } = bag(700), show = smooth(span(t, 0.1, 0.4)), away = smooth(span(t, CROWN_POP - 0.2, CROWN_POP));
      const crack = lost ? (t - last) * 1000 : null, bob = 0.03 * Math.sin(t * 3);
      const eye = path(t, [[0, [1.3, 1.35, 1.6]], [1.4, [0.95, 1.25, 0.75]], [3.5, [0.35, 1.2, 0.35]], [3.95, [0.45, 1.05, 0.1]], [5, [1.15, 0.7, -0.1]], [6, [1.45, 0.62, -0.5]]]);
      const face = Math.atan2(eye[0] - kingAt[0], eye[2] - kingAt[1]);
      if (show > 0 && away < 1) heartsAt(add, [kingAt[0], 1.62 + bob + 0.25 * (1 - show), kingAt[1]], 3 - lost, 3, face, crack !== null && crack < CRACK_MS ? crack : null);
      sparks(add, [0xfff1b0, 0xf6cf4e, 0xc9952c], [kingAt[0], CROWN_ON, kingAt[1]], done ? (u - script.plan.pop) / 420 : 0, 26, 0.9);
      if (t > KING_DOWN + 0.05) for (let i = 0; i < 4; i++) {                   // 頭上轉圈圈的星星
        const w = t * 5 + (i / 4) * 2 * Math.PI, at = [kingAt[0] + 0.78, 0.62, kingAt[1]];
        for (const r of [0, Math.PI / 4]) add(at[0] + Math.cos(w) * 0.32, at[1], at[2] + Math.sin(w) * 0.32, 0.07, i % 2 ? 0xfff2a8 : 0xffc93c, { ry: t * 5 + r, rz: r });
      }
      glow.set(cubes, 0.95);
      bits.set(all(...checks.map((c, i) => land[i](t - c.when)), thud(t - KING_DOWN)));
      const shake = jolt(t, [...HEART_HITS.map(h => [h, 0.045]), [CROWN_POP, 0.05], [KING_DOWN, 0.09, 0.18]]);
      return layer(NIGHT, {
        cam: { eye: plus(eye, shake), aim: plus(path(t, [[0, [0.2, 0.95, -3.5]], [3.95, [0.14, 1.02, -3.5]], [4.35, [0.4, 1.25, -3.4]], [5, [0.9, 0.4, -3.35]], [6, [0.95, 0.42, -3.3]]]), shake), fov: 32, lens: 0.05, focus: [kingAt[0], 0.7, kingAt[1] + 0.15] },
        key: { at: [-3.2, 8.5, 2.2], to: [0.7, 0, -3.1], power: 1.2, cone: [13, 22] }, sky: { power: 0.24 }, rim: { power: 0.9 }, region: [[0.4, 0.6, -2.6], 3.6],
        points: lost && crack < 700 ? [{ at: [kingAt[0], 1.6, kingAt[1] + 0.4], color: '#ff4f5e', power: 1.6 * (1 - crack / 700), reach: 2.6 }] : [],
        post: { bloom: 0.4 },
      });
    },
    text(g, t) {
      caption(g, '三滴血：', t, { x: 60, y: 66, from: 0.15, to: 3.9, each: 0.08, color: '#ff8b8f' });
      caption(g, '將軍三次，', t, { x: 60, y: 156, from: 0.7, to: 3.9, each: 0.07, mark: '三次' });
      caption(g, '也算贏。', t, { x: 60, y: 66, px: 8, from: KING_DOWN + 0.05, to: 5.95, each: 0.08 });
    },
  };
}
/** 國王倒下歪了多少（跟 finale3d.js 的 catPose 一樣） */
function leanOf({ plan }, u) {
  const t = span(u, plan.topple, plan.thud), settle = span(u, plan.thud, plan.thud + 260);
  return 1.52 * t ** 2.4 - 0.13 * bump(settle, 0, 1) + 0.05 * Math.sin(u / 45) * bump(u, plan.pop, plan.topple);
}
/** 離開頭上的皇冠（跟 board3d.js 的一樣，繞著皇冠的中心轉） */
function looseCrown(engine, tm) {
  const pet = new Pet(engine, tm, 'k'), mesh = pet.joints.crown.mesh, root = new T.Group(), group = new T.Group();
  mesh.scale.setScalar(VOXEL);
  mesh.position.set(-0.5 * VOXEL, -CROWN_ON, 0);
  group.add(mesh);
  root.add(group);
  const turn = (x, y, z, a) => new T.Quaternion().setFromAxisAngle(new T.Vector3(x, y, z), a);
  return {
    root,
    pose(c) {
      root.visible = !!c;
      if (!c) return;
      group.position.set(...c.p);
      group.quaternion.copy(turn(0, 1, 0, c.heading)).multiply(turn(1, 0, 0, c.tilt)).multiply(turn(0, 1, 0, c.roll));
    },
  };
}
