// 背景音樂的譜（js/music.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEATS, ENTRY, LENGTH, bar, moodOf } from '../js/music.js';
import { HIGHEST, LOWEST } from '../js/piano.js';

for (const mood of Object.keys(LENGTH)) {
  test(`${mood}：三輪的每一小節，音都在鍵盤上、都在小節裡開始、數值正常`, () => {
    for (let i = 0; i < LENGTH[mood] * 3; i++) {
      const { notes, chord, seconds } = bar(mood, i);
      assert.ok(seconds > 1 && seconds < 4);
      assert.ok(chord.length >= 3 && chord.every(c => Number.isInteger(c) && c >= 0 && c < 12));
      for (const { m, at, len, v } of notes) {
        assert.ok(Number.isInteger(m) && m >= LOWEST && m <= HIGHEST, `第 ${i} 小節的 ${m}`);
        assert.ok(at >= 0 && at < seconds && len > 0 && len <= seconds * 1.01 && v > 0 && v <= 1);
      }
    }
  });

  test(`${mood}：一起響的音沒有刺耳的半音、小九度`, () => {
    for (let i = 0; i < LENGTH[mood] * 3; i++) {
      const { notes } = bar(mood, i);
      for (const a of notes) {
        for (const b of notes) {
          const together = b.at < a.at + a.len - 0.05 && a.at < b.at + b.len - 0.05;
          assert.ok(!together || ![1, 13].includes(b.m - a.m), `第 ${i} 小節：${a.m} 和 ${b.m}`);
        }
      }
    }
  });
}

test('旋律每一小節剛好三拍；從緊張回來時跳過前奏', () => {
  assert.equal(BEATS, 3);
  assert.ok(ENTRY.calm > 0 && ENTRY.calm < LENGTH.calm && ENTRY.tense === 0);
  const quiet = Array.from({ length: LENGTH.calm }, (_, i) => bar('calm', i).notes.length === 0);
  assert.deepEqual(quiet.slice(-3), [false, true, true], '最後休息兩小節');
});

test('同一小節每次都一樣（可以重現），但每一輪的彈法不一樣', () => {
  assert.deepEqual(bar('calm', 5), bar('calm', 5));
  const shape = i => bar('calm', i).notes.map(n => n.m).join();
  assert.equal(new Set([5, 5 + LENGTH.calm, 5 + LENGTH.calm * 2].map(shape)).size, 3);
});

test('moodOf：將軍、剩一顆心、快沒時間才緊張，下完就不緊張', () => {
  assert.equal(moodOf({}), 'calm');
  assert.equal(moodOf({ hearts: { w: 3, b: 2 } }), 'calm');
  assert.equal(moodOf({ check: true }), 'tense');
  assert.equal(moodOf({ hearts: { w: 3, b: 1 } }), 'tense');
  assert.equal(moodOf({ low: true }), 'tense');
  assert.equal(moodOf({ over: true, check: true, low: true, hearts: { w: 0, b: 3 } }), 'calm');
});
