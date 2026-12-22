import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIECES, PIECES_3D, PALETTES } from '../pieces/cats.js';
import { DOG_PIECES, DOG_PIECES_3D, DOG_PALETTES } from '../pieces/dogs.js';
import { EMOTES, DOG_EMOTES, EMOTE_PALETTES, EMOTE_BOX, emotePalette } from '../pieces/emotes.js';
import { EMOTES as EMOTE_IDS } from '../js/protocol.js';
import { rasterize, pixelBounds, paths, iconSheet } from '../js/sprite.js';

/** 貓、狗各一套，檢查都一樣 */
const PETS = {
  貓: { flat: PIECES, solid: PIECES_3D, palettes: PALETTES, emotes: EMOTES, faces: EMOTE_PALETTES },
  狗: { flat: DOG_PIECES, solid: DOG_PIECES_3D, palettes: DOG_PALETTES, emotes: DOG_EMOTES, faces: { w: emotePalette(DOG_PALETTES.w, 'w'), b: emotePalette(DOG_PALETTES.b, 'b') } },
};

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

for (const [pet, { flat, solid, palettes }] of Object.entries(PETS)) {
  test(`${pet}：棋子用到的顏色，兩方的調色盤都有`, () => {
    for (const [side, pal] of Object.entries(palettes)) {
      for (const [k, layers] of [...Object.entries(flat), ...Object.entries(solid)]) {
        for (const [parts, det, back = []] of layers) {
          for (const [, , , , c] of [...parts, ...det, ...back]) {
            assert.equal(typeof pal[c], 'string', `${side}${k} 用到的 ${c} 不在調色盤裡`);
            for (const s of pal.shade[c] ?? []) assert.equal(typeof pal[s], 'string', `${side} 的明暗色 ${s} 不在調色盤裡`);
          }
        }
      }
    }
  });

  test(`${pet}：每一層本體都連成一塊：四肢要接回身體，不然看起來像斷手`, () => {
    for (const [k, layers] of [...Object.entries(flat), ...Object.entries(solid)]) {
      layers.forEach(([parts], i) => {
        const n = groups(cellsOf(parts)).length;
        assert.equal(n, 1, `${k} 第 ${i + 1} 層分成 ${n} 塊`);
      });
    }
  });

  test(`${pet}：外框沒有包住一兩格的針孔（大一點的空隙是刻意留的，例如主教的手臂之間）`, () => {
    for (const [k, layers] of Object.entries(flat)) {
      assert.deepEqual(pinholes(rasterize(layers, palettes.w)), [], `${k} 有針孔`);
    }
  });
}

/** 外框包住的一兩格空洞（大一點的空隙是刻意留的，例如主教的手臂之間） */
function pinholes(px) {
  const b = pixelBounds(px);
  const empty = [];
  for (let y = b.minY - 1; y <= b.maxY; y++) {
    for (let x = b.minX - 1; x <= b.maxX; x++) if (!px.has(key(x, y))) empty.push(key(x, y));
  }
  // 外圍多留一圈，跟外圍連在一起的空格是背景，其他的就是被包住的
  const all = groups(empty);
  const outside = new Set(all.find(g => g.includes(key(b.minX - 1, b.minY - 1))));
  return all.filter(g => !outside.has(g[0]) && g.length <= 2);
}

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

/* ─── 表情 ─── */

for (const [pet, { emotes, faces }] of Object.entries(PETS)) {
  test(`${pet}的表情：跟協定的表情代號一一對應（順序也一樣，表情按鈕照這個排）`, () => {
    assert.deepEqual(Object.keys(emotes), EMOTE_IDS);
  });

  test(`${pet}的表情：用到的顏色，兩方的調色盤都有`, () => {
    for (const [side, pal] of Object.entries(faces)) {
      for (const [k, layers] of Object.entries(emotes)) {
        for (const [parts, det] of layers) {
          for (const [, , , , c] of [...parts, ...det]) assert.equal(typeof pal[c], 'string', `${side} ${k} 用到的 ${c} 不在調色盤裡`);
        }
      }
    }
  });

  test(`${pet}的表情：全部收在共用的畫框裡，頭在每個表情都一樣、連成一塊、沒有針孔`, () => {
    const [bx, by, bw, bh] = EMOTE_BOX;
    const head = JSON.stringify(emotes.happy[0][0]);
    for (const [k, layers] of Object.entries(emotes)) {
      const px = rasterize(layers, faces.w);
      const b = pixelBounds(px);
      assert.ok(b.minX >= bx && b.minY >= by && b.maxX <= bx + bw && b.maxY <= by + bh, `${k} 超出畫框`);
      assert.equal(JSON.stringify(layers[0][0]), head, `${k} 的頭不一樣`);
      assert.equal(groups(cellsOf(layers[0][0])).length, 1, `${k} 的頭分成好幾塊`);
      assert.deepEqual(pinholes(px), [], `${k} 有針孔`);
    }
  });
}

test('固定畫框的圖庫：每個造型、每種調色盤一個 symbol，座標不重新置中', () => {
  const svg = iconSheet({ dot: [[[[0, 0, 1, 1, 'F']], []]] }, { a: { O: '#000', F: '#fff' } }, { prefix: 'x', box: [-2, -2, 5, 5] });
  assert.match(svg, /<symbol id="x-adot" viewBox="-2 -2 5 5"/);
  assert.match(svg, /<path fill="#fff" d="M0 0h1v1h-1z"\/>/, '本體留在原本的 (0, 0)');
});
