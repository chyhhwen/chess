// 鋼琴錄音（js/piano.js）：檔案都在、每個音都找得到夠近的錄音。真的出聲要瀏覽器
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { SAMPLES, LOWEST, HIGHEST, midi, pick } from '../js/piano.js';

const dir = layer => new URL(`../assets/piano/${layer}/`, import.meta.url);

test('列出來的錄音都有檔案、是 MP3，也沒有多的；全部不到 1.2 MB', () => {
  let total = 0;
  for (const [layer, notes] of Object.entries(SAMPLES)) {
    assert.deepEqual(readdirSync(dir(layer)).sort(), Object.keys(notes).map(m => `${m}.mp3`).sort());
    for (const m of Object.keys(notes)) {
      const file = readFileSync(new URL(`${m}.mp3`, dir(layer)));
      assert.ok(file[0] === 0xff && (file[1] & 0xe0) === 0xe0 || file.toString('latin1', 0, 3) === 'ID3', `${layer} ${m} 不是 MP3`);
      total += file.length;
    }
  }
  assert.ok(total < 1.2e6, `${total}`);
});

test('音名換成 MIDI 音高', () => {
  assert.deepEqual(['C4', 'A4', 'A0', 'C8', 'F#5', 'Gb5', 'Bb3'].map(midi), [60, 69, 21, 108, 78, 78, 58]);
});

test('整個鍵盤的音都有錄音可以用，升降不超過三個半音；用力彈沒錄到的高音改用中等力道的', () => {
  for (const force of ['mf', 'ff']) {
    for (let m = LOWEST; m <= HIGHEST; m++) {
      const { layer, from, rate } = pick(m, force);
      assert.ok(from in SAMPLES[layer]);
      assert.ok(Math.abs(m - from) <= 3, `${m} 用 ${from}`);
      assert.ok(Math.abs(rate - 2 ** ((m - from) / 12)) < 1e-12);
    }
  }
  assert.equal(pick(30, 'ff').layer, 'ff');
  assert.equal(pick(100, 'ff').layer, 'mf');
});
