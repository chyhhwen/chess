// 預告片的道具：寵物（造型、顏色、裝飾、動作都跟遊戲同一套，js/team.js、js/act3d.js）、棋盤、方塊字、碎片、灰塵。
// 每樣東西的位置都由外面照時間算好再放，這裡不記「現在到哪了」：同一個時間畫幾次都一樣，算圖才能每格重複取樣。
import { voxelMesh, voxelPoints, closedEyes, hexToRgb } from '../../js/voxel.js';
import { ACT_PARTS } from '../../js/act3d.js';
import { GEARS } from '../../js/look.js';
import { rnd } from '../../js/math3d.js';
import { GLYPHS, ROWS } from './glyphs.js';
import { T, SOLID, LIGHTS, FLOOR, col, linear } from './engine.js';

/** 一個像素方塊多大（格），跟 board3d.js 一樣 */
export const VOXEL = 1 / 24;
const { sin, cos, PI, floor, sqrt, max, min } = Math;

/* ─── 圖層 → 網格 ─── */

const FACE_GLOW = { G: 1, E: 0.55 };
const meshes = new Map();
let serial = 0;
const idOf = new WeakMap();
const keyOf = o => idOf.get(o) ?? (idOf.set(o, ++serial), serial);

/** 像素圖層（pieces/ 的格式）→ 幾何：cell 是第幾個方塊（畫倒角用）、glow 是眼睛 */
export function layersGeometry(layers, palette) {
  const m = voxelMesh(layers, palette), g = new T.BufferGeometry(), n = m.positions.length / 3;
  g.setAttribute('position', new T.BufferAttribute(m.positions, 3));
  g.setAttribute('cell', g.attributes.position);
  g.setAttribute('normal', new T.BufferAttribute(m.normals, 3));
  const glow = new Float32Array(n), eyes = Object.entries(FACE_GLOW).filter(([c]) => palette[c]).map(([c, k]) => [hexToRgb(palette[c]), k]);
  for (let i = 0; i < n; i++) {
    for (const [rgb, k] of eyes) if (rgb.every((v, j) => Math.abs(v - m.colors[i * 3 + j]) < 1e-4)) glow[i] = k;
  }
  g.setAttribute('glow', new T.BufferAttribute(glow, 1));
  g.setAttribute('color', new T.BufferAttribute(m.colors.map(linear), 3));
  g.setIndex(new T.BufferAttribute(m.index, 1));
  g.computeBoundingSphere();
  return g;
}

const unitBox = (() => {
  let g = null;
  return () => {
    if (g) return g;
    g = new T.BoxGeometry(1, 1, 1);
    const p = g.attributes.position, cell = new Float32Array(p.count * 3);
    for (let i = 0; i < p.array.length; i++) cell[i] = p.array[i] + 0.5;
    g.setAttribute('cell', new T.BufferAttribute(cell, 3));
    return g;
  };
})();

/** 一個箱子：size [寬, 高, 深]，at 是中心，edge 倒角多寬（格） */
export function box(engine, size, at, { edge = 0.03, layer = SOLID, ...material } = {}) {
  const m = new T.Mesh(unitBox(), engine.solid({ bevel: size.map(v => edge / v), ...material }));
  m.scale.set(...size);
  m.position.set(...at);
  m.layers.set(layer);
  return m;
}

/* ─── 寵物 ─── */

// 遊戲裡一種棋子拆成幾個部位（act3d.js 的 ACT_PARTS）。預告片的特寫要更活：頭、耳朵、尾巴另外拆出來，掛在原本的部位上。
// [名字, 掛在哪, 轉動的中心 [x, y, z], 第幾層, 那一層的哪幾個長方形（沒寫就是整層）]
const LIMBS = {
  dog: {
    p: [['tail', 'all', [6.5, 3], 0, [0, 1]], ['head', 'all', [0.5, 8], 0, [3]], ['snout', 'head', [0.5, 10], 1], ['earL', 'head', [-4, 14], 0, [4]], ['earR', 'head', [5, 14], 0, [5]]],
    n: [['tail', 'all', [1, 7], 0], ['head', 'all', [0.5, 14, 4], 3, [0]], ['snout', 'head', [0.5, 17, 8], 6], ['earL', 'head', [-4, 21, 4], 3, [1]], ['earR', 'head', [5, 21, 4], 3, [2]]],
    b: [['tail', 'still', [-5, 8], 1, [0, 1]]],
    r: [['earL', 'cat', [-4, 18], 1, [1]], ['earR', 'cat', [5, 18], 1, [2]]],
    q: [['tail', 'body', [7.5, 3], 0, [0, 1]], ['earL', 'head', [-5, 20], 1, [1]], ['earR', 'head', [6, 20], 1, [2]]],
    k: [['tail', 'body', [7.5, 3], 0, [0, 1]], ['earL', 'head', [-5, 20], 1, [1]], ['earR', 'head', [6, 20], 1, [2]]],
  },
  cat: {
    p: [['tail', 'all', [6.5, 2], 0, [0, 1]], ['head', 'all', [0.5, 8], 0, [3, 4, 5]]],
    n: [['tail', 'all', [1, 6], 0], ['head', 'all', [0.5, 14, 4], 3]],
    b: [], r: [],
    q: [['tail', 'body', [7.5, 2], 0, [0, 1]]],
    k: [['tail', 'body', [7.5, 2], 0, [0, 1]]],
  },
};
/** 騎士的脖子：平常藏在頭和身體裡，頭轉的時候才不會看到縫 */
const NECK = [[[-2, -17, 5, 8, 'F']], [], [], { z: 1, half: 4 }];
/** 側身的主教臉朝 +x，其他朝 +z */
export const FACING = { b: PI / 2 };

/** 每種棋子的骨架：[{ name, parent, pivot, layers }]，layers 是要畫的圖層 */
function skeleton(pet, type, solid, gear) {
  const limbs = LIMBS[pet][type], bones = [];
  const taken = new Map();   // 第幾層 → 被拆走的長方形（null 是整層）
  for (const [, , , layer, rects] of limbs) taken.set(layer, rects ? [...(taken.get(layer) ?? []), ...rects] : null);
  const hasHead = limbs.some(([name]) => name === 'head');
  const base = Object.entries(ACT_PARTS[type]);
  const onHead = GEARS[gear].hat || gear === 'shades', plain = solid.length - (gear === 'none' ? 0 : gearLayers(solid, pet, type));
  for (const [name, { layers, pivot }] of base) {
    const own = solid.flatMap((layer, i) => {
      if (!layers.includes(i) && layer[3]?.part !== name) return [];
      if (hasHead && onHead && i >= plain) return [];
      if (!taken.has(i)) return [layer];
      const gone = taken.get(i);
      return gone ? [[layer[0].filter((_, k) => !gone.includes(k)), ...layer.slice(1)]] : [];
    });
    if (type === 'n' && name === 'all') own.push(NECK);
    bones.push({ name, parent: null, pivot, layers: own });
  }
  for (const [name, parent, pivot, layer, rects] of limbs) {
    const l = solid[layer], layers = [rects ? [l[0].filter((_, k) => rects.includes(k)), ...l.slice(1)] : l];
    if (name === 'head' && onHead) layers.push(...solid.slice(plain));
    bones.push({ name, parent, pivot, layers });
  }
  return bones;
}
/** 裝飾是接在最後面的那幾層 */
const BARE = { cat: { k: 3, q: 3, r: 3, b: 4, n: 6, p: 1 }, dog: { k: 4, q: 4, r: 4, b: 6, n: 7, p: 2 } };
const gearLayers = (solid, pet, type) => solid.length - BARE[pet][type];

const REST = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1 };

/** 一隻寵物。root：站在哪、朝哪（place）；tip：繞身體中間翻（中招的時候）；body：整隻的動作；joints：各部位 */
export class Pet {
  constructor(engine, team, type) {
    const { solid, palette, centre } = team.pieces[type], { pet, pieces } = team.look;
    Object.assign(this, { team, type, pet, palette, solid, centre });
    this.material = engine.solid({ colors: true, glow: true, rough: 0.6, gloss: 0.3 });
    this.root = new T.Group();
    this.tip = new T.Group();
    this.body = new T.Group();
    this.root.add(this.tip);
    this.tip.add(this.body);
    this.joints = {};
    for (const { name, parent, pivot: [px, py, pz = 0], layers } of skeleton(pet, type, solid, pieces[type].gear)) {
      const joint = new T.Group(), up = parent ? this.joints[parent] : null, [ox, oy, oz] = up ? up.pivot : [0.5, 0, 0];
      const key = `${keyOf(team)}:${type}:${name}`;
      const shapes = [false, true].map(shut => {
        const k = key + shut;
        if (!meshes.has(k)) meshes.set(k, layersGeometry(shut ? closedEyes(layers) : layers, palette));
        return meshes.get(k);
      });
      const mesh = new T.Mesh(shapes[0], this.material);
      mesh.position.set(-px, -py, -pz);
      joint.add(mesh);
      (up ? up.joint : this.body).add(joint);
      this.joints[name] = { joint, mesh, shapes, pivot: [px, py, pz], at: [px - ox, py - oy, pz - oz] };
    }
    this.root.scale.setScalar(VOXEL);
    this.pose({});
    this.place([0, 0, 0]);
  }

  /** 站在 at（格），turn 轉幾弧度（0 是臉朝 +z；主教的側身已經換算好），size 放大幾倍 */
  place(at, turn = 0, size = 1) {
    this.root.position.set(...at);
    this.root.rotation.set(0, turn - (FACING[this.type] ?? 0), 0, 'XZY');
    this.root.scale.setScalar(VOXEL * size);
    return this;
  }

  /** 動作：格式跟 act3d.js 的 actPose 一樣，另外可以給 limbs（head、tail、earL、earR、snout） */
  pose({ whole, parts, limbs, shut = false }) {
    const put = (o, x, y, z, p) => {
      const q = p ? { ...REST, ...p } : REST;
      o.position.set(x + q.x, y + q.y, z + q.z);
      o.rotation.set(q.rx, q.ry, q.rz);
      o.scale.set(q.sx, q.sy, q.sx);
    };
    put(this.body, 0.5 + this.centre, 0, 0, whole);
    for (const [name, { joint, mesh, shapes, at }] of Object.entries(this.joints)) {
      put(joint, ...at, limbs?.[name] ?? parts?.[name]);
      mesh.geometry = shapes[Number(shut)];
    }
    return this;
  }

  /** 中招的姿勢（spell3d.js 的 victimPose）：從 [x, z] 挪、繞身體中間轉、縮放 */
  hurl([x, z], turn, p, waist = 0.5) {
    const { root } = this, s = p.s ?? 1;
    root.rotation.set(p.rx ?? 0, turn - (FACING[this.type] ?? 0) + (p.ry ?? 0), p.rz ?? 0, 'XZY');   // 先轉身，再照棋盤的方向歪
    root.scale.setScalar(VOXEL * s);
    const up = new T.Vector3(0, waist * s, 0).applyEuler(root.rotation);
    root.position.set(x + (p.x ?? 0) - up.x, (p.y ?? 0) + waist - up.y, z + (p.z ?? 0) - up.z);
    return this;
  }

  /** 身上的顏色：emit 發什麼光（0xrrggbb）、power 多亮、dark 變黑多少、eyes 眼睛多亮 */
  shine({ emit = 0, power = 0, dark = 0, eyes = 0 } = {}) {
    const u = this.material.uniforms;
    u.uEmit.value.copy(col(emit)).multiplyScalar(power);
    u.uTint.value.setScalar(1 - dark);
    u.uEyes.value = eyes;
    return this;
  }

  get visible() { return this.root.visible; }
  set visible(on) { this.root.visible = on; }

  /** 身上的某一點（像素座標）現在在世界的哪裡 */
  point(x, y, z = 0) {
    this.root.updateMatrixWorld(true);
    return this.body.localToWorld(new T.Vector3(x - 0.5, y, z)).toArray();
  }
}

/** 轉到面向 to 要轉幾弧度（給 place 的 turn） */
export const faceTo = (from, to) => Math.atan2(to[0] - from[0], to[1] - from[1]);

/** 尾巴搖：speed 每秒幾下 */
export const wag = (t, speed = 3, size = 0.5) => ({ rz: size * sin(t * speed * 2 * PI), ry: size * 0.4 * cos(t * speed * 2 * PI) });
/** 耳朵被甩起來：lift 0 垂著、1 平舉 */
export const ears = lift => ({ earL: { rz: -1.35 * lift }, earR: { rz: 1.35 * lift } });

/* ─── 棋盤 ─── */

export const CREAM = '#efe3cb', LILAC = '#a58fd6', RIM = '#4a3a92';

/** 棋盤：64 格各一塊、紫色的外框。頂面在 y = 0 */
export function board(engine, { cream = CREAM, lilac = LILAC, rim = RIM, gloss = 0.8 } = {}) {
  const g = new T.Group();
  const tiles = new T.InstancedMesh(unitBox(), engine.solid({ rough: 0.32, gloss, floor: true, bevel: [0.012, 0.06, 0.012], bevelK: 0.9 }), 64), m = new T.Matrix4();
  for (let i = 0; i < 64; i++) {
    const x = i % 8, z = i >> 3;
    m.makeScale(0.994, 0.2, 0.994).setPosition(x - 3.5, -0.1, z - 3.5);
    tiles.setMatrixAt(i, m);
    tiles.setColorAt(i, col((x + z) % 2 ? lilac : cream));
  }
  tiles.frustumCulled = false;
  tiles.layers.set(FLOOR);
  g.add(tiles);
  g.add(box(engine, [8.7, 0.44, 8.7], [0, -0.235, 0], { tint: rim, edge: 0.05, rough: 0.5, layer: FLOOR }));
  g.tiles = tiles;
  /** 把 sq（'e4'）那格染色 */
  g.paint = (sq, color) => {
    const x = sq.charCodeAt(0) - 97, z = 8 - Number(sq[1]);
    tiles.setColorAt(z * 8 + x, col(color ?? ((x + z) % 2 ? lilac : cream)));
    tiles.instanceColor.needsUpdate = true;
  };
  return g;
}
/** 'e4' → [x, z]（白方在 +z 那一邊） */
export const square = sq => [sq.charCodeAt(0) - 97 - 3.5, 8 - Number(sq[1]) - 3.5];

/* ─── 方塊字 ─── */

/** 一個字的點陣，見 glyphs.js */
const glyphOf = ch => {
  const g = GLYPHS[ch];
  if (!g) throw new Error(`glyphs.js 沒有「${ch}」，用 render.mjs --glyphs 重做`);
  return g;
};
/** 一個字 → 長方形 [x, y, 寬, 高, 顏色]，y = 0 是底、往上是負的。trim：左右、下面空的不要（立體字要站在地上） */
export function letterRects(ch, color = 'F', trim = true) {
  let [w, rows] = glyphOf(ch);
  if (trim && rows.some(Boolean)) {
    while (!rows.at(-1)) rows = rows.slice(0, -1);
    while (!rows[0]) rows = rows.slice(1);
    while (rows.every(b => !(b & 1))) { rows = rows.map(b => b >> 1); w--; }
    while (rows.every(b => !(b >> (w - 1) & 1))) w--;
  }
  const out = [];
  rows.forEach((bits, j) => {
    for (let x = 0; x < w;) {
      if (!(bits >> (w - 1 - x) & 1)) { x++; continue; }
      let k = x;
      while (k + 1 < w && bits >> (w - 2 - k) & 1) k++;
      out.push([x, j - rows.length, k - x + 1, 1, color]);
      x = k + 1;
    }
  });
  return { rects: out, width: w, height: rows.length };
}

/** 立體字：每一點是一個方塊，2 × half 塊厚。回傳的 mesh 底部中間在原點，單位是點；width、height 是幾點 */
export function letter(engine, ch, color, { half = 2, rough = 0.5, self = 0 } = {}) {
  const { rects, width, height } = letterRects(ch);
  const g = layersGeometry([[rects, [], [], { half }]], { F: color });
  g.setAttribute('cell', g.attributes.position.clone());
  g.translate(-width / 2, 0, 0);
  return { mesh: new T.Mesh(g, engine.solid({ colors: true, rough, self })), width, height };
}

/** 刻在平面上的一行小字（薄薄一層），正中間在 at，px 是一點多大。chars 是每個字的 mesh */
export function line(engine, text, color, px, at, { thick = 0.5, self = 0.3, gap = 1 } = {}) {
  const group = new T.Group(), total = [...text].reduce((n, ch) => n + glyphOf(ch)[0] + gap, -gap);
  let x = -total / 2;
  group.chars = [...text].map(ch => {
    const [w] = glyphOf(ch), m = new T.Group();
    if (letterRects(ch).rects.length) {
      const g = layersGeometry([[letterRects(ch, 'F', false).rects, [], [], { half: 1 }]], { F: color });
      g.setAttribute('cell', g.attributes.position.clone());
      g.translate(0, -ROWS / 2, 0);
      g.scale(px, px, px * thick / 2);
      m.add(new T.Mesh(g, engine.solid({ colors: true, self, rough: 0.7, bevelK: 0.3 })));
    }
    m.position.x = x * px;
    x += w + gap;
    group.add(m);
    return m;
  });
  group.position.set(...at);
  return group;
}

/* ─── 很多小方塊 ─── */

/** 一次畫很多方塊：set([{ p, s, r, color }])，格式跟 js/cubes3d.js 一樣 */
export class Cubes {
  constructor(engine, limit = 1200, { lit = false, power = 2, clear = 0, ...material } = {}) {
    const m = new T.InstancedMesh(unitBox(), lit ? engine.solid({ bevel: 0.13, ...material }) : engine.light({ power, clear }), limit);
    m.setColorAt(0, new T.Color(1, 1, 1));
    m.frustumCulled = false;
    m.count = 0;
    m.layers.set(lit ? SOLID : LIGHTS);
    this.mesh = m;
    this.limit = limit;
    this.dummy = new T.Object3D();
    this.color = new T.Color();
  }

  set(list, k = 1) {
    const { mesh, dummy, color, limit } = this;
    const n = min(limit, list.length);
    for (let i = 0; i < n; i++) {
      const { p, s, r, color: c, rgb } = list[i];
      dummy.position.set(...p);
      if (typeof s === 'number') dummy.scale.setScalar(s); else dummy.scale.set(...s);
      dummy.rotation.set(...(r ?? [0, 0, 0]));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, (rgb ? color.setRGB(...rgb.map(linear)) : color.set(c)).multiplyScalar(k));
    }
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    return this;
  }
}

/** 空氣裡的灰塵：慢慢飄的小方塊，失焦的時候變成一顆一顆的光點 */
export function dust(engine, { n = 260, range = [12, 5, 12], at = [0, 2.5, 0], size = 0.022, color = '#d9ccff', power = 1.1, seed = 0 } = {}) {
  const cubes = new Cubes(engine, n, { power }), spots = Array.from({ length: n }, (_, i) => [0, 1, 2, 3, 4].map(k => rnd(i * 5 + k + seed * 97)));
  cubes.update = t => cubes.set(spots.map(([x, y, z, a, b], i) => ({
    p: [at[0] + (x - 0.5) * range[0] + 0.25 * sin(t * (0.2 + a * 0.3) + i), at[1] + (frac(y + t * (0.004 + 0.01 * b)) - 0.5) * range[1], at[2] + (z - 0.5) * range[2] + 0.25 * cos(t * (0.17 + b * 0.3) + i)],
    s: size * (0.4 + a * a * 1.6), r: [t * a, t * b, 0], color,
  })));
  return cubes;
}
const frac = x => x - floor(x);

/** 拋出去的東西 t 秒後在哪：會彈，最後停在地上。回傳 [位置, 還剩多少力氣] */
export function thrown([x, y, z], [vx, vy, vz], t, { ground = 0.03, g = 9.8, bounce = 0.38, drag = 0.62 } = {}) {
  let k = 1;
  if (t <= 0) return [[x, y, z], 1];
  for (let i = 0; i < 5; i++) {
    const hit = (vy + sqrt(max(0, vy * vy + 2 * g * (y - ground)))) / g;
    if (t < hit || !(hit > 0)) return [[x + vx * t, y + vy * t - g * t * t / 2, z + vz * t], k];
    x += vx * hit;
    z += vz * hit;
    y = ground;
    t -= hit;
    vy = (g * hit - vy) * bounce;
    vx *= drag;
    vz *= drag;
    k *= bounce;
    if (vy < 0.25) break;
  }
  return [[x, ground, z], 0];
}

/** 一隻寵物碎成小方塊：shards(t) 是碎掉之後 t 秒的方塊。from：碎的那一刻的姿勢（跟 hurl 一樣） */
export function shatter(pet, { n = 150, push = [0, 0], power = 1, tint = 0, mix = 0, size = 2.1, fade = [0.9, 1.6] } = {}) {
  const pts = voxelPoints(pet.solid, pet.palette, n), tone = hexToRgb(`#${(tint & 0xffffff).toString(16).padStart(6, '0')}`);
  pet.root.updateMatrixWorld(true);
  const m = pet.body.matrixWorld.clone(), centre = new T.Vector3(0, 10, 0).applyMatrix4(m), scale = pet.root.scale.x / VOXEL;
  const parts = pts.map(([x, y, z, rgb], i) => {
    const p = new T.Vector3(x - 0.5, y, z).applyMatrix4(m), out = p.clone().sub(centre).normalize(), speed = (1 + rnd(i) * 2.4) * power;
    return {
      p: p.toArray(), v: [out.x * speed + push[0] * (0.6 + rnd(i + 5)), 1.2 + (1.4 + rnd(i + 9) * 3) * power * 0.8, out.z * speed + push[1] * (0.6 + rnd(i + 3))],
      spin: [rnd(i + 1) * 12 - 6, rnd(i + 2) * 12 - 6], rgb: rgb.map((v, k) => v + (tone[k] - v) * mix), s: VOXEL * size * scale * (0.7 + rnd(i + 4) * 0.6),
    };
  });
  return t => (t < 0 ? [] : parts.flatMap(({ p, v, spin, rgb, s }) => {
    const [at, left] = thrown(p, v, t, { ground: s / 2 }), k = 1 - max(0, min(1, (t - fade[0]) / (fade[1] - fade[0]))), turn = left ? t : 0.8;
    return k > 0 ? [{ p: at, s: s * k, r: left ? [spin[0] * turn, spin[1] * turn, 0] : [0, spin[1], 0], rgb }] : [];
  }));
}

/** 落地、撞擊噴出來的一圈小方塊 */
export function puff(at, colors, { n = 26, speed = 1.7, up = 1.8, size = 0.05, life = 0.8, seed = 0, ring = 0.25 } = {}) {
  const parts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * PI + rnd(i + seed) * 0.8, k = speed * (0.4 + rnd(i + 40 + seed) * 0.9);
    return { p: [at[0] + cos(a) * ring, at[1] + 0.03, at[2] + sin(a) * ring], v: [cos(a) * k, up * (0.3 + rnd(i + 80 + seed)), sin(a) * k], s: size * (0.5 + rnd(i + 120 + seed)), color: colors[i % colors.length], spin: rnd(i) * 9 };
  });
  return t => (t < 0 || t > life ? [] : parts.map(({ p, v, s, color, spin }) => {
    const [q] = thrown(p, v, t, { ground: at[1] + s / 2 });
    return { p: q, s: s * (1 - (t / life) ** 3), r: [spin * t, spin * t * 0.7, 0], color };
  }));
}

/** 一圈往前擴大的聲波：從 at 往方位 face（從 +z 往 +x 轉幾弧度）推，u 是 0 到 1，reach 推多遠 */
export function ring(add, at, face, u, colors, reach = 1) {
  if (u <= 0 || u >= 1) return;
  const d = [sin(face), cos(face)], r = 0.12 + 0.5 * u * reach, n = 24, ahead = 0.15 + 0.8 * u * reach;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * PI;
    add(at[0] + d[0] * ahead + d[1] * cos(a) * r, at[1] + sin(a) * r, at[2] + d[1] * ahead - d[0] * cos(a) * r, 0.065 * (1 - u) ** 0.6, colors[i % colors.length], { ry: face, rz: a });
  }
}

/** 把方塊清單合起來 */
export const all = (...lists) => lists.flat();
