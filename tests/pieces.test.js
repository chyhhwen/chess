import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIECES, PALETTES } from '../pieces/cats.js';
import { rasterize, pixelBounds, paths } from '../js/sprite.js';

const key = (x, y) => `${x},${y}`;
const unkey = k => k.split(',').map(Number);
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** 把一組格子分成上下左右相連的幾塊 */
function groups(cells) {
  const left = new Set(cells);
  const out = [];
  for (const start of cells) {
    if (!left.delete(start)) continue;
    const group = [start];
    for (let i = 0; i < group.length; i++) {
      const [x, y] = unkey(group[i]);
      for (const [dx, dy] of STEPS) {
        const n = key(x + dx, y + dy);
        if (left.delete(n)) group.push(n);
      }
    }
    out.push(group);
  }
  return out;
}

function cellsOf(rects) {
  const cells = new Set();
  for (const [x, y, w, h] of rects) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) cells.add(key(i, j));
  }
  return [...cells];
}

test('棋子用到的顏色，兩方的調色盤都有', () => {
  for (const [side, pal] of Object.entries(PALETTES)) {
    for (const [k, layers] of Object.entries(PIECES)) {
      for (const [parts, det] of layers) {
        for (const [, , , , c] of [...parts, ...det]) {
          assert.equal(typeof pal[c], 'string', `${side}${k} 用到的 ${c} 不在調色盤裡`);
          for (const s of pal.shade[c] ?? []) assert.equal(typeof pal[s], 'string', `${side} 的明暗色 ${s} 不在調色盤裡`);
        }
      }
    }
  }
});

test('每一層本體都連成一塊：四肢要接回身體，不然看起來像斷手', () => {
  for (const [k, layers] of Object.entries(PIECES)) {
    layers.forEach(([parts], i) => {
      const n = groups(cellsOf(parts)).length;
      assert.equal(n, 1, `${k} 第 ${i + 1} 層分成 ${n} 塊`);
    });
  }
});

test('外框沒有包住一兩格的針孔（大一點的空隙是刻意留的，例如主教的手臂之間）', () => {
  for (const [k, layers] of Object.entries(PIECES)) {
    const px = rasterize(layers, PALETTES.w);
    const b = pixelBounds(px);
    const empty = [];
    for (let y = b.minY - 1; y <= b.maxY; y++) {
      for (let x = b.minX - 1; x <= b.maxX; x++) if (!px.has(key(x, y))) empty.push(key(x, y));
    }
    // 外圍多留一圈，跟外圍連在一起的空格是背景，其他的就是被包住的
    const all = groups(empty);
    const outside = new Set(all.find(g => g.includes(key(b.minX - 1, b.minY - 1))));
    const pinholes = all.filter(g => !outside.has(g[0]) && g.length <= 2);
    assert.deepEqual(pinholes, [], `${k} 有針孔`);
  }
});

test('外框只往上下左右長，轉角不補', () => {
  const px = rasterize([[[[0, 0, 1, 1, 'F']], []]], { O: 'O', F: 'F' });
  assert.equal(px.size, 5, '本體 1 格＋上下左右 4 格外框');
  for (const k of ['0,-1', '-1,0', '0,1', '1,0']) assert.equal(px.get(k), 'O');
  assert.equal(px.has('-1,-1'), false);
});

test('自動明暗：上緣、左緣亮，下緣、右緣暗，裡面維持本色', () => {
  const pal = { O: 'O', F: 'base', H: 'light', D: 'dark', shade: { F: ['H', 'D'] } };
  const px = rasterize([[[[0, 0, 3, 3, 'F']], []]], pal);
  assert.equal(px.get('1,0'), 'light', '上緣');
  assert.equal(px.get('0,1'), 'light', '左緣');
  assert.equal(px.get('1,1'), 'base', '裡面');
  assert.equal(px.get('2,1'), 'dark', '右緣');
  assert.equal(px.get('1,2'), 'dark', '下緣');
  assert.equal(px.get('2,0'), 'light', '右上角算上緣');
  assert.equal(px.get('0,2'), 'light', '左下角算左緣');
});

test('後一層的外框蓋在前一層上；det 不描邊', () => {
  const px = rasterize([
    [[[0, 0, 3, 1, 'A']], []],
    [[[1, 1, 1, 1, 'B']], [[5, 5, 1, 1, 'd']]],
  ], { O: 'O', A: 'A', B: 'B', d: 'd' });
  assert.equal(px.get('1,0'), 'O');
  assert.equal(px.get('1,1'), 'B');
  assert.equal(px.get('5,5'), 'd');
  assert.equal(px.has('5,4'), false);
});

test('轉成 SVG：每種顏色一個 path，同一列連在一起的像素合成一段', () => {
  const px = new Map([['0,0', '#111'], ['1,0', '#111'], ['3,0', '#111'], ['0,1', '#222']]);
  assert.equal(paths(px), '<path fill="#111" d="M0 0h2v1h-2zM3 0h1v1h-1z"/><path fill="#222" d="M0 1h1v1h-1z"/>');
});
