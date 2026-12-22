// 3D 結局（js/finale3d.js）：四種結局的排戲、皇冠、每隻貓的姿勢、鏡頭、煙火
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CROWN_ON, FINALES, catPose, crownAt, finaleAt, finaleCues, finaleKind, finaleShot, kingPose, stageFinale } from '../js/finale3d.js';
import { ACT_PARTS } from '../js/act3d.js';

const HOME = 0, TAU = 2 * Math.PI;
/** 盤面（FEN 的第一欄）→ stageFinale 要的 cats：白方在下面 */
const catsOf = rows => rows.split('/').flatMap((r, i) => [...r].flatMap(c => (/\d/.test(c) ? Array(+c).fill(null) : [c])).flatMap((c, j) => (c ? [{
  sq: 'abcdefgh'[j] + (8 - i), id: (c < 'a' ? 'w' : 'b') + c.toLowerCase(), at: [j - 3.5, i - 3.5], turn: c < 'a' ? Math.PI : 0 }] : [])));
const BOARDS = {
  開局: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
  擠在角落: 'r1b2rkQ/pppp1ppp/2n5/8/8/8/PPP2PPP/R3K2R',
  殘局: '7k/8/8/8/8/8/8/K6R',
  只剩國王: '8/8/8/3k4/8/3K4/8/8',
};
const RESULTS = [{ winner: 'w', reason: 'checkmate' }, { winner: 'b', reason: 'hearts' }, { winner: 'w', reason: 'resign' }, { winner: 'b', reason: 'timeout' }, { winner: 'w', reason: 'abandon' }, { winner: null, reason: 'stalemate' }];

test('每種結果演哪一種結局', () => {
  assert.deepEqual(RESULTS.map(finaleKind), ['mate', 'mate', 'resign', 'sleep', 'sleep', 'draw']);
  for (const reason of ['timeout', 'abandon', 'agreement', 'threefold', 'insufficient']) assert.equal(finaleKind({ winner: null, reason }), 'draw');
});

for (const [board, rows] of Object.entries(BOARDS)) {
  for (const result of RESULTS) {
    const cats = catsOf(rows), script = stageFinale(result, cats, HOME), { plan, kind } = script;
    test(`${board}、${result.reason}：整段數值正常、方塊不超過上限，鏡頭從玩家的視角出發、最後回來`, () => {
      for (let u = 0; u <= plan.end; u += 50) {
        const shot = finaleShot(script, u), { cubes, glass, light } = finaleAt(script, u, 0.2);
        assert.ok([...shot.eye, ...shot.aim, shot.blend, shot.shake].every(Number.isFinite), `${u}`);
        assert.ok(shot.eye[1] > 0.4, '鏡頭在棋盤上面');
        assert.ok(cubes.length <= 700 && glass.length <= 700 && [...cubes, ...glass].every(c => [...c.p, ...c.s, ...c.r].every(Number.isFinite)));
        assert.ok(light.power >= 0);
        for (const [i, cat] of cats.entries()) {
          const pose = catPose(script, u, cat, i);
          assert.ok(Object.values(pose).flat().every(v => typeof v === 'boolean' || Number.isFinite(v)), `${cat.sq} ${u}`);
        }
      }
      assert.equal(finaleShot(script, 0).blend, 0);
      assert.ok(finaleShot(script, plan.end).blend < 1e-9);
      assert.equal(finaleShot(script, plan.back).blend, 1);
    });

    test(`${board}、${result.reason}：音效照時間排好，都在演完之前`, () => {
      const at = finaleCues(kind).map(c => c.at);
      assert.deepEqual(at, [...at].sort((a, b) => a - b));
      assert.ok(at.length > 0 && at.every(t => t >= 0 && t < plan.end));
    });

    if (kind === 'mate' || kind === 'resign') {
      test(`${board}、${result.reason}：皇冠先戴在頭上，掉下來之後停在棋盤上不動，不會穿過地板`, () => {
        assert.equal(crownAt(script, plan.pop - 1), null);
        const [x, y, z] = crownAt(script, plan.pop).p, [kx, kz] = script.king.at;
        assert.ok(Math.hypot(x - kx, z - kz) < 0.02 && Math.abs(y - CROWN_ON) < 0.02, '從頭上開始');
        let before = null;
        for (let u = plan.pop; u <= plan.end; u += 10) {
          const { p } = crownAt(script, u);
          assert.ok(p[1] > 0.1, `${u}：${p[1]}`);
          if (before) assert.ok(Math.hypot(...p.map((v, i) => v - before[i])) < 0.16, `${u} 跳了一大步`);
          before = p;
        }
        const end = crownAt(script, plan.end);
        assert.deepEqual(crownAt(script, plan.end + 500).p, end.p);
        assert.ok(Math.abs(end.tilt) < 1e-6, '立著');
        assert.ok(Math.abs(end.p[0]) < 4 && Math.abs(end.p[2]) < 4, '在棋盤上');
        assert.equal(kingPose(script, plan.end).parts.crown.sx, 0, '頭上的皇冠收起來了');
        assert.deepEqual(Object.keys(kingPose(script, 0).parts), Object.keys(ACT_PARTS.k));
      });
    }
  }
}

test('結局的誰做什麼：贏的跳起來，輸的睡著或低頭；和棋兩隻國王碰面再回到原位', () => {
  const cats = catsOf(BOARDS.開局), jump = script => cats.map((c, i) => Math.max(...Array.from({ length: 200 }, (_, k) => catPose(script, (k / 200) * script.plan.end, c, i).y ?? 0)));
  const mate = stageFinale({ winner: 'w', reason: 'checkmate' }, cats, HOME);
  jump(mate).forEach((y, i) => { if (cats[i].id[0] === 'w') assert.ok(y > 0.15, cats[i].sq); });
  assert.ok(catPose(mate, mate.plan.end, cats.find(c => c.id === 'bk'), 0).lean[2] > 0.5, '國王倒了');
  const sleep = stageFinale({ winner: 'w', reason: 'timeout' }, cats, HOME);
  for (const [i, c] of cats.entries()) assert.equal(!!catPose(sleep, sleep.plan.end, c, i).shut, c.id[0] === 'b', c.sq);

  const kings = catsOf(BOARDS.殘局), draw = stageFinale({ winner: null, reason: 'agreement' }, kings, HOME);
  const at = (c, u) => { const p = catPose(draw, u, c, 0); return [c.at[0] + p.x, c.at[1] + p.z]; };
  const [w, b] = ['wk', 'bk'].map(id => kings.find(c => c.id === id));
  const gap = u => Math.hypot(...at(w, u).map((v, i) => v - at(b, u)[i]));
  assert.ok(gap(0) > 5 && gap((draw.plan.touch + draw.plan.part) / 2) < 1, '碰鼻子');
  for (const c of [w, b]) assert.ok(Math.hypot(...at(c, draw.plan.end).map((v, i) => v - c.at[i])) < 1e-6, '跳回原位');
});

test('皇冠、國王往哪邊倒：不會掉出棋盤，旁邊有空位就往空的地方', () => {
  for (const rows of Object.values(BOARDS)) {
    for (const winner of ['w', 'b']) {
      const cats = catsOf(rows), { crown, king } = stageFinale({ winner, reason: 'checkmate' }, cats, HOME);
      const spot = [king.at[0] + Math.sin(crown) * 1.3, king.at[1] + Math.cos(crown) * 1.3];
      assert.ok(spot.every(v => Math.abs(v) < 4), `${rows} ${winner}`);
      assert.ok(crown >= 0 && crown < TAU);
    }
  }
});
