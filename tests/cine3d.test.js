// 3D 吃子過場的時間表和鏡頭（js/cine3d.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cinePlan, cineAt, cineShot, clashShot, clashSpots, duelShot, orbit, pickOrbit, pickView, readMove, blocks, turnTo, rateAt, SLOW_RATE, CINE_IN, BRIEF_MS } from '../js/cine3d.js';
import { ATTACK_MS } from '../js/act3d.js';
import { SPELLS, flyMs } from '../js/spell3d.js';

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

const planOf = (type, move, more) => cinePlan({ windup: ATTACK_MS[type], fly: flyMs(move, 3), react: SPELLS[move].react, hop: 300, ...more });
/** 每種棋子配每一招 */
const PAIRS = [...'pnbrqk'].flatMap(type => Object.keys(SPELLS).map(move => [type, move]));

test('短版：每種棋子用每一招都在一秒左右演完，沒有慢動作；順序跟完整版一樣', () => {
  for (const [type, move] of PAIRS) {
    const p = planOf(type, move, { brief: true });
    assert.equal(p.slow, null);
    assert.ok(p.windup < p.cast && p.cast < p.impact && p.impact < p.fall && p.fall <= p.land && p.land <= p.end);
    assert.ok(p.end <= BRIEF_MS + 1, `${type} ${move}：${p.end}`);
    assert.equal(rateAt(p, p.impact), 1);
  }
});

test('對轟：兩道魔法先在中間撞上、僵持，攻擊方推過去之後才打中', () => {
  for (const [type, move] of PAIRS) {
    const p = planOf(type, move, { clash: true }), [meet, push] = p.clash;
    assert.ok(p.cast < meet && meet < push && push === p.push && push < p.impact && p.impact < p.fall && p.fall <= p.hop && p.land <= p.end);
    assert.ok(p.end < 5000, `${type} ${move}：${p.end}`);
  }
  assert.equal(planOf('q', 'ice').clash, null);
});

test('對轟的鏡頭從側面看，兩隻都在畫面裡；推過去之後接到被吃的貓前面，不會跳一下', () => {
  const from = [0.5, 2.5], victim = [0.5, 1.5], p = planOf('n', 'fire', { clash: true }), { view } = pickView(from, victim, [], true);
  const { a, b } = clashSpots(from, victim), gap = Math.hypot(a[0] - b[0], a[1] - b[1]);
  assert.ok(gap > 2, '隔壁格也要拉開才看得清楚');
  const { eye, aim } = clashShot(from, victim, view.side, 0), look = [aim[0] - eye[0], aim[2] - eye[2]], line = [b[0] - a[0], b[1] - a[1]];
  const cosine = Math.abs(look[0] * line[0] + look[1] * line[1]) / Math.hypot(...look) / Math.hypot(...line);
  assert.ok(cosine < 0.5, `${cosine}`);
  let before = null;
  for (let u = 0; u <= p.end; u += 10) {
    const s = duelShot(p, u, from, victim, view), now = [...s.eye, ...s.aim];
    assert.ok(now.every(Number.isFinite));
    if (before) assert.ok(Math.hypot(...now.map((v, i) => v - before[i])) < 0.6, `${u}`);
    before = now;
  }
});

test('orbit、pickOrbit：在指定的方位、距離、高度；前面有棋子擋著就換一邊或抬高，還擋著的列在 hide', () => {
  const shot = { far: 3, high: 1.5, aim: 0.8 }, s = orbit([1, 2], Math.PI / 2, shot);
  assert.ok(Math.abs(s.eye[0] - 4) < 1e-9 && Math.abs(s.eye[2] - 2) < 1e-9 && s.eye[1] === 1.5);
  assert.deepEqual(s.aim, [1, 0.8, 2]);
  const at = [0.5, 0.5], free = pickOrbit(at, { face: 0, home: 0, others: [], shot });
  assert.deepEqual(free.hide, []);
  const eye = orbit(at, free.angle, { ...shot, high: free.high }).eye;
  const wall = [{ sq: 'x', at: [(eye[0] + at[0]) / 2, (eye[2] + at[1]) / 2] }], moved = pickOrbit(at, { face: 0, home: 0, others: wall, shot });
  assert.ok(moved.angle !== free.angle || moved.high !== free.high);
  assert.deepEqual(moved.hide, []);
});

test('readMove：走子、吃子、過路兵、入堡、升變、悔棋、開新局都分得出來', () => {
  const ids = s => new Map(s.split(' ').map(x => [x.slice(2), x.slice(0, 2)]));
  const read = (a, b) => readMove(ids(a), ids(b));
  assert.deepEqual(read('wke1 wpe2', 'wke1 wpe4'), { moves: [['e2', 'e4', 'wp']], captured: [], promo: null, jump: false });
  assert.deepEqual(read('wpe4 bpd5', 'wpd5'), { moves: [['e4', 'd5', 'wp']], captured: [['d5', 'bp']], promo: null, jump: false });
  assert.deepEqual(read('wpe5 bpd5', 'wpd6'), { moves: [['e5', 'd6', 'wp']], captured: [['d5', 'bp']], promo: null, jump: false }, '過路兵');
  assert.equal(read('wke1 wrh1', 'wkg1 wrf1').moves.length, 2);
  assert.deepEqual(read('wpa7 bke8', 'wqa8 bke8').promo, { from: 'a7', to: 'a8', pawn: 'wp', id: 'wq' });
  const both = read('bph2 wng1 wke1', 'bqg1 wke1');
  assert.deepEqual([both.promo, both.captured], [{ from: 'h2', to: 'g1', pawn: 'bp', id: 'bq' }, [['g1', 'wn']]], '吃子同時升變');
  const undone = read('wpd5', 'wpe4 bpd5');   // 悔棋：被吃的回來了
  assert.deepEqual([undone.moves, undone.captured, undone.promo], [[['d5', 'e4', 'wp']], [], null]);
  assert.equal(read('wqa8 bke8', 'wpa7 bke8').promo, null, '升變的悔棋不是升變');
  assert.ok(read('wke1 bke8', 'wke1 bke8 wpa2 wpb2 wpc2').jump);
});
