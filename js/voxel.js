// 把像素貓（pieces/cats.js 的圖層格式）長出厚度，變成 3D 棋盤用的方塊模型。
// 這裡只算頂點，不碰 three.js，所以 node --test 測得到（tests/voxel.test.js）。
//
// 做法：
// - 每一層本體（parts）各自長厚度：離輪廓越遠越厚（像把剪紙充氣，見 halfDepth），邊緣 4 格厚、最厚 2 × MAX_HALF 格。
//   尾巴、腳這種細的地方自然就薄，頭、身體圓圓的
// - 每一層以 z = 0 為中心前後對稱，所以從棋盤另一邊看也是同一隻貓（左右相反）
// - 後面的圖層蓋過前面的：同一個方塊兩層都有，用後面那層的顏色（跟 2D 一層一層往上疊一樣）
// - 細節（det：眼睛、斑紋、白襪）只畫在那一層最前面、最後面的一片，兩面都看得到
// - 不描外框、不分亮暗面：3D 有光影，2D 那些是畫出來的光影
//
// 座標：x 跟圖一樣往右；y 往上（圖的 y 往下，腳底的那列像素 y = -1 在 3D 是 0 到 1）；z 是厚度方向。
// 單位是一個像素，放大、置中由 board3d.js 做。

export const MAX_HALF = 6;
/** 離輪廓每遠一格，往前後各長幾格（大於 1 比較圓胖，1 會像剪紙） */
const GROW = 1.5;

/** 離輪廓 d 格的像素，往前、往後各長幾格：2 格寬的腳、尾巴、耳朵 4 格厚，頭和身體中間 12 格厚 */
export const halfDepth = d => Math.min(MAX_HALF, Math.ceil(d * GROW));

const key = (x, y) => `${x},${y}`;
const unkey = k => k.split(',').map(Number);
const NEIGHBORS = [[0, -1], [-1, 0], [0, 1], [1, 0]];

function fill(map, [x, y, w, h, c]) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) map.set(key(i, j), c);
}

/** 每個像素離輪廓幾格：貼著外面的是 1，往裡面每走一格加 1（只算上下左右） */
export function insideDistance(body) {
  const dist = new Map();
  let queue = [];
  for (const k of body.keys()) {
    const [x, y] = unkey(k);
    if (NEIGHBORS.some(([dx, dy]) => !body.has(key(x + dx, y + dy)))) {
      dist.set(k, 1);
      queue.push(k);
    }
  }
  while (queue.length) {
    const next = [];
    for (const k of queue) {
      const [x, y] = unkey(k);
      for (const [dx, dy] of NEIGHBORS) {
        const n = key(x + dx, y + dy);
        if (body.has(n) && !dist.has(n)) {
          dist.set(n, dist.get(k) + 1);
          next.push(n);
        }
      }
    }
    queue = next;
  }
  return dist;
}

/** 圖層 → 方塊：Map(「x,y,z」→ 顏色代號) */
export function voxelize(layers) {
  const vox = new Map();
  for (const [parts, det] of layers) {
    const body = new Map();
    for (const r of parts) fill(body, r);
    const top = new Map();
    for (const r of det) fill(top, r);
    const dist = insideDistance(body);
    for (const [k, c] of body) {
      const [x, y] = unkey(k);
      const half = halfDepth(dist.get(k));
      for (let z = -half; z < half; z++) {
        const face = z === -half || z === half - 1;
        vox.set(`${x},${y},${z}`, face && top.has(k) ? top.get(k) : c);
      }
    }
  }
  return vox;
}

// 六個面：法向量、四個角（逆時針，從外面看）
const FACES = [
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { n: [-1, 0, 0], c: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
];

/** #rrggbb → [r, g, b]（0 到 1，sRGB） */
export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * 圖層 → 網格：只留露在外面的面（旁邊沒有方塊的那一面）。
 * 回傳 positions、normals、colors（sRGB，每個頂點三個數）、index，和方塊的範圍。
 */
export function voxelMesh(layers, pal) {
  const vox = voxelize(layers);
  const positions = [], normals = [], colors = [], index = [];
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const [k, code] of vox) {
    const [x, y, z] = unkey(k);
    const wy = -y - 1;   // 圖的 y 往下，3D 的 y 往上
    bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x + 1);
    bounds.minY = Math.min(bounds.minY, wy); bounds.maxY = Math.max(bounds.maxY, wy + 1);
    bounds.minZ = Math.min(bounds.minZ, z); bounds.maxZ = Math.max(bounds.maxZ, z + 1);
    const rgb = hexToRgb(typeof pal[code] === 'string' ? pal[code] : '#ff00ff');
    for (const { n, c } of FACES) {
      // 鄰居要用圖的座標查：3D 往上（n[1] = 1）是圖的 y - 1
      if (vox.has(`${x + n[0]},${y - n[1]},${z + n[2]}`)) continue;
      const base = positions.length / 3;
      for (const [cx, cy, cz] of c) {
        positions.push(x + cx, wy + cy, z + cz);
        normals.push(...n);
        colors.push(...rgb);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    index: positions.length / 3 > 65535 ? new Uint32Array(index) : new Uint16Array(index),
    bounds,
    voxels: vox.size,
  };
}

/**
 * 閉眼的版本（眨眼用）：眼睛 1×2 直條的上半（G）塗成毛色、下半（E）塗成外框色，看起來是一條閉著的眼線。
 * 只換細節（det）的顏色，形狀不變
 */
export function closedEyes(layers) {
  const swap = { G: 'F', E: 'O' };
  return layers.map(([parts, det]) => [parts, det.map(([x, y, w, h, c]) => [x, y, w, h, swap[c] ?? c])]);
}

/**
 * 碎片用：每個露在外面的方塊的中心點和顏色（座標跟 voxelMesh 一樣），最多取 limit 個，平均挑。
 * 吃子時被吃掉的貓碎成這些小方塊飛出去（預告片的樣子）
 */
export function voxelPoints(layers, pal, limit = 80) {
  const vox = voxelize(layers);
  const outside = [];
  for (const [k, code] of vox) {
    const [x, y, z] = unkey(k);
    const open = FACES.some(({ n }) => !vox.has(`${x + n[0]},${y - n[1]},${z + n[2]}`));
    if (open) outside.push([x + 0.5, -y - 0.5, z + 0.5, hexToRgb(typeof pal[code] === 'string' ? pal[code] : '#ff00ff')]);
  }
  const step = Math.max(1, outside.length / limit);
  const out = [];
  for (let i = 0; i < outside.length && out.length < limit; i += step) out.push(outside[Math.floor(i)]);
  return out;
}
