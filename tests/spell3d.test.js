// 3D 吃子過場的招式（js/spell3d.js）：每一招長什麼樣子、被吃的貓的反應
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPELLS, flyMs, hitTimes, spellAt, victimPose } from '../js/spell3d.js';
import { MAX_CUBES } from '../js/cubes3d.js';
import { cinePlan } from '../js/cine3d.js';
import { ATTACK_MS } from '../js/act3d.js';
import { MOVES } from '../js/look.js';

/** 每種棋子都可以用任何一招：出招的快慢（棋子決定）輪流配，六種都試得到 */
const typeOf = move => 'pnbrqk'[Object.keys(MOVES).indexOf(move) % 6];
const planOf = (move, dist, more) => cinePlan({ windup: ATTACK_MS[typeOf(move)], fly: flyMs(move, dist), react: SPELLS[move].react, hop: 300, ...more });
const numbers = v => (typeof v === 'number' ? [v] : Object.values(v).flatMap(numbers));

test('可以選的招式每一招都有', () => {
  assert.deepEqual(Object.keys(SPELLS), Object.keys(MOVES));
});

test('打中的聲音：第一下在打中的時候，連打的照順序，都在消失之前（完整版、短版都是）', () => {
  for (const move of Object.keys(SPELLS)) {
    for (const more of [{}, { brief: true }, { clash: true }]) {
      const plan = planOf(move, 3, more), times = hitTimes(move, plan);
      assert.equal(times[0], plan.impact);
      assert.ok(times.every((t, i) => !i || t > times[i - 1]) && times.at(-1) < plan.fall, `${move} ${times}`);
    }
  }
  assert.equal(hitTimes('fire', planOf('fire', 3)).length, 1);
  assert.equal(hitTimes('claw', planOf('claw', 3)).length, 3);
});

for (const move of Object.keys(SPELLS)) {
  // 隔壁、斜角、整個棋盤那麼遠、（不會發生的）原地
  for (const [from, to] of [[[0.5, 0.5], [0.5, -0.5]], [[0.5, 0.5], [1.5, -0.5]], [[-3.5, 3.5], [3.5, -3.5]], [[0, 0], [0, 0]]]) {
    test(`招式 ${move}：${from} → ${to} 整段數值正常、沒有超過上限`, () => {
      const plan = planOf(move, Math.hypot(to[0] - from[0], to[1] - from[1]));
      for (let u = 0; u <= plan.end; u += 8) {
        const s = spellAt(move, plan, u, from, to);
        assert.ok(numbers(s).every(Number.isFinite) && numbers(victimPose(move, plan, u, from, to)).every(Number.isFinite), `${u}`);
        // 滿了代表有方塊被丟掉沒畫
        assert.ok(s.cubes.length < MAX_CUBES && s.glass.length < MAX_CUBES, `${u}：${s.cubes.length}、${s.glass.length}`);
        assert.ok(s.light.power >= 0);
      }
    });
  }

  test(`招式 ${move}：施法前、散掉後什麼都沒有，中間一直看得到`, () => {
    const plan = planOf(move, 3), at = u => spellAt(move, plan, u, [0.5, 2.5], [0.5, -0.5]);
    for (const u of [0, plan.windup - 1, plan.fall + plan.fade, plan.end]) {
      assert.equal(at(u).cubes.length + at(u).glass.length, 0);
      assert.equal(at(u).light.power, 0);
    }
    for (let u = plan.windup + 60; u < plan.fall; u += 10) assert.ok(at(u).cubes.length > 0, `${u}`);
  });

  test(`招式 ${move}：咒語飛出去之前被吃的貓不動，中招後才有反應`, () => {
    const plan = planOf(move, 3), at = u => victimPose(move, plan, u, [0.5, 2.5], [0.5, -0.5]);
    assert.deepEqual(at(plan.cast - 1), at(0));
    const mid = at((plan.impact + plan.fall) / 2);
    assert.notDeepEqual(mid, at(0));
    assert.ok(mid.s > 0);
  });
}

test('每一招的反應都不一樣', () => {
  const seen = Object.keys(SPELLS).map(move => {
    const plan = planOf(move, 3);
    return JSON.stringify(victimPose(move, plan, (plan.impact + plan.fall) / 2, [0.5, 2.5], [0.5, -0.5]));
  });
  assert.equal(new Set(seen).size, seen.length);
});

for (const move of Object.keys(SPELLS)) {
  test(`招式 ${move}：短版一樣有咒語、有反應，演完就沒有了`, () => {
    const plan = planOf(move, 3, { brief: true }), at = u => spellAt(move, plan, u, [0.5, 2.5], [0.5, -0.5]);
    for (let u = 0; u <= plan.end; u += 5) assert.ok(numbers(at(u)).every(Number.isFinite), `${u}`);
    assert.ok(at((plan.cast + plan.impact) / 2).cubes.length > 0);
    assert.notDeepEqual(victimPose(move, plan, (plan.impact + plan.fall) / 2, [0.5, 2.5], [0.5, -0.5]), victimPose(move, plan, 0, [0.5, 2.5], [0.5, -0.5]));
    assert.equal(at(plan.fall + plan.fade).cubes.length, 0);
  });

  test(`對轟 ${move}：雙方的魔法加起來不超過上限，被吃的那隻被推過來之前沒事`, () => {
    for (const [from, to] of [[[0.5, 0.5], [0.5, -0.5]], [[0.5, 0.5], [1.5, -0.5]], [[-3.5, 3.5], [3.5, -3.5]]]) {
      const plan = planOf(move, Math.hypot(to[0] - from[0], to[1] - from[1]), { clash: true });
      for (let u = 0; u <= plan.end; u += 8) {
        const s = spellAt(move, plan, u, from, to);
        assert.ok(numbers(s).every(Number.isFinite), `${u}`);
        assert.ok(s.cubes.length < 2 * MAX_CUBES && s.glass.length < 2 * MAX_CUBES, `${u}：${s.cubes.length}、${s.glass.length}`);
      }
      assert.equal(victimPose(move, plan, plan.push - 1, from, to).s, 1);
    }
  });
}
