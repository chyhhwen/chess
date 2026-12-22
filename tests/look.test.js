// 自定義隊伍的設定（js/look.js）：格式檢查、顏色怎麼調
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LOOK, DEFAULT_MOVES, FUR_LIGHT, GEARS, MOVES, TYPES,
  cleanLook, gearColors, gearsFor, hexToLab, labToHex, recolored, shift, sideColors,
} from '../js/look.js';
import { PALETTES } from '../pieces/cats.js';
import { DOG_PALETTES } from '../pieces/dogs.js';

/** 整個色彩空間平均挑的顏色 */
const STEPS = [0, 51, 102, 153, 204, 255];
const COLORS = STEPS.flatMap(r => STEPS.flatMap(g => STEPS.map(b => `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`)));
const light = hex => hexToLab(hex)[0];
const edit = change => {
  const look = structuredClone(DEFAULT_LOOK);
  change(look);
  return look;
};

test('原本的樣子：每種棋子各用一招，通得過檢查', () => {
  assert.deepEqual(cleanLook(DEFAULT_LOOK), DEFAULT_LOOK);
  assert.deepEqual(Object.keys(DEFAULT_MOVES).sort(), [...TYPES].sort());
  assert.equal(new Set(Object.values(DEFAULT_MOVES)).size, TYPES.length);
  for (const move of Object.values(DEFAULT_MOVES)) assert.ok(MOVES[move]);
});

test('cleanLook：只留認得的欄位，回傳新的物件', () => {
  const look = edit(l => { l.pet = 'dog'; l.fur = '#aabbcc'; l.pieces.n = { gear: 'party', color: '#00ff00', move: 'bark' }; });
  const clean = cleanLook({ ...look, extra: 1, pieces: { ...look.pieces, x: {}, n: { ...look.pieces.n, extra: 1 } } });
  assert.deepEqual(clean, look);
  assert.notEqual(clean, look);
});

test('cleanLook：看不懂的一律是 null；顏色會放進 SVG，只收 #rrggbb', () => {
  for (const bad of [null, undefined, 1, 'cat', [], {}, { ...DEFAULT_LOOK, pieces: null }]) assert.equal(cleanLook(bad), null);
  for (const color of ['', 'red', '#fff', '#FFFFFF', '#1234567', 'url(#x)', '#ffffff"><script>', 0xffffff, ['#ffffff']]) {
    for (const key of ['fur', 'mark', 'eyes']) assert.equal(cleanLook(edit(l => { l[key] = color; })), null, `${key} ${color}`);
    assert.equal(cleanLook(edit(l => { l.pieces.p.color = color; })), null, `裝飾 ${color}`);
  }
  // 物件本來就有的名稱（constructor…）不能當成有這個選項
  for (const name of ['dragon', 'constructor', '__proto__', 'toString', 1, null]) {
    assert.equal(cleanLook(edit(l => { l.pet = name; })), null, `寵物 ${name}`);
    assert.equal(cleanLook(edit(l => { l.pieces.p.gear = name; })), null, `裝飾 ${name}`);
    assert.equal(cleanLook(edit(l => { l.pieces.p.move = name; })), null, `招式 ${name}`);
  }
  assert.equal(cleanLook(edit(l => { delete l.pieces.q; })), null, '少一種棋子');
});

test('帽子不給國王、皇后戴：頭上的皇冠、蝴蝶結要留著，2D 棋盤只靠這個分辨', () => {
  const hats = Object.keys(GEARS).filter(g => GEARS[g].hat);
  assert.ok(hats.length > 0);
  for (const type of TYPES) {
    const royal = type === 'k' || type === 'q';
    for (const hat of hats) {
      assert.equal(gearsFor(type).includes(hat), !royal);
      assert.equal(cleanLook(edit(l => { l.pieces[type].gear = hat; })) === null, royal);
    }
    assert.ok(gearsFor(type).includes('none'));
  }
});

test('OKLab：換過去再換回來一樣；螢幕顯示不出來的降低鮮豔度，亮度不變', () => {
  for (const hex of COLORS) assert.equal(labToHex(hexToLab(hex)), hex);
  for (const hex of COLORS) {
    for (const L of [0.2, 0.5, 0.8, 0.95]) {
      const [, a, b] = hexToLab(hex);
      assert.ok(Math.abs(light(labToHex([L, a, b])) - L) < 0.01, `${hex} 調到 ${L}`);
    }
  }
  assert.equal(shift('#ffffff', 1), '#ffffff');
  assert.equal(shift('#000000', -1), '#000000');
});

test('毛色：不管選什麼，白方一定亮、黑方一定暗，兩方差很多；範圍裡的照用', () => {
  const near = 0.012;   // 換回 0 到 255 的整數會差一點點
  for (const fur of COLORS) {
    const [w, b] = ['w', 'b'].map(side => sideColors({ fur, mark: null, eyes: null }, side, { fur: '#ffffff' }).fur);
    for (const [side, color] of [['w', w], ['b', b]]) {
      const [lo, hi] = FUR_LIGHT[side], L = light(color);
      assert.ok(L > lo - near && L < hi + near, `${fur} ${side} ${color} ${L}`);
      if (light(fur) >= lo && light(fur) <= hi) assert.equal(color, fur);
    }
    assert.ok(light(w) - light(b) > 0.33, fur);
  }
});

test('眼睛：跟毛色太接近就調開，看得到', () => {
  for (const pal of [PALETTES, DOG_PALETTES]) {
    for (const side of ['w', 'b']) {
      for (const eyes of COLORS) {
        const got = sideColors({ fur: null, mark: null, eyes }, side, { fur: pal[side].F }).eyes;
        assert.ok(Math.abs(light(got) - light(pal[side].F)) > 0.28, `${side} ${eyes} → ${got}`);
      }
    }
  }
});

test('recolored：沒選的顏色不動；選了的整組換掉，都是 #rrggbb，不會多出沒看過的代號', () => {
  for (const pal of [PALETTES, DOG_PALETTES]) {
    for (const side of ['w', 'b']) {
      assert.deepEqual(recolored(pal[side], DEFAULT_LOOK, side), pal[side]);
      const full = recolored(pal[side], { ...DEFAULT_LOOK, fur: '#33aa77', mark: '#8833aa', eyes: '#ff0000' }, side);
      assert.deepEqual(Object.keys(full).sort(), Object.keys(pal[side]).sort());
      for (const [k, v] of Object.entries(full)) if (k !== 'shade') assert.match(v, /^#[0-9a-f]{6}$/, k);
      assert.notEqual(full.F, pal[side].F);
      assert.equal(full.O, pal[side].O, '外框不變');
      assert.equal(full.Au, pal[side].Au, '皇冠不變');
    }
  }
});

test('裝飾的顏色：亮面比較亮、暗面比較暗（全白、全黑除外）', () => {
  for (const color of COLORS) {
    const { Xc, Xl, Xd } = gearColors(color);
    assert.equal(Xc, color);
    assert.ok(light(Xl) >= light(Xc) - 0.01 && light(Xd) <= light(Xc) + 0.01, color);
  }
});
