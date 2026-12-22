// 寵物的裝飾：大廳「自定義」選的項圈、圍巾、帽子……（有哪些、叫什麼名字在 js/look.js 的 GEARS，兩邊的代號要一樣）
// Required Notice: Copyright chyhhwen (https://github.com/chyhhwen)
// 授權：PolyForm Noncommercial 1.0.0（見同資料夾的 LICENSE），跟專案其他程式碼的 MIT 不同。
//
// 格式跟棋子一樣（見 cats.js 開頭），顏色用 Xc（Xl 亮、Xd 暗），由玩家選的顏色算出來。
// 每種裝飾畫兩個版本：side 給側身的（2D 的國王、皇后、主教、騎士，3D 的主教）、front 給正面的，
// 都用相對座標，再照 FLAT、SOLID 記的位置放到每種棋子身上：
// - 戴在頭上的：(0, 0) 側臉是頭的左上角，正面是頭頂那一列的正中間
// - 戴在脖子、背上的：y = 0 是頭下面那一列，x = 0 側身是背的那一邊、正面是正中間
// 城堡只露出頭，脖子上的裝飾改成綁在箱子（狗是飼料碗）上。

const shift = (rects, dx, dy) => rects.map(([x, y, w, h, c]) => [x + dx, y + dy, w, h, c]);
/** 左右翻面（正中間那一行是 x = 0） */
const flip = rects => rects.map(([x, y, w, h, c]) => [1 - x - w, y, w, h, c]);
const both = rects => [...rects, ...flip(rects)];

/* ═══ 位置 ═══ */
// 2D：head [哪一面, x, y]、neck [哪一面, x, y, 寬]，tall 是脖子到地面幾格；eye 是眼睛在頭頂下面第幾列（[貓, 狗]）
const FLAT = {
  k: { head: ['side', -1, -20], neck: ['side', -3, -13, 7], tall: 13, eye: [2, 1] },
  q: { head: ['side', -1, -20], neck: ['side', -3, -13, 7], tall: 13, eye: [2, 1] },
  b: { head: ['side', -2, -22], neck: ['side', -5, -15, 8], tall: 13, eye: [1, 1] },
  n: { head: ['side', 2, -22], neck: ['side', -1, -15, 6], leap: true, eye: [2, 1] },
  r: { head: ['front', 0, -19], neck: ['box', 0, -10], eye: [2, 2] },
  p: { head: ['front', 0, -15], neck: ['front', 0, -8, 9], tall: 8, eye: [2, 2] },
};
// 3D 另外要知道：wide 頭多寬、z 頭往前幾格、face 臉在頭的中心前面幾格；on 是頭、身體跟著哪個部位動（js/act3d.js 的 ACT_PARTS）
const SOLID = {
  k: { head: ['front', 0, -21], wide: 11, face: 6, neck: ['front', 0, -13, 9], tall: 13, on: ['head', 'body'] },
  q: { head: ['front', 0, -21], wide: 11, face: 6, neck: ['front', 0, -13, 9], tall: 13, on: ['head', 'body'] },
  b: { head: ['side', -2, -22], neck: ['side', -5, -15, 8], tall: 13, eye: [1, 1], on: ['still', 'still'] },
  n: { head: ['front', 0, -22], wide: 9, z: 5, face: 6, neck: ['front', 0, -15, 9], leap: true, on: ['all', 'all'] },
  r: { head: ['front', 0, -19], wide: 9, face: 5, neck: ['box', 0, -10], on: ['cat', 'still'] },
  p: { head: ['front', 0, -15], wide: 9, face: 6, neck: ['front', 0, -8, 11], tall: 8, on: ['all', 'all'] },
};

/* ═══ 圖：2D 用一層，3D 用同一張圖加上厚度 ═══ */
const FLOWER = [
  [[-1, -2, 3, 5, 'Xc'], [-2, -1, 5, 3, 'Xc']],
  [[0, 0, 1, 1, 'Au'], [-1, -1, 1, 1, 'Xl'], [1, -1, 1, 1, 'Xl'], [-1, 1, 1, 1, 'Xd'], [1, 1, 1, 1, 'Xd']],
];
const PARTY = [
  [[-2, -2, 5, 2, 'Xc'], [-1, -4, 3, 2, 'Xc'], [0, -5, 1, 1, 'Xc'], [-1, -7, 3, 2, 'Au']],
  [[-1, -2, 1, 1, 'Al'], [1, -1, 1, 1, 'Al'], [0, -4, 1, 1, 'Al'], [2, -2, 1, 1, 'Xd']],
];
const TOPHAT = [
  [[-3, -1, 7, 1, 'Xc'], [-2, -6, 5, 5, 'Xc']],
  [[-2, -2, 5, 1, 'Al'], [-1, -5, 1, 2, 'Xl']],
];
const BELL = [[[-1, 0, 3, 2, 'Au']], [[0, 1, 1, 1, 'O'], [-1, 0, 1, 1, 'Al']]];
const WING = [                                                         // 左邊的翅膀，右邊翻面，兩片在背的正中間接起來
  [[-11, -4, 3, 1, 'Xc'], [-12, -3, 6, 1, 'Xc'], [-12, -2, 8, 1, 'Xc'], [-11, -1, 9, 1, 'Xc'], [-10, 0, 11, 1, 'Xc'], [-9, 1, 10, 1, 'Xc'], [-7, 2, 7, 1, 'Xc'], [-4, 3, 4, 1, 'Xc']],
  [[-10, -2, 4, 1, 'Xd'], [-9, 0, 6, 1, 'Xd'], [-6, 2, 4, 1, 'Xd']],
];
const SIDE_WING = [
  [[-7, -5, 3, 1, 'Xc'], [-8, -4, 6, 2, 'Xc'], [-7, -2, 8, 2, 'Xc'], [-5, 0, 7, 2, 'Xc'], [-2, 2, 4, 1, 'Xc']],
  [[-6, -2, 5, 1, 'Xd'], [-4, 0, 4, 1, 'Xd']],
];
const BOX_WING = [                                                     // 箱子兩邊的小翅膀
  [[-15, -4, 2, 1, 'Xc'], [-16, -3, 4, 3, 'Xc'], [-15, 0, 3, 2, 'Xc'], [-13, 2, 1, 1, 'Xc']],
  [[-15, -1, 3, 1, 'Xd']],
];
const LENS = [[-3, 0, 3, 2, 'Xc'], [1, 0, 3, 2, 'Xc'], [0, 0, 1, 1, 'Xc']];
const GLINT = [[-3, 0, 1, 1, 'Xl'], [1, 0, 1, 1, 'Xl']];
const TIE = [
  [[-3, 0, 2, 3, 'Xc'], [2, 0, 2, 3, 'Xc'], [-1, 1, 3, 1, 'Xc']],
  [[-1, 1, 3, 1, 'Xd'], [-3, 0, 1, 1, 'Xl'], [2, 0, 1, 1, 'Xl']],
];

/** 側身的披風：從脖子往後散開到地上；騎士是被風吹得往後飄 */
const sideCape = (tall, leap) => (leap
  ? [[[-3, 0, 7, 2, 'Xc'], [-7, -1, 6, 4, 'Xc'], [-11, -2, 5, 4, 'Xc'], [-13, -3, 3, 3, 'Xc']], [[-6, 1, 4, 1, 'Xd'], [-10, 0, 4, 1, 'Xd']]]
  : [[[-1, 0, 5, 2, 'Xc'], [-3, 2, 6, 3, 'Xc'], [-5, 5, 7, 3, 'Xc'], [-7, 8, 8, tall - 9, 'Xc']],
    [[-1, 3, 1, tall - 4, 'Xd'], [-4, 7, 1, tall - 8, 'Xd']]]);
const strip = (w, h) => [-(w >> 1), 0, w, h, 'Xc'];

/* ═══ 2D ═══ */
/** 畫在本體下面的（披風、翅膀）和上面的 */
const FLAT_GEAR = {
  collar: ({ neck: [view, , , w] }) => ({ over: view === 'side'
    ? [[[[0, 0, w, 2, 'Xc']], []], [shift(BELL[0], w - 1, 2), shift(BELL[1], w - 1, 2)]]
    : view === 'box' ? [[[[-13, 0, 26, 2, 'Xc']], []], [shift(BELL[0], -1, 2), shift(BELL[1], -1, 2)]]
      : [[[strip(w, 2)], []], [shift(BELL[0], 0, 2), shift(BELL[1], 0, 2)]] }),
  scarf: ({ neck: [view, , , w] }) => ({ over: view === 'side'
    ? [[[[-4, 1, 4, 2, 'Xc'], [-6, 2, 3, 4, 'Xc']], [[-6, 5, 1, 1, 'Xd'], [-4, 5, 1, 1, 'Xd'], [-6, 3, 3, 1, 'Xl']]],
      [[[-1, -1, w + 2, 3, 'Xc']], [[1, -1, 1, 3, 'Xl'], [4, -1, 1, 3, 'Xl']]]]
    : view === 'box'
      ? [[[[-10, 2, 4, 6, 'Xc']], [[-10, 5, 4, 1, 'Xl'], [-9, 7, 1, 1, 'Xd'], [-7, 7, 1, 1, 'Xd']]], [[[-13, -1, 26, 3, 'Xc']], [-9, -3, 3, 9].map(x => [x, -1, 1, 3, 'Xl'])]]
      : [[[[1, 2, 3, 5, 'Xc']], [[1, 4, 3, 1, 'Xl'], [1, 6, 1, 1, 'Xd'], [3, 6, 1, 1, 'Xd']]], [[[-5, -1, 11, 3, 'Xc']], [[-3, -1, 1, 3, 'Xl'], [0, -1, 1, 3, 'Xl'], [3, -1, 1, 3, 'Xl']]]] }),
  bowtie: ({ neck: [view, , , w] }) => ({ over: [[
    shift(TIE[0], view === 'side' ? w - 2 : 0, 0), shift(TIE[1], view === 'side' ? w - 2 : 0, 0)]] }),
  cape: ({ neck: [view, , , w], tall, leap }) => (view === 'side'
    ? { over: [sideCape(tall, leap), [[[w - 2, 0, 2, 2, 'Au']], [[w - 2, 0, 1, 1, 'Al']]]] }
    : view === 'box' ? { under: [[[[-7, -8, 15, 7, 'Xc'], [-16, -1, 32, 11, 'Xc']], []]] }
      : { under: [[[[-7, 0, 15, 2, 'Xc'], [-9, 2, 19, tall - 2, 'Xc']], []]], over: [[[strip(w, 1), [-1, 0, 3, 2, 'Au']], [[-1, 0, 1, 1, 'Al']]]] }),
  wings: ({ neck: [view] }) => (view === 'side' ? { over: [SIDE_WING] }
    : view === 'box' ? { over: [[BOX_WING[0], BOX_WING[1]], [shift(flip(BOX_WING[0]), -1, 0), shift(flip(BOX_WING[1]), -1, 0)]] }
      : { under: [[both(WING[0]), both(WING[1])]] }),
  shades: ({ head: [view], eye }) => ({ over: [view === 'side'
    ? [[[4, eye, 4, 2, 'Xc']], [[1, eye, 3, 1, 'O'], [4, eye, 1, 1, 'Xl']]]
    : [shift([...LENS, [-4, 0, 9, 1, 'Xc']], 0, eye), shift(GLINT, 0, eye)]] }),
  flower: ({ head: [view] }) => ({ over: [view === 'side' ? [shift(FLOWER[0], 2, -1), shift(FLOWER[1], 2, -1)] : [shift(FLOWER[0], -3, -1), shift(FLOWER[1], -3, -1)]] }),
  party: ({ head: [view] }) => ({ over: [view === 'side' ? [shift(PARTY[0], 3, 0), shift(PARTY[1], 3, 0)] : PARTY] }),
  tophat: ({ head: [view] }) => ({ over: [view === 'side' ? [shift(TOPHAT[0], 3, 0), shift(TOPHAT[1], 3, 0)] : TOPHAT] }),
  phones: ({ head: [view] }) => ({ over: view === 'side'
    ? [[[[2, -1, 2, 4, 'Xd']], []], [[[1, 2, 4, 4, 'Xc']], [[2, 3, 2, 2, 'Xl']]]]
    : [[[[-4, -1, 9, 1, 'Xd'], ...both([[-5, 0, 1, 3, 'Xd']])], []], ...[[[-6, 1, 2, 4, 'Xc']], [[5, 1, 2, 4, 'Xc']]].map(cup => [cup, []])] }),
};

/** 棋子 type 戴上 id 時，2D 多出來的圖層：under 畫在本體下面（城堡是畫在箱子後壁和頭之間）、over 蓋在上面 */
export function flatGear(pet, type, id) {
  if (id === 'none') return { under: [], over: [] };
  const spot = FLAT[type], [, x, y] = spot[HEAD_GEAR.has(id) ? 'head' : 'neck'];
  const { under = [], over = [] } = FLAT_GEAR[id]({ ...spot, eye: spot.eye[pet === 'dog' ? 1 : 0] });
  const place = layers => layers.map(([parts, det]) => [shift(parts, x, y), shift(det, x, y)]);
  return { under: place(under), over: place(over) };
}
const HEAD_GEAR = new Set(['shades', 'flower', 'party', 'tophat', 'phones']);

/* ═══ 3D ═══ */
/** 繞身體一圈的帶子：身體越靠兩邊越薄（見 js/voxel.js 的 halfDepth），帶子比它多一格。tight 是兩邊不要凸出來 */
const ring = (x, y, w, h, c = 'Xc', tight = false) => {
  const halves = tight ? [3, 4, 6, 7] : [2, 3, 4, 6, 7];
  return halves.map((half, i) => [[[x + i, y, w - 2 * i, h, c]], [], [], { half }]);
};
/** 照著哪一面、多寬，在脖子上繞一圈 */
const around = ([view, , , w], y, h, c) => (view === 'side' ? ring(-1, y, w + 2, h, c)
  : view === 'box' ? ring(-13, y, 26, h, c)
    : w > 9 ? ring(-(w >> 1), y, w, h, c, true) : ring(-(w >> 1) - 1, y, w + 2, h, c));
/** 一片：z 是正中間往前（負的是往後）幾格，half 是前後各幾格厚 */
const plate = ([parts, det = []], z, half = 1) => [parts, det, det, { z, half }];
const move = ([parts, det, back = det, depth], x, y) => [shift(parts, x, y), shift(det, x, y), shift(back, x, y), depth];

const SOLID_GEAR = {
  collar: ({ neck }) => [...around(neck, 0, 2), neck[0] === 'side' ? move(plate(BELL, 0), neck[3] + 1, 2) : move(plate(BELL, 7), neck[0] === 'box' ? -1 : 0, 2)],
  scarf: ({ neck }) => [...around(neck, neck[0] === 'box' ? -1 : 0, 3), neck[0] === 'side'
    ? plate([[[-4, 1, 4, 2, 'Xc'], [-6, 2, 3, 5, 'Xc']], [[-6, 4, 3, 1, 'Xl']]], 0, 2)
    : neck[0] === 'box' ? plate([[[-10, 2, 4, 6, 'Xc']], [[-10, 5, 4, 1, 'Xl']]], 6) : plate([[[1, 2, 3, 5, 'Xc']], [[1, 4, 3, 1, 'Xl']]], 7)],
  bowtie: ({ neck }) => [...around(neck, 0, 1, 'Xd'), neck[0] === 'side'
    ? plate([[[neck[3], -1, 2, 3, 'Xc']]], 0, 4) : move(plate([[...TIE[0], [-1, 0, 3, 3, 'Xc']], TIE[1]], 7), neck[0] === 'box' ? -1 : 0, 0)],
  cape: ({ neck, tall, leap }) => {
    if (neck[0] === 'box') return [plate([[[-7, -8, 15, 3, 'Xc'], [-9, -5, 19, 14, 'Xc']], [[-4, -4, 1, 13, 'Xd'], [4, -4, 1, 13, 'Xd']]], -7)];
    // 越下面離身體越遠，像掛在背後散開
    if (neck[0] === 'side') return [...around(neck, 0, 1), ...[[1, 3, 4], [4, 3, 5], [7, 3, 6], [10, tall - 11, 7]].map(([y, h, half], i) => [[[-2 - i, y, 2, h, 'Xc']], [], [], { half }])];
    if (leap) return [...around(neck, 0, 1), plate([[[-4, -1, 9, 1, 'Xc']]], -5, 3), plate([[[-5, -2, 11, 1, 'Xc']]], -10, 3)];
    const rows = [[0, 3, 11], [3, 4, 15], [7, tall - 7, 17]];
    return [...around(neck, 0, 1), ...rows.map(([y, h, w], i) => plate([[[-(w >> 1), y, w, h, 'Xc']], [[-3, y, 1, h, 'Xd'], [3, y, 1, h, 'Xd']]], -6 - i))];
  },
  wings: ({ neck }) => (neck[0] === 'side' ? [plate(SIDE_WING, 6), plate(SIDE_WING, -6)]
    : neck[0] === 'box' ? [plate([[...BOX_WING[0], ...shift(flip(BOX_WING[0]), -1, 0)], [...BOX_WING[1], ...shift(flip(BOX_WING[1]), -1, 0)]], 0)]
      : [plate([both(WING[0]), both(WING[1])], -7)]),
  // 側身的兩邊各一片鏡片；正面的鏡腳沿著頭的兩邊往後
  shades: ({ head: [view], wide, face, eye = 2 }) => (view === 'side'
    ? [4, -4].map(z => plate([[[1, eye, 7, 1, 'O'], [5, eye, 3, 2, 'Xc']], [[5, eye, 1, 1, 'Xl']]], z, 2))
    : [plate([both([[-(wide >> 1), eye, 1, 1, 'O']])], face - 4, 4), plate([shift([...LENS, [-(wide >> 1), 0, wide, 1, 'Xc']], 0, eye), shift(GLINT, 0, eye)], face, 1)]),
  flower: ({ head: [view] }) => [move(plate(FLOWER, 0), view === 'side' ? 2 : -3, -1)],
  party: ({ head: [view] }) => [move([...PARTY, PARTY[1]], view === 'side' ? 3 : 0, 0)],
  tophat: ({ head: [view] }) => [plate([[TOPHAT[0][0]]], 0, 4), plate([[TOPHAT[0][1]], TOPHAT[1]], 0, 3)].map(l => move(l, view === 'side' ? 3 : 0, 0)),
  phones: ({ head: [view], wide }) => (view === 'side'
    ? [plate([[[2, -1, 2, 4, 'Xd']]], 0, 6), ...[6, -6].map(z => plate([[[1, 2, 4, 4, 'Xc']], [[2, 3, 2, 2, 'Xl']]], z))]
    : [plate([[[-(wide >> 1), -1, wide, 1, 'Xd'], ...both([[-(wide >> 1) - 1, 0, 1, 3, 'Xd']])]], 0), ...both([[-(wide >> 1) - 2, 2, 2, 4, 'Xc']]).map(cup => plate([[cup]], 0, 3))]),
};

/** 棋子 type 戴上 id 時，3D 多出來的圖層（part：跟著哪個部位動） */
export function solidGear(pet, type, id) {
  if (id === 'none') return [];
  const spot = SOLID[type], head = HEAD_GEAR.has(id), [, x, y] = spot[head ? 'head' : 'neck'];
  const made = SOLID_GEAR[id]({ ...spot, eye: spot.eye?.[pet === 'dog' ? 1 : 0] });
  return made.map(layer => {
    const [parts, det, back, depth = {}] = move(layer, x, y);
    return [parts, det, back, { ...depth, ...(head && spot.z ? { z: (depth.z ?? 0) + spot.z } : {}), part: spot.on[head ? 0 : 1] }];
  });
}

/** 有畫的裝飾（測試用：跟 js/look.js 的 GEARS 一一對應） */
export const GEAR_IDS = ['none', ...Object.keys(FLAT_GEAR)];
