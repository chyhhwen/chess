// 3D 升變（js/morph3d.js）：時間表、變身中的姿勢、光柱
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { morphAt, morphPlan, morphPose } from '../js/morph3d.js';
import { MAX_CUBES } from '../js/cubes3d.js';

const numbers = v => (typeof v === 'number' ? [v] : typeof v === 'object' && v ? Object.values(v).flatMap(numbers) : []);

for (const [name, plan] of [['完整版', morphPlan({ hop: 300 })], ['接在吃子後面', morphPlan({ hop: 0 })], ['短版', morphPlan({ hop: 240, brief: true })]]) {
  test(`${name}：先落地，再飄起來、變身、降下來；順序對`, () => {
    assert.ok(plan.land <= plan.rise && plan.rise < plan.swap && plan.swap < plan.down && plan.down <= plan.back && plan.back <= plan.end);
    assert.ok(plan.skip >= plan.down && plan.skip <= plan.end, '跳過時已經變好了');
  });

  test(`${name}：變身前是兵、之後是新的棋子；頭尾站在格子上、朝原本的方向`, () => {
    assert.equal(morphPose(plan, plan.swap - 1).after, false);
    assert.equal(morphPose(plan, plan.swap).after, true);
    for (const u of [plan.rise, plan.down, plan.end]) {
      const { y, ry, s } = morphPose(plan, u);
      assert.ok(Math.abs(y) < 1e-6 && Math.abs(Math.sin(ry / 2)) < 1e-6 && Math.abs(s - 1) < 0.2, `${u}：${y} ${ry} ${s}`);
    }
    assert.ok(morphPose(plan, (plan.rise + plan.swap) / 2).y > 0.05, '中間飄在空中');
  });

  test(`${name}：方塊數值正常、沒有超過上限，演完就沒有了`, () => {
    for (let u = 0; u <= plan.end; u += 12) {
      const s = morphAt(plan, u, [0.5, -3.5], [0xffffff, 0x88ccff, 0x3388ff]);
      assert.ok(numbers(s).every(Number.isFinite), `${u}`);
      assert.ok(s.cubes.length < MAX_CUBES && s.glass.length < MAX_CUBES);
    }
    const last = morphAt(plan, plan.end, [0.5, -3.5], [0xffffff, 0x88ccff, 0x3388ff]);
    assert.ok(last.light.power < 1e-9);
  });
}

test('短版不到 1.2 秒，完整版比較久', () => {
  assert.ok(morphPlan({ hop: 240, brief: true }).skip <= 1200);
  assert.ok(morphPlan({ hop: 300 }).skip > 1500);
});
