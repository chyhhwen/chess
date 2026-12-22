// 3D 吃子過場的時間表和鏡頭（js/cine3d.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cinePlan, cineAt, cineShot, rateAt, SLOW_RATE, CINE_IN } from '../js/cine3d.js';

const plan = cinePlan(700, 400);

test('時間表照順序：飛下來 → 出招 → 衝過去 → 撞上（慢動作包住）→ 飛回去', () => {
  assert.equal(plan.windup, CINE_IN);
  assert.equal(plan.lunge, CINE_IN + 700);
  assert.equal(plan.impact, plan.lunge + 400);
  assert.ok(plan.slow[0] < plan.impact && plan.impact < plan.slow[1]);
  assert.ok(plan.slow[1] <= plan.back && plan.back < plan.end);
});

test('只有撞上前後是慢動作', () => {
  assert.equal(rateAt(plan, 0), 1);
  assert.equal(rateAt(plan, plan.impact), SLOW_RATE);
  assert.equal(rateAt(plan, plan.slow[1]), 1);
  assert.equal(rateAt(plan, plan.end), 1);
});

test('鏡頭從玩家的視角飛進來、最後回到玩家的視角；震動只在撞上之後', () => {
  assert.equal(cineAt(plan, 0).blend, 0);
  assert.equal(cineAt(plan, plan.windup).blend, 1);
  assert.equal(cineAt(plan, plan.impact).blend, 1);
  assert.equal(cineAt(plan, plan.end).blend, 0);
  assert.equal(cineAt(plan, plan.lunge).push, 0);
  assert.equal(cineAt(plan, plan.impact).push, 1);
  assert.equal(cineAt(plan, plan.impact - 1).shake, 0);
  assert.ok(cineAt(plan, plan.impact).shake > 0);
  assert.equal(cineAt(plan, plan.end).shake, 0);
  for (let u = 0; u <= plan.end; u += 10) {
    const { blend, bars, push } = cineAt(plan, u);
    assert.ok(blend >= 0 && blend <= 1 && bars === blend && push >= 0 && push <= 1);
  }
});

test('鏡頭在攻擊方後面、低低的，往被吃的貓推過去', () => {
  const from = [0.5, 2.5], land = [0.5, -1.5];   // 往對面（-z）走四格
  const a = cineShot(from, land, land, 0), b = cineShot(from, land, land, 1);
  assert.ok(a.eye[2] > from[1], '一開始在攻擊方背後');
  assert.ok(b.eye[2] > land[1] && b.eye[2] < a.eye[2], '往前推，但還在被吃的貓前面');
  assert.ok(a.eye[1] < 1.2 && b.eye[1] < a.eye[1], '低角度，越推越低');
  assert.deepEqual([b.aim[0], b.aim[2]], land);
  // 偏向棋盤中間那一側
  assert.ok(Math.abs(cineShot([3.5, 0.5], [3.5, -2.5], [3.5, -2.5], 0).eye[0]) < 3.5);
  // 原地（不會發生，但不能算出 NaN）
  assert.ok(cineShot([0, 0], [0, 0], [0, 0], 0.5).eye.every(Number.isFinite));
});
