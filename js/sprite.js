// 把 Yarncat 格式的像素圖轉成 SVG。
// 一張圖由幾層 [parts, det] 組成，每個長方形是 [x, y, 寬, 高, 顏色代號]，y = 0 是腳底、往上是負的。
// 每一層的 parts 先統一描邊再填色，拼起來像一整塊輪廓；det 不描邊。描邊用調色盤的 O。

const warned = new Set();

function color(pal, key) {
  if (key in pal) return pal[key];
  if (!warned.has(key)) {
    warned.add(key);
    console.warn(`調色盤沒有顏色 ${key}`);
  }
  return '#ff00ff';
}

/** 圖層的範圍（含描邊），右邊和下邊不含 */
export function bounds(layers) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y, w, h) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };
  for (const [parts, det] of layers) {
    for (const [x, y, w, h] of parts) add(x - 1, y - 1, w + 2, h + 2);
    for (const [x, y, w, h] of det) add(x, y, w, h);
  }
  return { minX, minY, maxX, maxY };
}

/** 圖層轉成一串 <rect>；(dx, dy) 是整張圖的位移 */
export function rects(layers, pal, dx = 0, dy = 0) {
  let out = '';
  const rect = (x, y, w, h, fill) => {
    out += `<rect x="${x + dx}" y="${y + dy}" width="${w}" height="${h}" fill="${fill}"/>`;
  };
  for (const [parts, det] of layers) {
    for (const [x, y, w, h] of parts) rect(x - 1, y - 1, w + 2, h + 2, pal.O);
    for (const [x, y, w, h, c] of parts) rect(x, y, w, h, color(pal, c));
    for (const [x, y, w, h, c] of det) rect(x, y, w, h, color(pal, c));
  }
  return out;
}

/** 單獨一張 SVG（正方形，剛好包住整張圖），例如拿來當 favicon */
export function standaloneSvg(layers, pal) {
  const b = bounds(layers);
  const w = b.maxX - b.minX, h = b.maxY - b.minY, size = Math.max(w, h);
  const x = b.minX - (size - w) / 2, y = b.minY - (size - h) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${size} ${size}" shape-rendering="crispEdges">${rects(layers, pal)}</svg>`;
}

/**
 * 做一張 SVG 圖庫：每個造型、每種調色盤各一個 <symbol>，id 是 `${prefix}-${調色盤}${造型}`。
 * 所有 symbol 共用同一個正方形 viewBox（比例一致），每張圖水平置中、腳底對齊同一條線。
 */
export function symbolSheet(shapes, palettes, { prefix = 'sprite', pad = 2, foot = 3 } = {}) {
  const boxes = Object.fromEntries(Object.entries(shapes).map(([k, layers]) => [k, bounds(layers)]));
  const width = Math.max(...Object.values(boxes).map(b => b.maxX - b.minX));
  const height = Math.max(...Object.values(boxes).map(b => b.maxY - b.minY));
  const size = Math.max(width, height + foot) + pad * 2;
  const viewBox = `${-size / 2} ${foot - size} ${size} ${size}`;   // 腳底在 y = 0，下面留 foot 格
  let out = '';
  for (const [k, layers] of Object.entries(shapes)) {
    const b = boxes[k];
    const dx = -Math.round((b.minX + b.maxX) / 2);
    const dy = -b.maxY;
    for (const [p, pal] of Object.entries(palettes)) {
      out += `<symbol id="${prefix}-${p}${k}" viewBox="${viewBox}" shape-rendering="crispEdges">${rects(layers, pal, dx, dy)}</symbol>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${out}</svg>`;
}
