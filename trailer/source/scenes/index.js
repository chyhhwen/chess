// 整部片的順序：[名字, 幾秒, 怎麼做]。時間都落在小節線上（一小節 2 秒），配樂在 score.js
import { clash, duels, hearts } from './battle.js';
import { cards, swap } from './cards.js';
import { armies, custom, panel } from './custom.js';
import { online, sides } from './online.js';
import { fetch, title } from './shelf.js';

const ORDER = [
  ['fetch', 12, fetch],
  ['swap', 2, swap],
  ['cards', 6, cards],
  ['custom', 4, custom],
  ['panel', 4, panel],
  ['armies', 4, armies],
  ['duels', 12, duels],
  ['clash', 6, clash],
  ['hearts', 6, hearts],
  ['online', 8, online],
  ['sides', 2, sides],
  ['title', 13, title],   // 最後一秒多是黑的，讓那聲「汪」響完
];

/** 把每一場做好、排好時間：[{ name, from, to, world, update, text }] */
export async function makeScenes(engine, only = null) {
  let from = 0;
  const list = ORDER.map(([name, seconds, make]) => ({ name, from, to: (from += seconds), make }));
  return Promise.all(list.map(async ({ make, ...scene }) => (only && !only.includes(scene.name) ? scene : { ...scene, ...await make(engine) })));
}
export const FILM_SECONDS = ORDER.reduce((n, [, seconds]) => n + seconds, 0);
/** 這一場從第幾秒開始 */
export const startOf = name => ORDER.slice(0, ORDER.findIndex(([n]) => n === name)).reduce((n, [, seconds]) => n + seconds, 0);
