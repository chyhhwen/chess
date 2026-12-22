// 一隊的造型（js/team.js）：每種寵物、棋子、裝飾都組得起來，2D 不超出畫框、3D 的部位對得上
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOOK, DEFAULT_MOVES, GEARS, PETS, TYPES, cleanLook, gearsFor } from '../js/look.js';
import { ART, PIECE_BOX, defaultTeams, makeTeam, pieceSheet, teamSheet } from '../js/team.js';
import { pixelBounds, rasterize } from '../js/sprite.js';
import { voxelMesh } from '../js/voxel.js';
import { ACT_BITS, ACT_PARTS } from '../js/act3d.js';
import { GEAR_IDS } from '../pieces/gear.js';
import { PIECES, PIECES_3D, PALETTES } from '../pieces/cats.js';
import { EMOTES as EMOTE_IDS } from '../js/protocol.js';

/** 六種棋子都戴 gear（戴不了的不戴）的一隊 */
const wearing = (pet, gear, more = {}) => ({
  ...DEFAULT_LOOK, pet, ...more,
  pieces: Object.fromEntries(TYPES.map(t => [t, { gear: gearsFor(t).includes(gear) ? gear : 'none', color: '#3f7fe0', move: DEFAULT_MOVES[t] }])),
});
const colorsOf = layers => new Set(layers.flatMap(([parts, det, back = []]) => [...parts, ...det, ...back].map(r => r[4])));
const SIDES = ['w', 'b'];

test('裝飾的圖跟可以選的一樣', () => {
  assert.deepEqual([...GEAR_IDS].sort(), Object.keys(GEARS).sort());
});

test('沒自定義：跟原本的貓一模一樣', () => {
  for (const [side, team] of Object.entries(defaultTeams())) {
    for (const type of TYPES) {
      const p = team.pieces[type], { Xc, Xl, Xd, ...palette } = p.palette;
      assert.deepEqual([p.flat, p.solid, p.move], [PIECES[type], PIECES_3D[type], DEFAULT_MOVES[type]]);
      for (const [k, v] of Object.entries(PALETTES[side])) assert.deepEqual(palette[k], v, k);
    }
  }
});

test('貓、狗的圖層順序一樣：動作、鏡頭都照第幾層找部位', () => {
  assert.deepEqual(Object.keys(ART), Object.keys(PETS));
  for (const type of TYPES) {
    const base = Object.values(ACT_PARTS[type]).flatMap(p => p.layers).length;
    for (const { solid } of Object.values(ART)) {
      assert.ok(solid[type].length >= base);
      solid[type].forEach((layer, i) => assert.equal(!!layer[3]?.part, i >= base, `${type} 第 ${i} 層`));   // 多出來的都寫了跟著誰動
    }
  }
});

for (const pet of Object.keys(PETS)) {
  for (const gear of Object.keys(GEARS)) {
    test(`${PETS[pet]}・${GEARS[gear].name}：2D 在畫框裡、本體不會偏；3D 每一層都有部位、手機畫得動；顏色都有`, () => {
      const look = wearing(pet, gear), bare = wearing(pet, 'none'), [bx, by, bw, bh] = PIECE_BOX;
      assert.deepEqual(cleanLook(look), look);
      for (const side of SIDES) {
        const team = makeTeam(look, side), plain = makeTeam(bare, side);
        for (const type of TYPES) {
          const p = team.pieces[type], name = `${side}${type}`;
          const box = pixelBounds(rasterize(p.flat, p.palette));
          assert.ok(box.minX + p.dx >= bx && box.maxX + p.dx <= bx + bw && box.minY + p.dy >= by && box.maxY + p.dy <= by + bh, `${name} 超出畫框 ${JSON.stringify(box)}`);
          assert.deepEqual([p.dx, p.dy, p.centre], [plain.pieces[type].dx, plain.pieces[type].dy, plain.pieces[type].centre], `${name} 戴了東西就偏了`);
          for (const c of [...colorsOf(p.flat), ...colorsOf(p.solid), ...ACT_BITS[type].flatMap(b => b.colors)]) assert.match(p.palette[c], /^#[0-9a-f]{6}$/, `${name} 的 ${c}`);
          assert.deepEqual(Object.values(p.parts).flat().sort((a, b) => a - b), p.solid.map((_, i) => i), `${name} 每一層剛好屬於一個部位`);
          const m = voxelMesh(p.solid, p.palette);
          assert.ok(m.index.length / 3 < 6000, `${name} 有 ${m.index.length / 3} 個三角形`);
          assert.ok(m.bounds.minY >= 0 && m.bounds.maxY <= 40 && m.bounds.minZ >= -15 && m.bounds.maxZ <= 18, `${name} ${JSON.stringify(m.bounds)}`);
        }
      }
    });
  }

  test(`${PETS[pet]}：戴了東西，國王的皇冠、皇后的蝴蝶結還是看得到`, () => {
    for (const [type, codes] of [['k', ['Au', 'Al', 'Ad']], ['q', ['Rb', 'Rl', 'Rd']]]) {
      const count = gear => {
        const { flat, palette } = makeTeam(wearing(pet, gear), 'w').pieces[type], colors = new Set(codes.map(c => palette[c]));
        return [...rasterize(flat, palette).values()].filter(c => colors.has(c)).length;
      };
      const bare = count('none');
      assert.ok(bare > 10);
      for (const gear of gearsFor(type)) assert.ok(count(gear) >= bare * 0.9, `${type} ${gear}：剩 ${count(gear)}/${bare}`);
    }
  });

  test(`${PETS[pet]}：2D 圖庫六種棋子、每個表情都有，只有 #rrggbb 的顏色`, () => {
    for (const side of SIDES) {
      const team = makeTeam(wearing(pet, 'scarf', { fur: '#ff88cc', mark: '#123456', eyes: '#00ff00' }), side), svg = teamSheet(team);
      const ids = [...svg.matchAll(/<symbol id="([^"]+)"/g)].map(m => m[1]);
      assert.deepEqual(ids, [...TYPES.map(t => `cat-${side}${t}`), ...EMOTE_IDS.map(e => `emote-${side}${e}`)]);
      for (const [, fill] of svg.matchAll(/fill="([^"]*)"/g)) assert.match(fill, /^#[0-9a-f]{6}$/);
      assert.deepEqual([...pieceSheet(team, 'mine').matchAll(/<symbol id="([^"]+)"/g)].map(m => m[1]), TYPES.map(t => `mine-${side}${t}`));
    }
  });
}
