// 3D 吃子過場的時間表和鏡頭（js/cine3d.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cinePlan, cineAt, cineShot, pickView, blocks, turnTo, rateAt, SLOW_RATE, CINE_IN } from '../js/cine3d.js';

const plan = cinePlan({ windup: 700, fly: 400, react: 600, hop: 300 });

test('時間表照順序：飛下來 → 施法 → 咒語飛過去 → 打中（慢動作包住）→ 消失 → 跳過去 → 飛回去', () => {
  assert.equal(plan.windup, CINE_IN);
  assert.ok(plan.cast > plan.windup && plan.cast < plan.windup + 700, '動作做到一半咒語就飛出去');
  assert.equal(plan.impact, plan.cast + 400);
  assert.equal(plan.fall, plan.impact + 600);
  assert.ok(plan.hop >= plan.fall, '對方消失了才跳過去');
  assert.equal(plan.land, plan.hop + 300);
  assert.ok(plan.land <= plan.end);
  assert.ok(plan.slow[0] < plan.impact && plan.impact < plan.slow[1]);
  assert.ok(plan.slow[1] <= plan.back && plan.back < plan.end);
});

test('只有打中前後是慢動作', () => {
  assert.equal(rateAt(plan, 0), 1);
  assert.equal(rateAt(plan, plan.impact), SLOW_RATE);
  assert.equal(rateAt(plan, plan.slow[1]), 1);
  assert.equal(rateAt(plan, plan.end), 1);
});

test('鏡頭從玩家的視角飛進來、最後回到玩家的視角；震動只在打中之後', () => {
  assert.equal(cineAt(plan, 0).blend, 0);
  assert.equal(cineAt(plan, plan.windup).blend, 1);
  assert.equal(cineAt(plan, plan.impact).blend, 1);
  assert.equal(cineAt(plan, plan.end).blend, 0);
  assert.equal(cineAt(plan, plan.cast).push, 0);
  assert.equal(cineAt(plan, plan.impact).push, 1);
  assert.equal(cineAt(plan, plan.impact - 1).shake, 0);
  assert.ok(cineAt(plan, plan.impact).shake > 0);
  assert.equal(cineAt(plan, plan.end).shake, 0);
  for (let u = 0; u <= plan.end; u += 10) {
    const { blend, bars, push } = cineAt(plan, u);
    assert.ok(blend >= 0 && blend <= 1 && bars === blend && push >= 0 && push <= 1);
  }
});

test('鏡頭在攻擊方後面，跟著咒語往被吃的貓推過去', () => {
  const from = [0.5, 2.5], land = [0.5, -1.5];   // 往對面（-z）走四格
  const a = cineShot(from, land, 0), b = cineShot(from, land, 1);
  assert.ok(a.eye[2] > from[1], '一開始在攻擊方背後');
  assert.ok(b.eye[2] > land[1] && b.eye[2] < a.eye[2], '往前推，但還在被吃的貓前面');
  assert.ok(a.eye[1] < 2.5 && b.eye[1] < a.eye[1], '低角度，越推越低');
  assert.deepEqual([b.aim[0], b.aim[2]], land);
  // 沒有東西擋時，偏向棋盤中間那一側、不用抬高；左右兩邊的棋子對稱
  for (const x of [3.5, -3.5]) {
    const { view, hide } = pickView([x, 0.5], [x, -2.5], []);
    assert.ok(Math.abs(cineShot([x, 0.5], [x, -2.5], 0, view).eye[0]) < 3.5);
    assert.deepEqual([view.lift, hide], [0, []]);
  }
  // 原地（不會發生，但不能算出 NaN）
  assert.ok(cineShot([0, 0], [0, 0], 0.5).eye.every(Number.isFinite));
});

test('blocks：擋在中間的算，旁邊、從頭上看過去、在目標後面的不算', () => {
  const eye = [0, 1, 4], target = [0, 0.5, 0];
  assert.ok(blocks([0, 2], eye, target));
  assert.ok(!blocks([1, 2], eye, target));
  assert.ok(!blocks([0, 2], [0, 5, 4], target));
  assert.ok(!blocks([0, -1], eye, target));
});

test('旁邊有棋子時換一側或抬高；剩下會擋到的都列在 hide，而且不會是攻擊方', () => {
  const from = [0.5, 2.5], victim = [0.5, -0.5];
  const free = pickView(from, victim, []).view;
  const { eye } = cineShot(from, victim, 0.5, free);
  const wall = [{ sq: 'x', at: [(eye[0] + victim[0]) / 2, (eye[2] + victim[1]) / 2] }];
  const moved = pickView(from, victim, wall);
  assert.notDeepEqual(moved.view, free);
  assert.deepEqual(moved.hide, []);
  // 擠滿棋子的棋盤：每一刻擋到被吃的貓的棋子都在 hide 裡
  const all = [];
  for (let x = -3.5; x < 4; x++) for (let z = -3.5; z < 4; z++) if (!(x === 0.5 && (z === 2.5 || z === -0.5))) all.push({ sq: `${x},${z}`, at: [x, z] });
  const full = pickView(from, victim, all);
  for (let push = 0; push <= 1; push += 0.125) {
    const shot = cineShot(from, victim, push, full.view);
    for (const { sq, at } of all) if (blocks(at, shot.eye, [victim[0], 1, victim[1]])) assert.ok(full.hide.includes(sq));
  }
});

test('turnTo：轉完之後雙方的臉朝著對方（主教的臉在側面）', () => {
  const a = [0.5, 2.5], b = [-1.5, 0.5];
  for (const [from, to] of [[a, b], [b, a]]) {
    for (const type of 'pnbrqk') {
      for (const home of [0, Math.PI, Math.PI * 0.3]) {
        const by = turnTo(type, home, from, to), y = home + by;
        const face = type === 'b' ? [Math.cos(y), -Math.sin(y)] : [Math.sin(y), Math.cos(y)];   // 繞 y 軸轉之後臉的方向 [x, z]
        const d = [to[0] - from[0], to[1] - from[1]], len = Math.hypot(...d);
        assert.ok(Math.abs(face[0] - d[0] / len) < 1e-9 && Math.abs(face[1] - d[1] / len) < 1e-9);
        assert.ok(Math.abs(by) <= Math.PI + 1e-9);
      }
    }
  }
});
