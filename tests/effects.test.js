// 音效的譜（js/effects.js）：真的出聲要瀏覽器，這裡檢查資料
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAME, MOVES, SPELLS, STAGE, chordTone, stepCues } from '../js/effects.js';
import { SPELLS as SPELLS_3D } from '../js/spell3d.js';
import { FINALES, finaleCues } from '../js/finale3d.js';
import { readMove } from '../js/cine3d.js';
import { HIGHEST, LOWEST } from '../js/piano.js';
import { EMOTES } from '../pieces/emotes.js';

const ALL = { ...SPELLS, ...STAGE, game: GAME, move: MOVES };

test('每種咒語都有蓄力、飛出去、打中、消失的聲音；每個表情、每種棋子走子都有聲音', () => {
  assert.deepEqual(Object.keys(SPELLS).sort(), Object.keys(SPELLS_3D).sort());
  for (const cues of Object.values(SPELLS)) assert.deepEqual(Object.keys(cues), ['charge', 'cast', 'hit', 'vanish']);
  assert.deepEqual(Object.keys(STAGE.mood).sort(), [...Object.keys(EMOTES)].sort());
  assert.deepEqual(Object.keys(MOVES).sort(), ['w', 'b'].flatMap(c => [...'pnbrqk'].map(t => c + t)).sort());
});

test('名稱不重複，結局的時間表用到的聲音都有', () => {
  assert.equal(Object.keys(ALL).length, Object.keys(SPELLS).length + Object.keys(STAGE).length + 2);
  for (const kind of Object.keys(FINALES)) for (const { cue } of finaleCues(kind)) assert.ok(STAGE[kind][cue]?.length, `${kind} ${cue}`);
});

test('每個音都在鍵盤上，音量、長度正常；照那一段伸縮的不會超出太多', () => {
  for (const [set, cues] of Object.entries(ALL)) {
    for (const [cue, voices] of Object.entries(cues)) {
      const name = `${set} ${cue}`;
      assert.ok(voices.length > 0 && voices.length <= 80, `${name} 有 ${voices.length} 個音`);
      for (const { m, step, at, len, gain, fit, bend = [] } of voices) {
        const pitch = step === undefined ? m : chordTone([0, 4, 7], step);
        assert.ok(pitch >= LOWEST && pitch <= HIGHEST, `${name} 的 ${pitch}`);
        assert.ok(bend.every(b => Math.abs(b) <= 24), name);
        assert.ok(gain > 0 && gain <= 0.9 && at >= 0 && len > 0, name);
        assert.ok(at + len <= (fit ? 1.2 : 6), `${name} 到 ${at + len}`);
      }
    }
  }
});

test('chordTone：0 是 C5 以上最低的和弦音，往上、往下都照和弦的順序', () => {
  assert.deepEqual([0, 1, 2, 3, -1, -3].map(s => chordTone([7, 0, 4], s)), [72, 76, 79, 84, 67, 60]);
  assert.deepEqual([0, 1, 4].map(s => chordTone([2, 5, 9, 0], s)), [72, 74, 84]);
});

test('stepCues：走子、吃子、入堡、升變、將軍各有聲音，都是有的譜', () => {
  const ids = s => new Map(s.split(' ').map(x => [x.slice(2), x.slice(0, 2)]));
  const cues = (a, b, more) => {
    const list = stepCues(readMove(ids(a), ids(b)), more);
    for (const [set, cue, ms] of list) assert.ok(ALL[set][cue] && ms >= 0);
    return list.map(([set, cue]) => `${set}.${cue}`);
  };
  assert.deepEqual(cues('wke1 bke8 wpe2', 'wke1 bke8 wpe4'), ['move.wp']);
  assert.deepEqual(cues('wke1 bke8 wpe4 bpd5', 'wke1 bke8 wpd5'), ['game.capture', 'move.wp']);
  assert.deepEqual(cues('wke1 bke8 wrh1', 'wkg1 bke8 wrf1').sort(), ['move.wk', 'move.wr']);
  assert.deepEqual(cues('wke1 bke8 wpa7', 'wke1 bke8 wqa8', { check: true }), ['morph.swap', 'game.check']);
  assert.deepEqual(cues('wke1 bke8 wqa1', 'wke1 bke8 wqa4', { check: true, hurt: true }), ['move.wq', 'heart.crack']);
});
