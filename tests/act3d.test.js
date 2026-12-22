// 點到棋子時的動作、拿起來的動作（js/act3d.js）：頭尾都是原本的姿勢、部位跟圖層對得上
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACT_PARTS, ACT_MS, ACT_BITS, ATTACK_MS, actPose, castPose, heldPose, hurtPose, attackPose } from '../js/act3d.js';
import { cinePlan } from '../js/cine3d.js';
import { PIECES_3D, PALETTES } from '../pieces/cats.js';

for (const [k, layers] of Object.entries(PIECES_3D)) {
  test(`動作 ${k}：每一層剛好屬於一個部位`, () => {
    const used = Object.values(ACT_PARTS[k]).flatMap(p => p.layers).sort();
    assert.deepEqual(used, layers.map((_, i) => i));
  });

  test(`動作 ${k}：開頭、結尾是原本的姿勢，中間有在動`, () => {
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    const still = t => {
      const { whole, parts, shut } = actPose(k, t);
      return !shut && [whole, ...Object.values(parts)].every(p =>
        [p.x, p.y, p.z, p.rx, p.rz].every(v => near(v, 0)) && near(Math.sin(p.ry / 2), 0) && near(p.sx, 1) && near(p.sy, 1));
    };
    assert.ok(still(0), '開頭');
    assert.ok(still(1), '結尾');
    assert.ok(!still(0.3) && !still(0.65), '中間');
  });

  test(`出招 ${k}：開頭、結尾是原本的姿勢，中間有在動`, () => {
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    const still = t => {
      const { whole, parts, shut } = attackPose(k, t);
      assert.deepEqual(Object.keys(parts), Object.keys(ACT_PARTS[k]));
      return !shut && [whole, ...Object.values(parts)].every(p =>
        [p.x, p.y, p.z, p.rx, p.rz].every(v => near(v, 0)) && near(Math.sin(p.ry / 2), 0) && near(p.sx, 1) && near(p.sy, 1));
    };
    assert.ok(still(0), '開頭');
    assert.ok(still(1), '結尾');
    assert.ok(!still(0.3) && !still(0.65), '中間');
    assert.ok(ATTACK_MS[k] > 0 && ATTACK_MS[k] <= 1000);
  });

  test(`拿起來 ${k}：從原本的姿勢開始，之後一直在動，每個數值都正常`, () => {
    const start = heldPose(k, 0);
    for (const p of [start.whole, ...Object.values(start.parts)]) {
      assert.ok([p.x, p.y, p.z, p.rx, p.ry, p.rz, p.sx - 1, p.sy - 1].every(v => Math.abs(v) < 1e-9));
    }
    for (let s = 0.3; s < 5; s += 0.1) {
      const { whole, parts } = heldPose(k, s);
      assert.deepEqual(Object.keys(parts), Object.keys(ACT_PARTS[k]));
      for (const p of [whole, ...Object.values(parts)]) assert.ok(Object.values(p).every(Number.isFinite) && p.sx > 0.5 && p.sy > 0.5);
      assert.notDeepEqual(heldPose(k, s), heldPose(k, s + 0.05));
    }
  });

  test(`動作 ${k}：時間、碎片的設定都對`, () => {
    assert.ok(ACT_MS[k] > 0 && ACT_MS[k] <= 1500);
    for (const { at, colors } of ACT_BITS[k]) {
      assert.ok(at >= 0 && at < 1);
      for (const side of ['w', 'b']) for (const c of colors) assert.equal(typeof PALETTES[side][c], 'string');
    }
  });
}

const still = ({ whole, parts }) => [whole, ...Object.values(parts)].every(p =>
  [p.x, p.y, p.z, p.rx, p.rz, Math.sin(p.ry / 2), p.sx - 1, p.sy - 1].every(v => Math.abs(v) < 1e-6));

test('施法（完整版、短版、對轟）：頭尾是原本的姿勢，一格一格之間不會跳', () => {
  for (const type of 'pnbrqk') {
    for (const more of [{}, { brief: true }, { clash: true }]) {
      const plan = cinePlan({ windup: ATTACK_MS[type], fly: 300, react: 600, hop: 300, ...more }), end = plan.windup + plan.act + plan.push - plan.cast;
      const name = `${type} ${Object.keys(more)}`;
      assert.ok(still(castPose(type, plan, plan.windup)) && still(castPose(type, plan, end)), name);
      let before = null;
      for (let u = plan.windup; u <= end; u += 5) {
        const { whole } = castPose(type, plan, u), now = [whole.x, whole.y, whole.z];
        assert.ok(now.every(Number.isFinite));
        if (before) assert.ok(Math.hypot(...now.map((v, i) => v - before[i])) < 6, `${name} ${u}`);
        before = now;
      }
    }
  }
});

test('痛得縮一下（三滴血少一顆心）：頭尾是原本的姿勢，中間有在動', () => {
  assert.ok(still(hurtPose('k', 0)) && still(hurtPose('k', 1)) && !still(hurtPose('k', 0.3)));
});
