// 3D 的表情動作、三滴血的心（js/mood3d.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CRACK_MS, MOOD_MS, heartsAt, moodAt, moodPose } from '../js/mood3d.js';
import { bag } from '../js/cubes3d.js';
import { EMOTES } from '../pieces/emotes.js';

const REST = { x: 0, y: 0, ry: 0, rz: 0, sx: 1, sy: 1, shut: false };
const near = (a, b) => Object.keys(b).every(k => (typeof b[k] === 'number' ? Math.abs(a[k] - b[k]) < 1e-6 : a[k] === b[k]));

for (const emote of Object.keys(EMOTES)) {
  test(`${emote}：每隻貓頭尾都是平常的樣子，中間有在動，不會飛走、壓扁`, () => {
    for (const i of [0, 1, 7, 15]) {
      assert.ok(near(moodPose(emote, 0, i), REST) && near(moodPose(emote, MOOD_MS, i), REST), `第 ${i} 隻`);
      let moved = false;
      for (let ms = 0; ms <= MOOD_MS; ms += 20) {
        const p = moodPose(emote, ms, i);
        assert.ok(p.y >= -1e-9 && p.y < 0.8 && p.sx > 0.7 && p.sx < 1.4 && p.sy > 0.7 && p.sy < 1.4 && Math.abs(p.rz) < 0.5);
        moved ||= !near(p, REST);
      }
      assert.ok(moved);
    }
  });

  test(`${emote}：國王頭上有符號，前後都沒有`, () => {
    let most = 0;
    for (let ms = 0; ms <= MOOD_MS; ms += 20) {
      const { cubes, glass } = moodAt(emote, ms, [0.5, 1.28, 3.5], 0.3);
      assert.ok([...cubes, ...glass].every(c => [...c.p, ...c.s, ...c.r].every(Number.isFinite)));
      most = Math.max(most, cubes.length);
    }
    assert.ok(most > 3);
    assert.equal(moodAt(emote, MOOD_MS, [0, 1, 0], 0).cubes.length, 0);
    assert.equal(moodAt(emote, 0, [0, 1, 0], 0).cubes.length, 0);
  });
}

test('頭上已經有三滴血的心時，符號往上讓開；眼淚還是從眼睛流', () => {
  const low = (emote, lift) => Math.min(...moodAt(emote, 1100, [0, 1.28, 0], 0, lift).cubes.map(c => c.p[1]));
  for (const emote of ['happy', 'surprised', 'thinking', 'love']) assert.ok(Math.abs(low(emote, 0.4) - low(emote, 0) - 0.4) < 1e-6, emote);
  assert.equal(low('crying', 0.4), low('crying', 0));
});

test('三滴血的心：剩幾顆就幾顆紅的，碎掉的那一下多出碎片，碎完就跟平常一樣', () => {
  const draw = (left, crack = null) => {
    const b = bag(400);
    heartsAt(b.add, [0, 1.5, 0], left, 3, 0, crack);
    return b.cubes;
  };
  const red = cubes => cubes.filter(c => c.color === 0xff4f5e).length;
  assert.ok(red(draw(3)) > red(draw(2)) && red(draw(2)) > red(draw(1)) && red(draw(0)) === 0);
  assert.equal(draw(3).length, draw(0).length, '沒了的心還是畫（暗的）');
  assert.ok(draw(2, CRACK_MS / 2).length > draw(2).length);
  assert.deepEqual(draw(2, CRACK_MS), draw(2));
});
