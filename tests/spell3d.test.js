// 3D 吃子過場的魔法（js/spell3d.js）：每種棋子的咒語、被吃的貓的反應
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPELLS, flyMs, spellAt, victimPose } from '../js/spell3d.js';
import { MAX_CUBES } from '../js/cubes3d.js';
import { cinePlan } from '../js/cine3d.js';
import { ATTACK_MS } from '../js/act3d.js';
import { PIECES_3D } from '../pieces/cats.js';

const planOf = (type, dist, more) => cinePlan({ windup: ATTACK_MS[type], fly: flyMs(type, dist), react: SPELLS[type].react, hop: 300, ...more });
const numbers = v => (typeof v === 'number' ? [v] : Object.values(v).flatMap(numbers));

test('每種棋子都有自己的咒語', () => {
  assert.deepEqual(Object.keys(SPELLS).sort(), Object.keys(PIECES_3D).sort());
});

for (const type of Object.keys(SPELLS)) {
  // 隔壁、斜角、整個棋盤那麼遠、（不會發生的）原地
  for (const [from, to] of [[[0.5, 0.5], [0.5, -0.5]], [[0.5, 0.5], [1.5, -0.5]], [[-3.5, 3.5], [3.5, -3.5]], [[0, 0], [0, 0]]]) {
    test(`咒語 ${type}：${from} → ${to} 整段數值正常、沒有超過上限`, () => {
      const plan = planOf(type, Math.hypot(to[0] - from[0], to[1] - from[1]));
      for (let u = 0; u <= plan.end; u += 8) {
        const s = spellAt(type, plan, u, from, to);
        assert.ok(numbers(s).every(Number.isFinite) && numbers(victimPose(type, plan, u, from, to)).every(Number.isFinite), `${u}`);
        // 滿了代表有方塊被丟掉沒畫
        assert.ok(s.cubes.length < MAX_CUBES && s.glass.length < MAX_CUBES, `${u}：${s.cubes.length}、${s.glass.length}`);
        assert.ok(s.light.power >= 0);
      }
    });
  }

  test(`咒語 ${type}：施法前、散掉後什麼都沒有，中間一直看得到`, () => {
    const plan = planOf(type, 3), at = u => spellAt(type, plan, u, [0.5, 2.5], [0.5, -0.5]);
    for (const u of [0, plan.windup - 1, plan.fall + plan.fade, plan.end]) {
      assert.equal(at(u).cubes.length + at(u).glass.length, 0);
      assert.equal(at(u).light.power, 0);
    }
    for (let u = plan.windup + 60; u < plan.fall; u += 10) assert.ok(at(u).cubes.length > 0, `${u}`);
  });

  test(`咒語 ${type}：咒語飛出去之前被吃的貓不動，中招後才有反應`, () => {
    const plan = planOf(type, 3), at = u => victimPose(type, plan, u, [0.5, 2.5], [0.5, -0.5]);
    assert.deepEqual(at(plan.cast - 1), at(0));
    const mid = at((plan.impact + plan.fall) / 2);
    assert.notDeepEqual(mid, at(0));
    assert.ok(mid.s > 0);
  });
}

test('六種咒語的反應都不一樣', () => {
  const seen = Object.keys(SPELLS).map(type => {
    const plan = planOf(type, 3);
    return JSON.stringify(victimPose(type, plan, (plan.impact + plan.fall) / 2, [0.5, 2.5], [0.5, -0.5]));
  });
  assert.equal(new Set(seen).size, seen.length);
});

for (const type of Object.keys(SPELLS)) {
  test(`咒語 ${type}：短版一樣有咒語、有反應，演完就沒有了`, () => {
    const plan = planOf(type, 3, { brief: true }), at = u => spellAt(type, plan, u, [0.5, 2.5], [0.5, -0.5]);
    for (let u = 0; u <= plan.end; u += 5) assert.ok(numbers(at(u)).every(Number.isFinite), `${u}`);
    assert.ok(at((plan.cast + plan.impact) / 2).cubes.length > 0);
    assert.notDeepEqual(victimPose(type, plan, (plan.impact + plan.fall) / 2, [0.5, 2.5], [0.5, -0.5]), victimPose(type, plan, 0, [0.5, 2.5], [0.5, -0.5]));
    assert.equal(at(plan.fall + plan.fade).cubes.length, 0);
  });

  if (type === 'k') continue;   // 國王不會被吃，不會有國王對國王
  test(`對轟 ${type}：雙方的魔法加起來不超過上限，被吃的那隻被推過來之前沒事`, () => {
    for (const [from, to] of [[[0.5, 0.5], [0.5, -0.5]], [[0.5, 0.5], [1.5, -0.5]], [[-3.5, 3.5], [3.5, -3.5]]]) {
      const plan = planOf(type, Math.hypot(to[0] - from[0], to[1] - from[1]), { clash: true });
      for (let u = 0; u <= plan.end; u += 8) {
        const s = spellAt(type, plan, u, from, to);
        assert.ok(numbers(s).every(Number.isFinite), `${u}`);
        assert.ok(s.cubes.length < 2 * MAX_CUBES && s.glass.length < 2 * MAX_CUBES, `${u}：${s.cubes.length}、${s.glass.length}`);
      }
      assert.equal(victimPose(type, plan, plan.push - 1, from, to).s, 1);
    }
  });
}
