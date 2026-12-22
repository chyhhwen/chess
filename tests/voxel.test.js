// 3D 棋盤的方塊貓、方塊狗（js/voxel.js）：形狀跟圖層一樣、前後對稱、背面沒有臉、每一面朝外，手機畫得動
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voxelize, voxelMesh, insideDistance, hexToRgb, closedEyes, hideFace, voxelPoints, MAX_HALF } from '../js/voxel.js';
import { PIECES_3D, PALETTES } from '../pieces/cats.js';
import { DOG_PIECES_3D, DOG_PALETTES } from '../pieces/dogs.js';

const PETS = { 貓: [PIECES_3D, PALETTES], 狗: [DOG_PIECES_3D, DOG_PALETTES] };

const unkey = k => k.split(',').map(Number);

/** 2D 本體的像素（不含 rasterize 自動加的外框） */
function silhouette(layers) {
  const px = new Set();
  for (const [parts] of layers) {
    for (const [x, y, w, h] of parts) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) px.add(`${i},${j}`);
  }
  return px;
}

test('離輪廓的距離：貼著外面是 1，往裡面加 1', () => {
  const body = new Map();
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) body.set(`${x},${y}`, 'F');
  const d = insideDistance(body);
  assert.equal(d.get('0,0'), 1);
  assert.equal(d.get('1,1'), 2);
  assert.equal(d.get('2,2'), 3);
});

for (const [pet, [pieces, palettes]] of Object.entries(PETS)) for (const [k, layers] of Object.entries(pieces)) {
  // 狗的嘴巴凸出來，前後不對稱
  test(`方塊${pet} ${k}：從正面看跟圖層的形狀一樣${k === 'n' || pet === '狗' ? '' : '，前後對稱'}`, () => {
    const vox = voxelize(layers);
    const front = new Set();
    for (const key of vox.keys()) {
      const [x, y, z] = unkey(key);
      front.add(`${x},${y}`);
      if (k === 'n' || pet === '狗') {   // 騎士往前撲，前後不一樣；整隻不能比一格（24 個像素）長太多
        assert.ok(z >= -14 && z < 17, `${key} 太長`);
        continue;
      }
      assert.ok(z >= -MAX_HALF && z < MAX_HALF, '厚度不超過上限');
      assert.ok(vox.has(`${x},${y},${-z - 1}`), `${key} 前後對稱`);
    }
    assert.deepEqual([...front].sort(), [...silhouette(layers)].sort());
  });

  // 主教是側身的造型，兩面都是側臉
  test(`方塊${pet} ${k}：眼睛（det）正面看得到，背面${k === 'b' ? '也有' : '沒有'}`, () => {
    const vox = voxelize(layers);
    const eyes = [...vox].filter(([, c]) => c === 'G').map(([key]) => unkey(key)[2]);
    assert.ok(eyes.some(z => z > 0));
    assert.equal(eyes.some(z => z < 0), k === 'b');
  });

  for (const side of ['w', 'b']) {
    test(`網格 ${pet} ${side}${k}：每個三角形朝外、顏色都在調色盤裡、三角形不會太多`, () => {
      const m = voxelMesh(layers, palettes[side]);
      const n = m.index.length / 3;
      assert.ok(n > 0 && n < 6000, `${n} 個三角形`);   // 整盤 32 顆加起來大約七萬個，手機畫得動
      for (let i = 0; i < m.index.length; i += 3) {
        const p = j => [0, 1, 2].map(t => m.positions[3 * m.index[i + j] + t]);
        const [a, b, c] = [p(0), p(1), p(2)];
        const u = b.map((v, t) => v - a[t]), w = c.map((v, t) => v - a[t]);
        const cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const nrm = [0, 1, 2].map(t => m.normals[3 * m.index[i] + t]);
        assert.ok(cross[0] * nrm[0] + cross[1] * nrm[1] + cross[2] * nrm[2] > 0, '逆時針、朝外');
      }
      const allowed = new Set(Object.values(palettes[side]).filter(v => typeof v === 'string').map(h => Float32Array.from(hexToRgb(h)).join()));
      for (let i = 0; i < m.colors.length; i += 3) assert.ok(allowed.has([...m.colors.slice(i, i + 3)].join()));
      assert.equal(m.bounds.minY, 0, '腳底在 y = 0');
    });
  }
}

test('閉眼的版本：形狀一樣，眼睛的顏色不見了', () => {
  for (const layers of Object.values(PETS).flatMap(([pieces]) => Object.values(pieces))) {
    const open = voxelize(layers), shut = voxelize(closedEyes(layers));
    assert.deepEqual([...shut.keys()].sort(), [...open.keys()].sort());
    assert.ok(![...shut.values()].some(c => c === 'G' || c === 'E'));
    assert.ok([...open.values()].some(c => c === 'G'), '張眼的版本有眼睛');
  }
});

for (const [pet, [pieces, palettes]] of Object.entries(PETS)) {
  test(`背對玩家的${pet}：從背面、上面、左右都看不到眼睛`, () => {
    const eye = Float32Array.from(hexToRgb(palettes.w.G)).join();
    for (const [k, layers] of Object.entries(pieces)) {
      const m = voxelMesh(k === 'b' ? hideFace(layers) : layers, palettes.w, true);
      let front = 0;
      for (let i = 0; i < m.colors.length; i += 3) {
        if (m.colors.slice(i, i + 3).join() !== eye) continue;
        assert.equal(m.normals[i + 2], 1, k);
        front++;
      }
      assert.equal(front > 0, k !== 'b', `${k} 的正面還有眼睛（皇后轉圈時看得到）`);
    }
  });
}

test('碎片：數量不超過上限，每一塊都在棋子的範圍裡', () => {
  for (const layers of Object.values(PIECES_3D)) {
    const m = voxelMesh(layers, PALETTES.b);
    const pts = voxelPoints(layers, PALETTES.b, 60);
    assert.ok(pts.length > 20 && pts.length <= 60, `${pts.length} 塊`);
    for (const [x, y, z] of pts) {
      assert.ok(x > m.bounds.minX && x < m.bounds.maxX && y > m.bounds.minY && y < m.bounds.maxY && z > m.bounds.minZ && z < m.bounds.maxZ);
    }
  }
});
