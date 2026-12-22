// 連線對戰（螢幕上是真的截圖：同一盤棋，電腦、手機兩邊）和「貓派，還是狗派？」
import { T } from '../engine.js';
import { Cubes, Pet, all, box, dust, layersGeometry, puff } from '../props.js';
import { NIGHT, act, caption, hop, idle, jolt, layer, look, path, picture, plus, rnd, set, smooth, span, spring, team } from '../kit.js';

const { sin, cos, PI, max, min } = Math;

/** 第幾步在第幾秒走（貓先走，一人一步）：走的那一邊馬上換畫面，另一邊等毛線傳過去 */
export const MOVES_AT = [0.75, 2, 3, 3.5, 4, 4.5, 5], LAG = 0.2;
/** 吵架：[第幾秒, 哪一邊, 表情] */
export const FACES = [[6, 'cat', 'angry'], [6.5, 'dog', 'surprised'], [7, 'cat', 'happy'], [7.5, 'dog', 'angry']];

export async function online(engine) {
  const load = name => Promise.all([0, 1, 2, 3, 4, 5, 6, 7].map(i => picture(`${name}-${i}.png`)));
  const [desk, phone] = await Promise.all([load('desk'), load('phone')]);
  const { world, put } = set(engine.backdrop());
  put(box(engine, [15, 0.3, 5], [0, -0.15, 0], { tint: '#6f5ab4', edge: 0.03, rough: 0.35, gloss: 0.8, floor: true, layer: 2 }));
  const air = put(dust(engine, { n: 70, range: [13, 5, 5], at: [0, 2, -2.5], size: 0.014, power: 0.4, color: '#c9a8ff' }));

  /** 一台裝置：外殼、會換的畫面。w、h 是畫面多大，cut 是截圖要用哪一塊 [左, 下, 寬, 高]（比例） */
  const device = (pics, w, h, rim, cut) => {
    const g = new T.Group();
    g.add(box(engine, [w + rim * 2, h + rim * 2, 0.12], [0, 0, 0], { tint: '#22202c', edge: 0.03, rough: 0.35, gloss: 0.6 }));
    g.pics = pics.map((texture, i) => {
      const m = box(engine, [w, h, 0.02], [0, 0, 0.055 + i * 0.0002], { edge: 0.004, bevelK: 0, map: { texture, rect: cut }, self: 0.7, rough: 1, gloss: 0 });
      g.add(m);
      return m;
    });
    g.show = k => g.pics.forEach((m, i) => { m.visible = i === k; });
    put(g);
    return g;
  };
  const DW = 3.72, DH = 2.32, PH = 2.06, PW = PH * 858 / 1716;
  const screen = device(desk, DW, DH, 0.09, [0, 0.03, 0.985, 0.97]), mobile = device(phone, PW, PH, 0.06, [0, 0.025, 1, 0.975]);
  screen.position.set(-1.55, 1.78, -0.35);
  screen.rotation.set(-0.03, 0.2, 0);
  mobile.position.set(1.75, 1.14, 0.35);
  mobile.rotation.set(-0.1, -0.26, 0);
  put(box(engine, [0.42, 0.62, 0.12], [-1.62, 0.3, -0.5], { tint: '#3a3648', edge: 0.03 }), box(engine, [1.5, 0.07, 0.8], [-1.62, 0.035, -0.45], { tint: '#3a3648', edge: 0.03 }), box(engine, [0.8, 0.12, 0.5], [1.74, 0.06, 0.28], { tint: '#3a3648', edge: 0.03 }));

  const cats = team(look('cat', {}, { p: { gear: 'scarf', color: '#e0503f' }, n: { gear: 'cape', color: '#7a5be0' } }), 'w'), dogs = team(look('dog', {}, { p: { gear: 'party', color: '#ff7fb0' }, k: { gear: 'shades', color: '#101018' } }), 'b');
  const cat = put(new Pet(engine, cats, 'p')), dog = put(new Pet(engine, dogs, 'p'));
  const CAT = [-0.5, 3.03, -0.5], DOG = [2.95, 0, 0.45];
  const yarn = put(new Cubes(engine, 420, { lit: true, self: 0.3, rough: 0.8 })), glow = put(new Cubes(engine, 200, { power: 1.7 })), bits = put(new Cubes(engine, 300, { lit: true, self: 0.25 }));
  // 吵架的臉：表情的像素圖長出一點厚度
  const faces = FACES.map(([at, who, mood], i) => {
    const tm = who === 'cat' ? cats : dogs, m = new T.Mesh(layersGeometry(tm.emotes[mood].map(([p, d = [], b = []]) => [p, d, b, { half: 2 }]), tm.emotePalette), engine.solid({ colors: true, rough: 0.55, self: 0.12 })), g = new T.Group();
    m.position.set(-0.5, -7.5, 0);
    g.add(m);
    put(g);
    return { g, at, who, i, until: FACES[i + 2]?.[0] ?? 99 };
  });
  const burst = FACES.map(([, who], i) => puff([who === 'cat' ? -1.35 : 1.35, 1.5, 3], ['#ff5a66', '#ffd954', '#ffffff'], { n: 26, seed: i * 19, speed: 3, up: 2.6, size: 0.06, life: 0.5 }));

  return {
    world,
    update(t) {
      air.update(t + 60);
      // 換畫面
      const seen = MOVES_AT.filter((a, i) => t >= a + (i % 2 ? 0 : LAG)).length;   // 貓走的步，狗那邊晚一點看到
      const own = MOVES_AT.filter((a, i) => t >= a + (i % 2 ? LAG : 0)).length;
      screen.show(min(7, own));
      mobile.show(min(7, seen));
      const turns = side => MOVES_AT.filter((_, i) => i % 2 === (side === 'cat' ? 0 : 1)), last = side => turns(side).findLast(a => t >= a - 0.1);
      const talk = side => FACES.filter(f => f[1] === side).map(f => f[0]).findLast(a => t >= a - 0.1);
      const pose = (side, i) => { const a = talk(side) ?? last(side); return a === undefined ? { y: 0, sx: 1, sy: 1, fall: 0 } : hop(t, a, { ms: 0.32, h: 8 }); };
      cat.place(CAT, 0.12).pose(act(idle(t, 2, { look: [path(t, [[0, 0.1], [2.2, 0.1], [2.5, 0.75], [5.6, 0.75], [6, 0.9]]), 0.12, 0], tail: 0.9 }), pose('cat'))).shine({ eyes: 0.2 });
      dog.place(DOG, -0.5, 1.12).pose(act(idle(t, 4, { look: [path(t, [[0, 0.1], [2.8, 0.2], [3.1, -0.5]]), path(t, [[2.8, 0], [3.1, -0.3]]), 0], tail: 3.8 }), pose('dog'))).shine({ eyes: 0.25 });

      // 毛線：從貓手上垂下來、拉到狗嘴上，走一步就有一團光順著傳過去
      const a = cat.point(4.5, 3, 5), b = dog.point(-1, 9.5, 8), n = 210, sway = 0.05 * sin(t * 2.2), show = smooth(span(t, 0, 0.3)), line = [], sparks = [];
      const at = u => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - 0.62 * 4 * u * (1 - u) * (1 + sway), a[2] + (b[2] - a[2]) * u + 0.75 * sin(PI * u) + sway * sin(PI * u * 2)];
      const pulses = MOVES_AT.map((m, i) => [span(t, m, m + LAG), i % 2 ? -1 : 1]).filter(([u]) => u > 0 && u < 1).map(([u, dir]) => (dir > 0 ? u : 1 - u));
      for (let i = 0; i < n * show; i++) {
        const u = i / n, near = max(0, ...pulses.map(p => 1 - Math.abs(p - u) * 14));
        const p = at(u), twist = i * 0.9;
        line.push({ p: [p[0], p[1] + 0.012 * sin(twist), p[2] + 0.012 * cos(twist)], s: 0.04 * (1 + 1.1 * near), r: [0, 0, twist], color: near > 0.05 ? '#ffe0f2' : i % 6 < 3 ? '#ff6fb8' : '#f04a9c' });
        if (near > 0.3) sparks.push({ p: plus(p, [0.05 * sin(i * 7), 0.05 * cos(i * 5), 0.05]), s: 0.05 * near, r: [i, t * 9, 0], color: i % 2 ? '#ffffff' : '#ff9ad5' });
      }
      yarn.set(line);
      glow.set(sparks);

      // 表情：彈出來、晃，下一張來的時候飛走
      for (const { g, at: when, who, i, until } of faces) {
        const k = spring(t - when, 2.8, 8), off = span(t, until, until + 0.18), s = 0.108 * k * (1 - off), side = who === 'cat' ? -1 : 1;
        g.visible = t >= when && s > 0.002;
        g.position.set(side * (1.33 + 0.5 * off), 1.5 + 0.05 * sin(t * 6 + i) + 0.8 * off, 3);
        g.rotation.set(0.04 * sin(t * 5), side * -0.28 + 1.6 * (1 - Math.min(1, k)) * side, side * 0.05 + 0.06 * sin(t * 26) * Math.exp(-(t - when) * 5));
        g.scale.setScalar(max(0.0001, s));
      }
      bits.set(all(...burst.map((f, i) => f(t - FACES[i][0]))));

      const quarrel = smooth(span(t, 5.6, 6));
      const eye = path(t, [[0, [-0.4, 2.45, 6.6]], [1.4, [-0.6, 2.4, 6.0]], [2, [2.0, 1.45, 4.7]], [2.65, [1.95, 1.4, 4.55]], [3.3, [0.3, 1.95, 8.5]], [5.6, [0.25, 1.85, 8.0]], [6, [0, 1.7, 8.7]], [8, [0, 1.65, 8.4]]]);
      const aim = path(t, [[0, [-1.3, 2.2, 0]], [1.4, [-1.25, 2.18, 0]], [2, [2.1, 1.02, 0.3]], [2.65, [2.1, 1.02, 0.3]], [3.3, [0.22, 1.82, 0]], [5.6, [0.22, 1.8, 0]], [6, [0, 1.62, 0]]]);
      const shake = jolt(t, [...MOVES_AT.map(m => [m, 0.012, 0.08]), ...FACES.map(f => [f[0], 0.05, 0.12])]);
      return layer(NIGHT, {
        cam: { eye: plus(eye, shake), aim: plus(aim, shake), fov: 32, lens: 0.05 + 0.05 * quarrel, focus: quarrel > 0.5 ? [0, 1.5, 3.1] : path(t, [[0, [-1.4, 1.8, 0]], [1.4, [-1.4, 1.8, 0]], [2, [2, 1.1, 0.5]], [2.65, [2, 1.1, 0.5]], [3.3, [0, 1.4, 0.3]]]) },
        key: { at: [-3, 6.5, 7.5], to: [0.2, 1, 0], power: 1.0 }, sky: { power: 0.34 }, rim: { power: 0.7 },
        region: [[aim[0] * 0.7, 1.5, 0.8], 4.8], bg: { low: '#23183f', glow: '#4a2a66', glowAt: [0, 0.02, -1], glowPow: 16 },
        points: [{ at: [-1.3, 1.7, 1.2], color: '#a99bff', power: 0.5, reach: 2.4 }, { at: [1.6, 1.1, 1.4], color: '#a99bff', power: 0.35, reach: 1.6 }],
      });
    },
    text(g, t) {
      caption(g, '你的貓，', t, { x: 76, y: 566, px: 8, from: 0.15, to: 1.45, each: 0.08, mark: '貓' });
      caption(g, '對上朋友的狗。', t, { x: 76, y: 566, px: 8, from: 1.95, to: 3.0, each: 0.05, mark: '狗' });
      caption(g, '一樣不用註冊，不用安裝。', t, { x: 640, y: 586, align: 'center', from: 3.5, to: 5.65, each: 0.06 });
      caption(g, '還能用狗臉吵架。', t, { x: 640, y: 586, align: 'center', from: 6.05, to: 7.95, each: 0.05, mark: '狗臉' });
    },
  };
}

/* ─── 貓派，還是狗派？2 秒 ─── */

export function sides(engine) {
  const { world, put } = set(engine.backdrop());
  put(box(engine, [16, 0.3, 8], [0, -0.15, 0], { tint: '#6f5ab4', edge: 0.03, rough: 0.35, gloss: 0.8, floor: true, layer: 2 }));
  const EYES = ['#ffd23e', '#7fe0ff', '#9dff8a', '#ffb0dc'];
  const crew = ['cat', 'dog'].flatMap((pet, j) => [['q', 1.15, 0], ['p', 1.95, 0.75], ['k', 2.75, -0.3], ['p', 3.5, 0.6], ['n', 0.75, -1.5]].map(([type, x, z], i) => ({ pet: put(new Pet(engine, team(look(pet, { eyes: EYES[(i + j * 2) % 4] }), 'b'), type)), x: x * (j ? 1 : -1), z, i, j, open: 0.02 + j * 0.75 + i * 0.09 })));
  return {
    world,
    update(t) {
      for (const { pet, x, z, i, j, open } of crew) {
        const blink = (t > 1.62 && t < 1.7) || (t > open + 0.42 + rnd(i + j * 5) * 0.25 && t < open + 0.5 + rnd(i + j * 5) * 0.25);
        pet.place([x, 0, z], x > 0 ? -0.22 : 0.22).pose(idle(t, i + j * 5, { look: [path(t, [[1.35, 0], [1.55, x > 0 ? -0.5 : 0.5]]) * 0.6, 0, j ? path(t, [[1.35, 0], [1.55, 0.2]]) : 0], blink: false, tail: j ? 1.5 : 0.4 })).shine({ eyes: t > open ? 2.1 * min(1, (t - open) * 9) : 0 });
        if (blink || t < open) pet.pose({ ...idle(t, i, { blink: false, tail: 0.4 }), shut: true });
      }
      const dim = 0.05 + 0.06 * span(t, 0.6, 2);
      return layer(NIGHT, {
        cam: { eye: [0, 1.0, 7.3 - 0.35 * t], aim: [0, 0.92, 0], fov: 32, lens: 0.05, focus: [0, 0.8, 0.4] },
        key: { power: 0.02 }, sky: { power: 0.02, bounceK: 0.01 }, rim: { from: [0, 3, -5], power: dim * 4 }, bg: { power: 0.35 }, region: [[0, 0.8, 0], 4.6], post: { bloom: 0.75 },
      });
    },
    text(g, t) {
      caption(g, '貓派，', t, { x: 330, y: 96, px: 8, align: 'center', from: 0.2, to: 1.97, each: 0.09, out: 0.001 });
      caption(g, '還是狗派？', t, { x: 930, y: 96, px: 8, align: 'center', from: 0.95, to: 1.97, each: 0.07, out: 0.001 });
    },
  };
}
