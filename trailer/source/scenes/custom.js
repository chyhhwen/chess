// 自定義：換顏色、換裝飾、大廳的卡片（真的截圖，ui/step-*.png）、兩隊對陣
import { GEARS } from '../../../js/look.js';
import { attackPose } from '../../../js/act3d.js';
import { cinePlan } from '../../../js/cine3d.js';
import { spellAt } from '../../../js/spell3d.js';
import { T } from '../engine.js';
import { Cubes, Pet, all, box, layersGeometry, puff, wag } from '../props.js';
import { NIGHT, act, caption, ease, hop, idle, jolt, layer, look, path, picture, plus, set, smooth, span, studioLight, team } from '../kit.js';
import { arena } from './battle.js';

const { sin, cos, PI, floor, min, max } = Math;

/* ─── 換顏色、換裝飾。4 秒，每 0.25 秒換一次 ─── */

/** 每隔多久換一次（秒） */
export const FLIP = 0.25;
const FURS = [
  ['#ffb3d1', '#e0679a'], ['#8fd3ff', '#3f86c9'], ['#ffe27a', '#e09a2c'], ['#a8f0c0', '#3f9f6a'], ['#ffb27a', '#cf5f2c'], ['#cdb4ff', '#7d5bd6'], ['#ff9c94', '#c23f4a'], ['#9defe6', '#2f9a94'],
];
const TRIM = { collar: '#ffcc33', scarf: '#e8443a', bowtie: '#2f7fe0', cape: '#7a4be0', shades: '#1c1c26', wings: '#ffffff', flower: '#ff7fb0', party: '#3fc46a', tophat: '#26262f', phones: '#ff8a3c' };
const WEAR = ['scarf', 'shades', 'party', 'cape', 'phones', 'wings', 'tophat', 'bowtie', 'flower', 'collar'];

export function custom(engine) {
  const color = '#efe6d2', { world, put } = set(engine.backdrop(), engine.studio({ gloss: 0.4, shade: 0.8 }));
  const ROW = [['cat', 'p', -2.3, 0.3], ['dog', 'n', -1.2, 0.5], ['cat', 'b', 0, 0.75], ['dog', 'p', 1.15, -0.25], ['cat', 'n', 2.3, -0.5]];
  // 前 8 次換顏色（顏色一格一格往右傳），後 8 次換裝飾
  const steps = Array.from({ length: 16 }, (_, k) => ROW.map(([pet, type], i) => {
    const [fur, mark] = FURS[((k < 8 ? 7 - k : 0) + i * 3) % 8], gear = k < 8 ? 'none' : WEAR[(k - 8 + i * 2) % 10];
    const which = gear !== 'none' && GEARS[gear].hat && type === 'k' ? 'cape' : gear;
    return put(new Pet(engine, team(look(pet, { fur, mark }, { [type]: { gear: which, color: TRIM[which] ?? '#ffffff' } }), 'w'), type));
  }));
  const pop = put(new Cubes(engine, 500, { lit: true, self: 0.3 }));
  const light = layer(studioLight(color, '#d2c3a4'), { bg: { power: 0.86 } });

  return {
    world,
    update(t) {
      const k = min(15, max(0, floor(t / FLIP + 1e-6))), s = t - k * FLIP, bits = [];
      steps.forEach((row, j) => row.forEach((pet, i) => {
        pet.visible = j === k;
        if (j !== k) return;
        const [kind, , x, turn] = ROW[i], big = 0.2 * Math.exp(-s * 16) * cos(s * 34), bounce = hop(t, floor(t / 0.5) * 0.5 + (i % 2) * 0.0, { ms: 0.3, h: (floor(t / 0.5) + i) % 2 ? 6 : 1.5, wind: 0.05, squash: 0.14 });
        const base = idle(t, i * 0.7, { look: [0.15 * sin(t * 3 + i), 0, 0], tail: kind === 'dog' ? 3.6 : 1.4, blink: false });
        pet.place([x, 0, i % 2 ? -0.15 : 0.15], turn).pose(act(base, { ...bounce, sx: bounce.sx * (1 - big * 0.5), sy: bounce.sy * (1 + big) })).shine({ eyes: 0.15 });
      }));
      for (let j = max(0, k - 2); j <= k; j++) {
        ROW.forEach(([, , x], i) => {
          if ((i + j) % 2) return;
          bits.push(...puffs[i](t - j * FLIP).map(c => ({ ...c, color: j < 8 ? FURS[(7 - j + i * 3) % 8][0] : c.color })));
          void x;
        });
      }
      pop.set(bits);
      const near = smooth(span(t, 1.85, 2.15));
      return layer(light, {
        cam: { eye: [path(t, [[0, 0.45], [2, 0.1], [4, -0.35]]), 1.1, 7.25 - 0.15 * near - 0.12 * (t % 2)], aim: [0.02, 0.86, 0], fov: 27, lens: 0.03, focus: [0, 0.6, 0.4] },
        region: [[0, 0.7, 0], 3.7],
      });
    },
    text(g, t) {
      const ink = { color: '#3b2b4c', shadow: null, px: 10, y: 56, x: 640, align: 'center', each: 0.05, out: 0.001 };
      caption(g, '換顏色。', t, { ...ink, from: 0.02, to: 1.98 });
      caption(g, '換裝飾。', t, { ...ink, from: 2.02, to: 3.99 });
    },
  };
}
const puffs = [-2.3, -1.2, 0, 1.15, 2.3].map((x, i) => puff([x, 0.5, 0.1], ['#ffffff', '#ffd954', '#ff9ec2', '#8fd3ff'], { n: 12, seed: i * 13, speed: 1.6, up: 2.4, size: 0.06, life: 0.5 }));

/* ─── 大廳的「自定義」卡片。4 秒 ─── */

/** 卡片上按哪裡（從左上角算的比例）、什麼時候按 */
export const CLICKS = [
  { at: 0.5, spot: [0.723, 0.471] }, { at: 1, spot: [0.112, 0.595] }, { at: 1.5, spot: [0.45, 0.595] }, { at: 2, spot: [0.45, 0.722] }, { at: 2.5, spot: [0.888, 0.722] }, { at: 3, spot: [0.36, 0.852] }, { at: 3.5, spot: [0.859, 0.852] },
];

export async function panel(engine) {
  const maps = await Promise.all([0, 1, 2, 3, 4, 5, 6].map(i => picture(`step-${i}.png`)));
  const { world, put, air } = arena(engine, 8), H = 3.3, W = H * maps[0].image.width / maps[0].image.height;
  // 卡片：一塊有厚度的板子，正面貼截圖（右邊那一條捲軸不要）
  const frame = new T.Group();
  put(frame);
  const faces = maps.map((texture, i) => {
    const m = box(engine, [W, H, 0.09], [0, 0, 0], { edge: 0.02, map: { texture, rect: [0.004, 0.004, 0.992, 0.992] }, self: 0.62, rough: 1, gloss: 0 });
    m.position.z = 0.02 + i * 0.0001;
    frame.add(m);
    return m;
  });
  frame.add(box(engine, [W + 0.1, H + 0.1, 0.1], [0, 0, -0.03], { tint: '#a597df', edge: 0.03, rough: 0.4 }));
  // 滑鼠游標是一隻貓掌
  const hand = new T.Group(), pal = team(look('cat', { fur: '#ffb27a', mark: '#cf5f2c' }), 'w').pieces.p.palette;
  const pad = new T.Mesh(layersGeometry([
    [[[-4, 3, 8, 60, 'F']], [6, 14, 22, 30].map(y => [-4, y, 8, 3, 'Mk']), [], { half: 3 }],                 // 手臂，有虎斑
    [[[-6, -8, 12, 12, 'W'], [-5, 4, 10, 1, 'W']], [], [], { half: 4 }],                                          // 白手套
    [[[-6, -11, 3, 4, 'W'], [-2, -13, 4, 6, 'W'], [3, -11, 3, 4, 'W']], [], [], { half: 3 }],                      // 三根指頭
    [[[-3, -9, 1, 5, 'D'], [2, -9, 1, 5, 'D']], [], [], { z: 4, half: 1 }],                                        // 指縫
  ], pal), engine.solid({ colors: true, rough: 0.6, self: 0.06 }));
  hand.add(pad);
  pad.scale.setScalar(0.03);
  pad.position.set(0, -12 * 0.03, 0);
  put(hand);
  // 右邊：照卡片上的樣子換的士兵，站在台子上
  const DOG = { fur: '#8fd3ff', mark: '#3f86c9' }, wear = c => ({ p: { gear: 'party', color: c, move: 'bone' } });
  const LOOKS = [look('cat'), look('dog'), look('dog', { fur: '#ff9ec2', mark: '#d85a8f' }), look('dog', DOG), look('dog', DOG, wear('#e05a5a')), look('dog', DOG, wear('#a56bff')), look('dog', DOG, wear('#a56bff'))];
  const pawns = LOOKS.map(l => put(new Pet(engine, team(l, 'w'), 'p'))), AT = [1.75, 0.34, 0.2];
  put(box(engine, [1.7, 0.34, 1.6], [AT[0], 0.17, AT[2]], { tint: '#6d56b8', edge: 0.035, rough: 0.45 }), box(engine, [1.4, 0.05, 1.3], [AT[0], 0.35, AT[2]], { tint: '#efe3cb', edge: 0.02 }));
  const bits = put(new Cubes(engine, 400, { lit: true, self: 0.2 })), things = put(new Cubes(engine, 400, { lit: true, self: 0.2 }));
  const pops = CLICKS.map((c, i) => puff([AT[0], 0.85, AT[2] + 0.1], [['#ffffff', '#ffd9a0'], ['#ff9ec2', '#ffffff'], ['#8fd3ff', '#ffffff'], ['#e05a5a', '#ffd954'], ['#a56bff', '#ffffff'], ['#fff1cf', '#d9bd86'], ['#ffd954', '#ffffff']][i], { n: 22, seed: i * 17, speed: 1.9, up: 2.2, size: 0.055, life: 0.6 }));
  const plan = cinePlan({ windup: 700, fly: 420, react: 860, hop: 400 }), from = [AT[0], AT[2]], to = [0.55, 6.1];   // 骨頭往鏡頭丟

  return {
    world,
    update(t) {
      air.update(t + 30);
      const step = CLICKS.slice(0, 6).filter(c => t >= c.at).length, last = CLICKS[CLICKS.filter(c => t >= c.at).length - 1];
      const rise = ease.out(span(t, 0, 0.4)), press = last ? Math.exp(-(t - last.at) * 14) : 0;
      frame.position.set(-1.62, 1.83 - 1.2 * (1 - rise), 0);
      frame.rotation.set(-0.02 + 0.012 * press, 0.24 + 0.1 * (1 - rise) + 0.012 * sin(t * 1.3), 0);
      faces.forEach((m, i) => { m.visible = i === step; });
      frame.updateMatrixWorld(true);
      // 貓掌：移到下一個要按的地方，按下去、彈起來
      const next = CLICKS.find(c => t < c.at + 0.08) ?? CLICKS[6], i = CLICKS.indexOf(next), prev = CLICKS[i - 1] ?? { at: 0, spot: [0.5, 1.15] };
      const go = ease.both(span(t, prev.at + 0.1, next.at - 0.08)), spot = prev.spot.map((v, k) => v + (next.spot[k] - v) * go), touch = Math.max(0, 1 - Math.abs(t - next.at) / 0.08, prev.at ? 1 - Math.abs(t - prev.at) / 0.1 : 0);
      const tip = frame.localToWorld(new T.Vector3((spot[0] - 0.5) * W, (0.5 - spot[1]) * H, 0.2 + 0.24 * (1 - touch) + 0.12 * sin(PI * go)));
      hand.position.copy(tip);
      hand.rotation.set(-0.42, 0.24, -0.22);
      hand.visible = t < 3.72;

      const pet = pawns[step], shot = CLICKS[6].at, u = plan.cast - 60 + (t - shot) * 1000, casting = t > shot - 0.02, jump = last && last.at < shot ? hop(t, last.at + 0.01, { ms: 0.3, h: 6, wind: 0.01, squash: 0.2 }) : { y: 0, sx: 1, sy: 1, fall: 0 };
      const s = last ? t - last.at : 9, big = 0.2 * Math.exp(-s * 14) * cos(s * 32);
      pawns.forEach(p => { p.visible = p === pet; });
      const base = idle(t, 1, { look: [path(t, [[0, -0.35], [3.3, -0.35], [3.5, 0]]), 0, 0], tail: step ? 3.4 : 0.8 });
      pet.place(AT, 0.1 + 0.12 * sin(t * 2) * (casting ? 0 : 1), 1.45);
      if (casting) pet.pose({ ...attackPose('p', min(0.99, max(0, (u - plan.windup) / plan.act))), limbs: { tail: wag(t, 5, 0.6), earL: { rz: -0.8 }, earR: { rz: 0.8 } } });
      else pet.pose(act(base, { ...jump, sx: jump.sx * (1 - big * 0.5), sy: jump.sy * (1 + big) }));
      pet.shine({ eyes: 0.15 });
      things.set(casting ? spellAt('bone', plan, u, from, to).cubes.map(c => ({ ...c, p: plus(c.p, [0, AT[1], 0]) })) : []);
      bits.set(all(...pops.map((p, k) => p(t - CLICKS[k].at))));
      const shake = jolt(t, CLICKS.map(c => [c.at, 0.012, 0.08]));
      return layer(NIGHT, {
        cam: { eye: plus([path(t, [[0, 0.25], [4, 0.1]]), 1.6, path(t, [[0, 7.6], [3.4, 7.25], [4, 6.95]])], shake), aim: [0.1, 1.68, 0], fov: 30, lens: 0.035, focus: [AT[0], 0.8, 0.3] },
        key: { at: [-2.5, 6, 7.5], to: [0.6, 0.8, 0], power: 1.0 }, region: [[0.2, 1.4, 0.2], 3.6],
        points: [{ at: [AT[0], 2.6, 1.6], color: '#fff0d8', power: 1.1, reach: 2.6 }],
      });
    },
    text(g, t) {
      caption(g, '都在', t, { x: 690, y: 92, px: 6, from: 0.2, to: 3.45, each: 0.09 });
      caption(g, '「自定義」裡。', t, { x: 656, y: 180, px: 6, from: 0.45, to: 3.45, each: 0.07, mark: '自定義' });
      caption(g, '試招！', t, { x: 800, y: 120, px: 9, from: 3.5, to: 4, each: 0.03, color: '#ffd954' });
    },
  };
}

/* ─── 你的隊伍，你作主。4 秒 ─── */

export function armies(engine) {
  const { world, put, air } = arena(engine, 9);
  const pink = team(look('cat', { fur: '#ffb9d6', mark: '#e0679a', eyes: '#3f9fe0' }, { p: { gear: 'flower', color: '#ffd954' }, n: { gear: 'wings', color: '#ffffff' }, b: { gear: 'shades', color: '#20202a' }, r: { gear: 'cape', color: '#a56bff' }, q: { gear: 'cape', color: '#d8407f' }, k: { gear: 'cape', color: '#7a4be0' } }), 'w');
  const blue = team(look('dog', { fur: '#2c4f8f', mark: '#1b2f5c', eyes: '#ffd23e' }, { p: { gear: 'tophat', color: '#e8443a' }, n: { gear: 'scarf', color: '#ffcc33' }, b: { gear: 'phones', color: '#3fd0c0' }, r: { gear: 'collar', color: '#ffcc33' }, q: { gear: 'wings', color: '#dfe8ff' }, k: { gear: 'shades', color: '#12121a' } }), 'b');
  // 貓在左邊、狗在右邊，面對面；士兵一排、後面一排
  const men = [[pink, -1], [blue, 1]].flatMap(([tm, side]) => [
    ...[0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ type: 'p', x: side * 2.5, z: i - 3.5 })), ...[...'rnbqkbnr'].map((type, i) => ({ type, x: side * 3.5, z: i - 3.5 })),
  ].map((m, i) => ({ ...m, side, i, pet: put(new Pet(engine, tm, m.type)) })));

  return {
    world,
    update(t) {
      air.update(t + 50);
      for (const { pet, type, x, z, side, i } of men) {
        const wave = 0.03 * (3.5 - z), mine = side < 0 ? [0.5, 1, 3, 3.5] : [2.5, 3, 3.5], at = mine.findLast(a => t >= a + wave - 0.08), h = at === undefined ? { y: 0, sx: 1, sy: 1, fall: 0 } : hop(t, at + wave, { ms: 0.3, h: type === 'p' ? 7 : 5 });
        const glare = t > 3 ? 0.12 : 0, base = idle(t, i * 0.7 + side, { tail: side > 0 ? 2.8 : 0.9, look: [0, 0, 0] });
        // 最後兩隊的士兵各往前一格，頂在一起瞪
        const step = type === 'p' ? smooth(span(t, (side < 0 ? 3 : 3.5) + wave, (side < 0 ? 3.3 : 3.8) + wave)) : 0;
        const face = side < 0 ? PI / 2 : -PI / 2, open = path(t, [[0, 0.95], [2, 0.95], [2.9, 0.45]]);
        pet.place([x - side * (step + 0.12 * glare), 0, z], face + side * open).pose({ ...act(base, h), whole: { y: h.y, sx: h.sx, sy: h.sy, ...(type === 'b' ? { rz: -glare } : { rx: glare }) } }).shine({ eyes: 0.35 });
      }
      const eye = path(t, [[0, [-0.7, 0.95, 5.2]], [1.8, [-1.0, 1.1, 4.4]], [2.35, [1.3, 1.1, 4.5]], [2.75, [1.0, 1.15, 5.0]], [3.3, [0, 2.5, 11.2]], [4, [0, 2.2, 10.4]]]);
      const aim = path(t, [[0, [-3.1, 0.75, 0.6]], [1.8, [-2.9, 0.8, 1.2]], [2.35, [3.0, 0.8, 1.2]], [2.75, [2.5, 0.8, 0.9]], [3.3, [0, 0.95, 0]], [4, [0, 0.9, 0]]]);
      return layer(NIGHT, {
        cam: { eye, aim, fov: 34, lens: 0.05, focus: path(t, [[0, [-2.7, 0.5, 2.2]], [1.8, [-2.7, 0.5, 2.2]], [2.35, [2.7, 0.5, 2.2]], [3.35, [0, 0.5, 1.6]]]) },
        key: { at: [aim[0] * 0.5 - 1.5, 7, 7], to: [aim[0] * 0.8, 0.3, 0], power: 1.15 }, region: [[aim[0] * 0.8, 0.5, 0.4], t > 2.7 ? 5.8 : 4.4],
      });
    },
    text(g, t) {
      caption(g, '你的隊伍，', t, { x: 640, y: 60, px: 8, align: 'center', from: 0.1, to: 1.95, each: 0.07 });
      caption(g, '你作主。', t, { x: 640, y: 60, px: 8, align: 'center', from: 2.3, to: 3.95, each: 0.07, mark: '你' });
    },
  };
}
