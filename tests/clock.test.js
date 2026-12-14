import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Clock, TIME_CONTROLS, MAX_GAP_MS, timeControlName, timeControlText, formatClock, untilNextChange } from '../js/clock.js';

/** 假的時間：t.now 隨便調，棋鐘照它算 */
function setup(left = { w: 60000, b: 60000 }) {
  const t = { now: 5000 };
  return { t, clock: new Clock(left, () => t.now) };
}

test('時制選項：不計時、3+2、5+0、10+5、15+10', () => {
  assert.deepEqual(TIME_CONTROLS.map(timeControlName), ['不計時', '3+2', '5+0', '10+5', '15+10']);
  assert.deepEqual(TIME_CONTROLS[1], { initial: 180000, increment: 2000 });
  assert.equal(timeControlText(TIME_CONTROLS[1]), '每人 3 分鐘，每走一步加 2 秒');
  assert.equal(timeControlText(TIME_CONTROLS[2]), '每人 5 分鐘，不加秒');
  assert.equal(timeControlText(null), '不計時');
});

test('顯示：分:秒，不到一秒的捨去；剩不到 10 秒多一位小數；超過一小時加上小時', () => {
  const cases = [
    [180000, '3:00'], [179999, '2:59'], [900000, '15:00'], [61000, '1:01'], [10000, '0:10'],
    [9999, '0:09.9'], [1234, '0:01.2'], [99, '0:00.0'], [0, '0:00.0'], [3723000, '1:02:03'],
  ];
  for (const [ms, text] of cases) assert.equal(formatClock(ms), text, String(ms));
});

test('下一次更新：剛好在顯示的文字會變的時候，早 1 毫秒都還沒變', () => {
  for (const ms of [180000, 179999, 60500, 10999, 10001, 10000, 9999, 9950, 1000, 101, 100, 57]) {
    const wait = untilNextChange(ms);
    assert.equal(formatClock(ms - wait + 1), formatClock(ms), `${ms} 早 1 毫秒`);
    if (ms >= wait) assert.notEqual(formatClock(ms - wait), formatClock(ms), `${ms} 剛好`);
  }
});

test('一開始停著；輪到誰就扣誰的，停了就不扣', () => {
  const { t, clock } = setup();
  t.now += 3000;
  assert.deepEqual(clock.left, { w: 60000, b: 60000 }, '還沒開始跑');
  assert.equal(clock.running, null);
  clock.run('w');
  t.now += 1500;
  assert.deepEqual(clock.left, { w: 58500, b: 60000 }, '不用 tick 也看得到現在剩多少');
  clock.run('b');
  t.now += 500;
  assert.deepEqual(clock.left, { w: 58500, b: 59500 });
  clock.run(null);
  t.now += 4000;
  assert.deepEqual(clock.left, { w: 58500, b: 59500 });
});

test('走子：照回報的時間（含加秒）；超時歸零', () => {
  const { t, clock } = setup();
  clock.run('w');
  t.now += 2000;
  clock.apply({ type: 'MOVE', by: 'w', clock: 59000 });
  clock.run('b');
  assert.deepEqual(clock.left, { w: 59000, b: 60000 });
  t.now += 700;
  clock.apply({ type: 'RESIGN', by: 'w' });
  assert.deepEqual(clock.left, { w: 59000, b: 59300 }, '別的事件不改時間');
  clock.apply({ type: 'FLAG', by: 'b' });
  assert.equal(clock.left.b, 0);
});

test('時間用完：停在 0，只有在跑的那方算超時', () => {
  const { t, clock } = setup({ w: 1500, b: 0 });
  clock.run('w');
  assert.equal(clock.expired, false, '黑方是 0，但現在跑的是白方');
  t.now += 1499;
  assert.equal(clock.expired, false);
  t.now += 1;
  assert.equal(clock.expired, true);
  t.now += 5000;
  clock.tick();
  assert.equal(clock.left.w, 0);
  clock.run(null);
  assert.equal(clock.expired, false);
});

test('網頁停住很久（鎖螢幕、睡眠）：兩次更新之間最多只算 MAX_GAP_MS；平常一直更新就不受影響', () => {
  const { t, clock } = setup();
  clock.run('w');
  t.now += 3 * 60 * 1000;
  assert.equal(clock.left.w, 60000 - MAX_GAP_MS);
  clock.tick();
  for (let i = 0; i < 15; i++) {
    t.now += 1000;
    clock.tick();
  }
  assert.equal(clock.left.w, 60000 - MAX_GAP_MS - 15000);
});

test('時間倒退（不應該發生）也不會讓剩下的時間變多', () => {
  const { t, clock } = setup();
  clock.run('w');
  t.now -= 3000;
  assert.equal(clock.left.w, 60000);
  clock.tick();
  t.now += 1000;
  assert.equal(clock.left.w, 59000);
});
