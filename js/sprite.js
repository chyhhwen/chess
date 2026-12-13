// 把 Yarncat 格式的像素圖轉成 SVG。
// 一張圖由幾層 [parts, det] 組成，每個長方形是 [x, y, 寬, 高, 顏色代號]，y = 0 是腳底、往上是負的。
//
// 畫法照像素美術風格指南（§3 線條與上色）：
// - 外框：parts 的像素上下左右相鄰的空格塗成外框色（調色盤的 O）。只走正交方向，轉角不補，看起來比較圓
// - 明暗：光源固定在左上。調色盤的 shade 指定哪些顏色要自動分出亮面、暗面：
//   上緣、左緣用亮色，下緣、右緣用暗色，裡面維持本色
// - det 不描邊、不自動上明暗，蓋在最上面（眼睛、斑紋、白襪這類細節）
// 一層一層往上疊：後一層的外框會蓋在前一層上，前後才分得清楚。

const OUTLINE = '#262530';
const NEIGHBORS = [[0, -1], [-1, 0], [0, 1], [1, 0]];   // 上、左、下、右
const warned = new Set();

const key = (x, y) => `${x},${y}`;
const unkey = k => k.split(',').map(Number);

function color(pal, k) {
  if (typeof pal[k] === 'string') return pal[k];
  if (!warned.has(k)) {
    warned.add(k);
    console.warn(`調色盤沒有顏色 ${k}`);
  }
  return '#ff00ff';
}

function fill(map, [x, y, w, h, c]) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) map.set(key(i, j), c);
}

/** 本體像素的顏色：有設定明暗的顏色，上緣、左緣變亮，下緣、右緣變暗 */
function shaded(body, k, c, pal) {
  const s = pal.shade?.[c];
  if (!s) return color(pal, c);
  const [x, y] = unkey(k);
  const outside = (dx, dy) => !body.has(key(x + dx, y + dy));
  if (outside(0, -1) || outside(-1, 0)) return color(pal, s[0]);
  if (outside(0, 1) || outside(1, 0)) return color(pal, s[1]);
  return color(pal, c);
}

/** 把圖層畫成像素：Map(「x,y」→ 色碼) */
export function rasterize(layers, pal) {
  const px = new Map();
  for (const [parts, det] of layers) {
    const body = new Map();
    for (const r of parts) fill(body, r);
    for (const k of body.keys()) {
      const [x, y] = unkey(k);
      for (const [dx, dy] of NEIGHBORS) {
        const n = key(x + dx, y + dy);
        if (!body.has(n)) px.set(n, pal.O ?? OUTLINE);
      }
    }
    for (const [k, c] of body) px.set(k, shaded(body, k, c, pal));
    const top = new Map();
    for (const r of det) fill(top, r);
    for (const [k, c] of top) px.set(k, color(pal, c));
  }
  return px;
}

/** 像素的範圍，右邊和下邊不含 */
export function pixelBounds(px) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const k of px.keys()) {
    const [x, y] = unkey(k);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + 1);
    maxY = Math.max(maxY, y + 1);
  }
  return { minX, minY, maxX, maxY };
}

/** 像素轉成 SVG：每種顏色一個 <path>，同一列連在一起的同色像素合成一段；(dx, dy) 是整張圖的位移 */
export function paths(px, dx = 0, dy = 0) {
  const byColor = new Map();
  for (const [k, c] of px) {
    const [x, y] = unkey(k);
    if (!byColor.has(c)) byColor.set(c, new Map());
    const rows = byColor.get(c);
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push(x);
  }
  let out = '';
  for (const [c, rows] of byColor) {
    let d = '';
    for (const [y, xs] of rows) {
      xs.sort((a, b) => a - b);
      for (let i = 0; i < xs.length;) {
        let j = i;
        while (j + 1 < xs.length && xs[j + 1] === xs[j] + 1) j++;
        const w = j - i + 1;
        d += `M${xs[i] + dx} ${y + dy}h${w}v1h-${w}z`;
        i = j + 1;
      }
    }
    out += `<path fill="${c}" d="${d}"/>`;
  }
  return out;
}

/** 單獨一張 SVG（正方形，剛好包住整張圖），例如拿來當 favicon */
export function standaloneSvg(layers, pal) {
  const px = rasterize(layers, pal);
  const b = pixelBounds(px);
  const w = b.maxX - b.minX, h = b.maxY - b.minY, size = Math.max(w, h);
  const x = b.minX - (size - w) / 2, y = b.minY - (size - h) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${size} ${size}" shape-rendering="crispEdges">${paths(px)}</svg>`;
}

/**
 * 圖示用的 SVG 圖庫：跟 symbolSheet 一樣每個造型、每種調色盤一個 <symbol>，
 * 但每張圖保留原本的座標、不重新置中，viewBox 固定是 box = [x, y, 寬, 高]（例如表情的臉每張都在同一個位置）
 */
export function iconSheet(shapes, palettes, { prefix = 'icon', box }) {
  const viewBox = box.join(' ');
  let out = '';
  for (const [k, layers] of Object.entries(shapes)) {
    for (const [p, pal] of Object.entries(palettes)) {
      out += `<symbol id="${prefix}-${p}${k}" viewBox="${viewBox}" shape-rendering="crispEdges">${paths(rasterize(layers, pal))}</symbol>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${out}</svg>`;
}

/**
 * 做一張 SVG 圖庫：每個造型、每種調色盤各一個 <symbol>，id 是 `${prefix}-${調色盤}${造型}`。
 * 所有 symbol 共用同一個正方形 viewBox（比例一致），每張圖水平置中、腳底對齊同一條線。
 */
export function symbolSheet(shapes, palettes, { prefix = 'sprite', pad = 2, foot = 3 } = {}) {
  const drawn = Object.entries(shapes).map(([k, layers]) => {
    const images = Object.entries(palettes).map(([p, pal]) => [p, rasterize(layers, pal)]);
    return { k, images, box: pixelBounds(images[0][1]) };   // 像素位置跟調色盤無關，範圍都一樣
  });
  const width = Math.max(...drawn.map(({ box }) => box.maxX - box.minX));
  const height = Math.max(...drawn.map(({ box }) => box.maxY - box.minY));
  const size = Math.max(width, height + foot) + pad * 2;
  const viewBox = `${-size / 2} ${foot - size} ${size} ${size}`;   // 腳底在 y = 0，下面留 foot 格
  let out = '';
  for (const { k, images, box } of drawn) {
    const dx = -Math.round((box.minX + box.maxX) / 2);
    const dy = -box.maxY;
    for (const [p, px] of images) {
      out += `<symbol id="${prefix}-${p}${k}" viewBox="${viewBox}" shape-rendering="crispEdges">${paths(px, dx, dy)}</symbol>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${out}</svg>`;
}
