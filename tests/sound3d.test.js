// 3D 吃子過場的音效配方（js/sound3d.js）：真的出聲要瀏覽器，這裡檢查資料
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, LAND } from '../js/sound3d.js';
import { SPELLS } from '../js/spell3d.js';

test('每種咒語都有蓄力、飛出去、打中、消失的聲音', () => {
  assert.deepEqual(Object.keys(SOUNDS).sort(), Object.keys(SPELLS).sort());
  for (const cues of Object.values(SOUNDS)) assert.deepEqual(Object.keys(cues), ['charge', 'cast', 'hit', 'vanish']);
});

test('每個聲音的數值 Web Audio 都收（頻率、音量不能是 0，漸強要在結束前）', () => {
  for (const voice of [LAND, ...Object.values(SOUNDS).flatMap(c => Object.values(c))].flat()) {
    assert.ok(voice.f.length === 2 && voice.f.every(f => f >= 20 && f <= 12000), JSON.stringify(voice));
    assert.ok(voice.gain > 0 && voice.gain <= 1 && voice.at >= 0 && voice.attack > 0 && voice.attack < voice.len);
    if (voice.fit) assert.ok(voice.at + voice.len <= 1.05, '照那一段伸縮的不能超出那一段');
    else assert.ok(voice.at + voice.len <= 2);
  }
});
