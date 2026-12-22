// 片名的架子：開頭（接第一支的最後一格：貓把「棋」推下去了，狗撿回來）和結尾（「2」）共用
import { bag, glyph } from '../../../js/cubes3d.js';
import { Cubes, Pet, all, box, dust, letter, line, puff, ring, wag } from '../props.js';
import { PLAIN, SHELF_LIGHT, act, caption, ease, hop, idle, jolt, layer, path, plus, rnd, set, smooth, span, spring } from '../kit.js';

/** 一點多大（格）；字的位置照第一支的片名，單位是點，從「西」的左邊算 */
const U = 0.1, MID = 8.9, X = dot => (dot - MID) * U;
const YELLOW = '#f8dc58', WHITE = '#f6f1ea';
const LETTERS = [
  { ch: 'P', at: -27.1, k: 1.2, color: YELLOW }, { ch: '2', at: -18.2, k: 1.2, color: YELLOW }, { ch: 'P', at: -9.1, k: 1.2, color: YELLOW },
  { ch: '西', at: 5.5, k: 1, color: WHITE }, { ch: '洋', at: 18.7, k: 1, color: WHITE }, { ch: '棋', at: 31.8, k: 1, color: WHITE },
  { ch: '2', at: 45.6, k: 1.42, color: YELLOW },
];
const TOP = 1.1;

/** 架子、字、灰塵。right：架子右邊到第幾點；middle：架子前面那行字的中間在第幾點 */
function shelf(engine, right, middle) {
  const left = -39.7, w = (right - left) * U, mid = X((left + right) / 2);
  const { world, put } = set(engine.backdrop());
  put(box(engine, [w, 0.15, 2.5], [mid, -0.075, 0], { tint: '#a08bdc', edge: 0.022, rough: 0.6 }), box(engine, [w - 0.2, 1.5, 2.3], [mid, -0.9, 0], { tint: '#6f59b2', edge: 0.022, rough: 0.7 }));
  const letters = LETTERS.map(({ ch, at, k, color }) => {
    const l = letter(engine, ch, color);
    l.home = [X(at), 0, 0];
    l.size = k * U;
    l.put = (p, r = [0, 0, 0], s = [1, 1, 1]) => {
      l.mesh.position.set(...p);
      l.mesh.rotation.set(...r);
      l.mesh.scale.set(...s.map(v => v * l.size));
      l.mesh.visible = true;
    };
    l.mesh.visible = false;
    put(l.mesh);
    return l;
  });
  const words = line(engine, '打開瀏覽器就能玩', '#fbf1dc', 0.0455, [X(middle), -0.86, 1.165]);
  put(words);
  words.light = k => words.traverse(o => { if (o.material) o.material.uniforms.uSelf.value = 0.3 * k; });
  const air = put(dust(engine, { n: 90, range: [16, 6, 7], at: [0, 1.4, -1], size: 0.014, power: 0.42, color: '#c9a8ff' }));
  const bits = put(new Cubes(engine, 900, { lit: true, rough: 0.6 })), glow = put(new Cubes(engine, 900, { power: 1.6 }));
  return { world, put, letters, words, air, bits, glow };
}

/** 從 a 跳到 b：u 是 0 到 1，h 是中間多高 */
const arc = (a, b, u, h) => a.map((v, i) => v + (b[i] - v) * u + (i === 1 ? 4 * h * u * (1 - u) : 0));
/** 字掉下來「砰」：at 落地的時間。落地前從上面掉，落地後壓一下 */
function drop(l, t, at, { high = 4, fall = 0.26, spin = 0 } = {}) {
  if (t < at - fall) return void (l.mesh.visible = false);
  const u = span(t, at - fall, at), k = t > at ? 0.2 * Math.exp(-(t - at) * 11) * Math.cos((t - at) * 30) : -0.12 * u;
  l.put([l.home[0], high * (1 - u * u), l.home[2]], [0, 0, spin * (1 - u)], [1 + k * 0.5, 1 - k, 1 + k * 0.5]);
}
const bang = (add, at, t, from, size = 0.05) => {
  const k = spring(t - from, 3.2, 9) * (1 - smooth(span(t, from + 0.75, from + 0.95)));
  if (t > from && k > 0) glyph(add, 'bang', plus(at, [0, 0.26 * k, 0]), size * k, 0, { X: 0xffd954 });
};

/* ─── 開頭 12 秒 ─── */

export function fetch(engine) {
  const { world, put, letters, words, air, bits, glow } = shelf(engine, 47.4, 4);
  const { cat, dog } = PLAIN;
  const cats = [
    ['p', cat.w, -27.1, 1.08], ['r', cat.w, -18.2, 1.08], ['n', cat.b, -9.6, 1.08], ['q', cat.b, 5.5, TOP], ['k', cat.w, 18.7, TOP],
  ].map(([type, team, at, y], i) => ({ pet: put(new Pet(engine, team, type)), at: [X(at), y, 0], turn: type === 'n' ? 1.2 : 0, i }));
  const thief = put(new Pet(engine, cat.b, 'p')), hero = put(new Pet(engine, dog.w, 'n'));
  const friends = [
    ['p', dog.w, [X(31.8), TOP, 0], 10, 0], ['r', dog.b, [X(-35.2), 0, 0.1], 10.5, 0.25], ['q', dog.w, [X(-2.4), 0, 0.66], 11, 0], ['k', dog.b, [X(12), 0, 0.66], 11.25, 0], ['b', dog.w, [X(25.2), 0, 0.8], 11.5, 1.25],
  ].map(([type, team, at, t0, turn], i) => ({ pet: put(new Pet(engine, team, type)), at, t0, turn, i }));
  const woof = letter(engine, '汪', '#ffd954', { self: 0.5 }), mark = letter(engine, '！', '#ffd954', { self: 0.5 });
  put(woof.mesh, mark.mesh);

  // 字：前五個站好，「棋」跟著狗進來
  letters.slice(0, 5).forEach(l => l.put(l.home));
  const qi = letters[5], spot = [X(42), 0, 0.12], out = [X(55), -2.5, 2.0];
  const LAND = 6, TOSS = 6.5, THUD = 7, BARK = 7.5, WIDE = 8;
  const dirt = puff([qi.home[0], 0, 0.1], ['#cdbcf2', '#f6f1ea', '#a48fe0'], { n: 44, speed: 2.3, up: 2.4, size: 0.055, ring: 0.45 });
  const steps = [puff([...spot], ['#cdbcf2', '#a48fe0'], { n: 18, seed: 4 }), ...friends.map(f => puff(f.at, ['#cdbcf2', '#a48fe0'], { n: 14, seed: f.t0 * 8, up: 1.3 }))];

  return {
    cuts: [WIDE],
    world,
    update(t) {
      air.update(t);
      const wide = t >= WIDE, shock = hop(t, BARK, { ms: 0.34, h: 9, wind: 0.02 });
      // 架子上的貓：先看著空位，狗來了轉頭，叫一聲全部嚇一跳
      const gaze = path(t, [[0, 0.85], [5.6, 0.85], [6, 1.05]]);
      for (const { pet, at, turn, i } of cats) {
        const seen = 0.12 * Math.sin(t * 0.9 + i * 2), look = [t > 11.6 ? 0 : (gaze + seen) * (turn ? 0.3 : 1), 0, t > 10 ? 0.12 * Math.sin(i * 3) : 0];
        const base = idle(t, i + 1, { look, tail: 0.5 }), up = hop(t, BARK + 0.02 * i, { ms: 0.34, h: 8, wind: 0.02 });
        const jump = t > 11.4 ? hop(t, 11.75, { ms: 0.4, h: 9 }) : up;
        pet.place(at, turn).pose({ ...act(base, jump), shut: t > BARK && t < BARK + 0.1 ? false : base.shut, parts: { ...base.parts, cat: { ry: look[0] } } }).shine({ eyes: 0.25 });
      }
      // 坐在空位的黑貓：裝沒事，聽到聲音轉頭，字「砰」在面前跳起來
      const dark = 1 - smooth(span(t, 0.95, 1.5));
      const look = path(t, [[2.6, 0], [2.9, -0.75], [3.5, -0.75], [3.8, 0], [4.7, 0], [4.85, 0.95], [6.2, 0.95], [6.6, 0.6], [6.95, 0.2], [7.2, 1], [9, 1.1]]);
      const tilt = path(t, [[3.9, 0], [4.2, 0.16], [4.6, 0.16], [4.8, 0]]), scare = hop(t, THUD + 0.02, { ms: 0.46, h: 15, wind: 0.01, squash: 0.28 });
      const blink = (t > 0.62 && t < 0.7) || (t > 2.2 && t < 2.32) || (t > 2.42 && t < 2.52) || (t > 4.28 && t < 4.42);
      const calm = idle(t, 0, { look: [look, 0, tilt], blink: false, tail: 0.6 });
      thief.place([X(31.8), 0, -0.42]).pose({ ...act(calm, scare.y > 0 || t > THUD ? scare : { y: 0, sx: 1, sy: 1, fall: 0 }), shut: t < 0.5 || blink }).shine({ eyes: t < 0.5 ? 0 : 0.35 + 2.6 * dark });

      // 狗：從下面跳上來，鼻子上頂著「棋」，頭一甩丟回原位
      const u = span(t, 5.5, LAND), jump = hop(t, 5.5, { ms: LAND - 5.5, h: 0, wind: 0.01, squash: 0.26 });
      const nod = path(t, [[6.2, 0], [6.42, 0.42, ease.out], [6.52, -0.5, ease.in], [6.8, 0]]), bark = t >= BARK ? Math.max(0, Math.sin(span(t, BARK, BARK + 0.24) * Math.PI)) : 0;
      const turn = path(t, [[5.5, -1.15], [6.2, -0.72], [7.2, -0.72], [7.5, -0.55]]), happy = t > THUD ? wag(t, 4.2, 0.75) : wag(t, 2, 0.35);
      const at = arc(out, spot, ease.flat(u), 1.5), again = hop(t, 11.75, { ms: 0.4, h: 9 }), glee = t > 8.4 && t < 9.9 ? hop(t, 8.5 + 0.5 * Math.floor((t - 8.4) / 0.5), { ms: 0.3, h: 4 }) : again;
      hero.visible = t > 5.5;
      hero.place(at, turn).pose({
        whole: { y: glee.y, sx: jump.sx * glee.sx, sy: jump.sy * glee.sy, rx: -0.16 * bark - 0.2 * Math.sin(u * Math.PI) },
        limbs: { head: { rx: nod - 0.34 * bark, y: -1.2 * bark, z: 1.4 * bark, ry: t > WIDE ? 0.3 * Math.sin(t * 2) : 0 }, tail: happy, snout: { sy: 1 + 0.35 * bark }, earL: { rz: -1.2 * Math.max(bark, jump.fall, glee.fall) }, earR: { rz: 1.2 * Math.max(bark, jump.fall, glee.fall) } },
        parts: { pawL: { y: -1.5 * bark }, pawR: { y: -1.5 * bark } }, shut: t > 8.9 && t < 9.02,
      }).shine({ eyes: 0.15 });
      if (t < 5.5) qi.mesh.visible = false;
      else if (t < TOSS) {
        const nose = hero.point(0.5, 22.4, 6);
        qi.put(nose, [0.1 * Math.sin(t * 9), turn * 0.35, 0.14 * Math.sin(t * 11)]);
      } else {
        const v = span(t, TOSS, THUD), from = hero.point(0.5, 22.4, 6), k = t > THUD ? 0.2 * Math.exp(-(t - THUD) * 10) * Math.cos((t - THUD) * 30) : 0;
        qi.put(arc(from, qi.home, v, 0.95), [0, 2 * Math.PI * v, 0], [1 + k * 0.5, 1 - k, 1 + k * 0.5]);
        if (v >= 1) qi.put(qi.home, [0, 0, 0], [1 + k * 0.5, 1 - k, 1 + k * 0.5]);
      }
      // 帶來的朋友：一隻一隻從前面跳上來
      for (const { pet, at: to, t0, turn: face, i } of friends) {
        const v = span(t, t0 - 0.42, t0), h = hop(t, t0 - 0.42, { ms: 0.42, h: 0, wind: 0.01, squash: 0.26 }), last = hop(t, 11.75, { ms: 0.4, h: 9 }), base = idle(t, i * 1.7, { look: [0.25 * Math.sin(t * 1.4 + i), 0, 0], tail: 3.4, blink: false });
        pet.visible = v > 0;
        pet.place(arc([to[0] + 0.3, -1.6, 2.2], to, v, 1.5), face).pose(act(base, t > 11.6 ? last : { y: 0, sx: h.sx, sy: h.sy, fall: h.fall }, { limbs: { ...base.limbs, tail: wag(t + i, 3.6, 0.6) } })).shine({ eyes: 0.15 });
      }
      // 汪！
      const say = spring(t - BARK, 3.4, 10) * (1 - smooth(span(t, 7.9, 8)));
      woof.mesh.visible = mark.mesh.visible = say > 0.01 && !wide;
      woof.mesh.position.set(X(35.2), 1.22, 0.35);
      mark.mesh.position.set(X(39.6), 1.24, 0.35);
      for (const m of [woof.mesh, mark.mesh]) { m.scale.setScalar(0.043 * Math.max(0.001, say)); m.rotation.set(0, -0.1, 0.1 + 0.05 * Math.sin(t * 40) * (1 - span(t, BARK, BARK + 0.4))); }

      words.visible = !wide;   // 標語留到片尾
      words.light(smooth(span(t, 0.95, 1.55)));
      const { cubes, add } = bag(600);
      if (t > BARK && t < BARK + 0.6) for (const k of [0, 0.09, 0.18]) ring(add, plus(hero.point(0.5, 17, 16), [-0.1, 0, 0]), -1.1, span(t, BARK + k, BARK + k + 0.42), [0xffe9a0, 0xffd954], 1);
      if (wide) for (const { at: a, i } of cats) bang(add, plus(a, [0, [0.82, 0.5, 1.02, 1.16, 1.3][i], 0.1]), t, WIDE + 0.12 + i * 0.05, 0.042);
      bang(add, plus([X(31.8), 0, -0.42], [0, 0.98, 0.1]), t, 4.85, 0.036);
      glow.set(cubes);
      bits.set(all(dirt(t - THUD), steps[0](t - LAND), ...friends.map((f, i) => steps[i + 1](t - f.t0))));

      const shake = jolt(t, [[LAND, 0.03], [THUD, 0.1, 0.18], [BARK, 0.05], ...friends.map(f => [f.t0, 0.02])]);
      const close = path(t, [[0, [X(13.3), 1.15, 8.3]], [4.9, [X(24), 0.95, 5.3]], [5.4, [X(29), 1.05, 5.5]], [6.6, [X(31), 1.1, 5.4]], [7.45, [X(32.5), 1.1, 5.0]]]);
      const aim = path(t, [[0, [X(13.3), 0.4, 0]], [4.9, [X(27.5), 0.46, 0]], [5.4, [X(33), 0.62, 0]], [6.6, [X(34.5), 0.72, 0]], [7.45, [X(35.4), 0.84, 0]]]);
      const far = path(t, [[8, [X(5), 1.55, 10.1]], [10, [X(5), 1.4, 9.8]], [11.6, [X(5), 1.3, 9.6]], [12, [X(5), 1.1, 7.8], ease.in]]);
      const lit = smooth(span(t, 0.95, 1.55));
      return layer(SHELF_LIGHT, {
        key: { power: 1.36 * lit }, sky: { power: 0.4 * lit }, rim: { power: 0.6 * lit }, bg: { power: lit },
        cam: wide ? { eye: plus(far, shake), aim: [X(4), 0.36, 0], fov: 30, lens: 0.045, focus: [0, 0.5, 0.3] }
          : { eye: plus(close, shake), aim: plus(aim, shake.map(v => v * 0.5)), fov: 30, lens: 0.05, focus: [aim[0], 0.4, t < 5 ? -0.25 : 0.05] },
        region: wide ? [[X(4), 0.5, 0.2], 5] : [[aim[0], 0.5, 0], 3.6],
        post: { fade: t < 0.35 ? 1 - span(t, 0.05, 0.35) : 0 },
      });
    },
    text(g, t) {
      caption(g, '上次，', t, { x: 690, y: 66, px: 5, from: 1.5, to: 4.7, each: 0.1 });
      caption(g, '貓把棋推下去了。', t, { x: 690, y: 138, px: 5, from: 2, to: 4.7, mark: '棋', each: 0.08 });
      caption(g, '這次，狗撿回來了。', t, { x: 640, y: 560, align: 'center', from: 8.25, to: 9.9, mark: '狗', each: 0.07 });
      caption(g, '還帶了朋友。', t, { x: 640, y: 560, align: 'center', from: 10.05, to: 11.8, each: 0.07 });
    },
  };
}

/* ─── 結尾 13 秒 ─── */

export function title(engine) {
  const { world, put, letters, words, air, bits, glow } = shelf(engine, 58, 9);
  const { cat, dog } = PLAIN;
  // 字落地的時間；「2」落地；黑貓溜上來；開始推；「2」過了邊緣；狗跳下去撿
  const HITS = [0, 0.25, 0.5, 1, 1.25, 1.5], TWO = 5, SNEAK = 8.6, PUSH = 9.5, OFF = 10.25, FETCH = 11;
  const cast = [
    ['p', cat.w, -27.1, 1.08, 2, 0], ['r', dog.w, -18.2, 1.08, 2.25, 0], ['n', cat.b, -9.6, 1.08, 2.5, 1.1], ['q', dog.b, 5.5, TOP, 3, 0], ['k', cat.w, 18.7, TOP, 3.25, 0], ['p', dog.w, 31.8, TOP, 3.5, 0],
  ].map(([type, team, at, y, t0, turn], i) => ({ pet: put(new Pet(engine, team, type)), at: [X(at), y, 0], t0, turn, i, species: team.look.pet }));
  const two = letters[6], thief = put(new Pet(engine, cat.b, 'p'));
  const dirt = [...HITS.map((at, i) => puff([letters[i].home[0], 0, 0.1], [LETTERS[i].color, '#cdbcf2'], { n: 20, seed: i * 9, speed: 1.6 })), puff([two.home[0], 0, 0.1], [YELLOW, '#fff3b8', '#cdbcf2'], { n: 80, speed: 3.4, up: 3.6, size: 0.07, ring: 0.5, life: 1.2 })];
  const gold = Array.from({ length: 90 }, (_, i) => ({ a: rnd(i) * 7, r: 0.5 + rnd(i + 200) * 2.6, h: 2 + rnd(i + 400) * 2.4, s: 0.03 + 0.035 * rnd(i + 600), c: ['#ffd954', '#ff9ec2', '#8fd3ff', '#ffffff', '#b48cff'][i % 5] }));

  return {
    world,
    update(t) {
      air.update(t + 40);
      HITS.forEach((at, i) => drop(letters[i], t, at));
      drop(two, t, TWO, { high: 5, fall: 0.3 });
      // 黑貓在後面推：推一下、停一下，第三下過了邊緣，往前翻下去
      const slide = path(t, [[PUSH, 0], [PUSH + 0.1, 0.16, ease.out], [PUSH + 0.3, 0.16], [PUSH + 0.4, 0.36, ease.out], [PUSH + 0.55, 0.36], [OFF, 1.0, ease.in]]), gone = Math.max(0, t - OFF);
      if (t > PUSH) two.put([two.home[0] + 0.5 * gone, -5.2 * gone * gone, slide + 1.9 * gone], [2.6 * gone + 0.06 * Math.sin(slide * 40), 0.3 * gone, -0.5 * gone]);
      const up = span(t, SNEAK, SNEAK + 0.4), sneak = hop(t, SNEAK, { ms: 0.4, h: 0, wind: 0.01, squash: 0.2 });
      const guilty = path(t, [[SNEAK + 0.5, 0], [SNEAK + 0.6, -0.7], [SNEAK + 0.75, -0.7], [SNEAK + 0.85, 0], [10.6, 0], [10.72, -0.8], [10.9, -0.8], [11, 0]]);
      const lean = path(t, [[PUSH - 0.12, 0], [PUSH, 0.22], [PUSH + 0.2, 0.05], [PUSH + 0.32, 0.24], [PUSH + 0.5, 0.05], [OFF - 0.1, 0.3], [OFF + 0.25, 0]]);
      const calm = idle(t, 0, { look: [guilty, 0, path(t, [[11.05, 0], [11.2, 0.16]])], blink: false, tail: 0.8 });
      thief.visible = up > 0;
      thief.place(arc([two.home[0], -1.1, -1.7], [two.home[0], 0, -0.46 + 0.7 * lean], up, 0.35)).pose({ ...calm, whole: { ...calm.whole, sx: sneak.sx, sy: sneak.sy, rx: lean }, shut: (t > 11.25 && t < 11.36) || (t > 11.46 && t < 11.56) }).shine({ eyes: 0.5 });

      const bounce = hop(t, TWO + 0.02, { ms: 0.5, h: 14, wind: 0.01, squash: 0.28 });
      for (const { pet, at, t0, turn, i, species } of cast) {
        const v = span(t, t0 - 0.36, t0), h = hop(t, t0 - 0.36, { ms: 0.36, h: 0, wind: 0.01, squash: 0.28 }), toTwo = species === 'dog' ? 0.8 : 0.62;
        const look = path(t, [[3.9, 0], [4.2, toTwo], [6, toTwo], [6.4, 0.1 * Math.sin(i * 4)], [9.4, 0], [9.7, toTwo]]);
        const down = path(t, [[OFF, 0], [OFF + 0.3, 0.32]]);
        const base = idle(t, i * 1.3, { look: [turn ? look * 0.2 : look, turn ? 0 : down, 0], tail: species === 'dog' ? 2.6 : 0.6, blink: t < 9 });
        const sway = t > 5.6 && t < 9 ? hop(t, 6 + Math.floor((t - 5.9 - (i % 2) * 0.5) / 1) + (i % 2) * 0.5, { ms: 0.3, h: 3, squash: 0.12 }) : null;
        const hot = t > TWO && t < TWO + 0.9 ? bounce : sway ?? { y: 0, sx: h.sx, sy: h.sy, fall: h.fall };
        // 結尾：狗跳下去撿
        const dive = i === 5 ? span(t, FETCH, FETCH + 0.6) : 0, ready = i === 5 ? hop(t, FETCH, { ms: 0.6, h: 0, wind: 0.3, squash: 0.32 }) : null;
        pet.visible = v > 0;
        const where = dive > 0 ? arc(at, [X(46), -2.7, 2.7], dive, 1.1) : arc([at[0] - 0.4, at[1] + 2.6, 0.9], at, v, 0.5);
        pet.place(where, i === 5 ? turn + 0.6 * smooth(span(t, 10.6, 10.8)) : turn)
          .pose({ ...act(base, ready && t > FETCH - 0.3 ? ready : hot), parts: { ...base.parts, cat: { ry: look } } }).shine({ eyes: 0.2 });
      }
      // 架子前面的字
      words.chars.forEach((m, i) => { const k = spring(t - 5.7 - i * 0.07, 3, 10); m.scale.setScalar(Math.max(0.001, k)); });
      words.visible = t > 5.65;

      bits.set(all(...HITS.map((at, i) => dirt[i](t - at)), dirt[6](t - TWO)));
      const s = t - TWO;
      glow.set(s < 0 || s > 2.6 ? [] : gold.map(({ a, r, h, s: size, c }, i) => {
        const e = 1 - Math.exp(-s * 3.2);
        return { p: [two.home[0] + Math.cos(a) * r * e * 1.5, 0.6 + h * e - 0.9 * s * s, Math.sin(a) * r * e * 0.8 - 0.2], s: size * (1 - span(s, 1.4, 2.6)), r: [s * 5 + i, s * 4, 0], color: c };
      }), 0.7);

      const shake = jolt(t, [...HITS.map(at => [at, 0.035, 0.1]), [TWO, 0.16, 0.2]]);
      const eye = path(t, [[0, [X(-14), 0.95, 6.6]], [1.7, [X(4), 1.1, 8.6]], [3.6, [X(3), 1.15, 8.9]], [4.8, [X(28), 1.05, 6.4]], [5.02, [X(28), 1.05, 6.4]], [5.7, [X(8.4), 1.35, 11.1], ease.out], [8.6, [X(8.4), 1.2, 10.5]], [9.7, [X(27), 1.1, 7.2]], [12, [X(31), 1.05, 6.7]]]);
      const aim = path(t, [[0, [X(-16), 0.55, 0]], [1.7, [X(3), 0.55, 0]], [3.6, [X(3), 0.6, 0]], [4.8, [X(35), 0.75, 0]], [5.02, [X(35), 0.75, 0]], [5.7, [X(8.7), 0.3, 0], ease.out], [8.6, [X(8.7), 0.32, 0]], [9.7, [X(33), 0.5, 0]], [12, [X(36), 0.46, 0]]]);
      return layer(SHELF_LIGHT, {
        cam: { eye: plus(eye, shake), aim: plus(aim, shake.map(v => v * 0.4)), fov: 30, lens: 0.04, focus: [aim[0], 0.5, 0.1] },
        region: [[aim[0], 0.6, 0], t > 5 && t < 9.4 ? 5.6 : 4.4],
        post: { fade: t >= 11.7 ? 1 : 0 },
      });
    },
  };
}
