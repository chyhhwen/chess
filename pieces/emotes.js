// 貓咪、狗狗的表情：聊天用的快捷表情，跟棋子同一套畫法（見 cats.js 開頭的說明）
// Required Notice: Copyright chyhhwen (https://github.com/chyhhwen)
// 授權：PolyForm Noncommercial 1.0.0（見同資料夾的 LICENSE），跟專案其他程式碼的 MIT 不同。
//
// 表情用字元圖畫，一個字元一格：'.' 是空的，其他字元是調色盤的顏色代號。
// 每個表情是幾層 [parts, det]，跟棋子一樣：parts 自動描外框、上明暗，det 直接蓋上去。
// 每個表情的臉都在同一個位置（頭的中心在 x = 0、下巴在 y = -1），切換表情時臉不會跳動；
// 表情符號（！？♥💢）放在兩耳中間的上方，全部收在 EMOTE_BOX 裡。
// 臉照風格指南 §4：開心是 ^ 形眼、腮紅在眼睛外下方、嘴 1～2 格深色。
// 白貓、黑貓只差在調色盤：誰送的表情就用誰的棋子顏色。
// 五官只畫一份（貓的），狗用同一份換上狗的頭、嘴巴和黑鼻子（dogFace）。

import { PALETTES } from './cats.js';

/** 字元圖 → 長方形 [x, y, 寬, 高, 顏色]；(x0, y0) 是左上角那格的座標，同一列相連的同色格合成一個長方形 */
function grid(rows, x0, y0) {
  const out = [];
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length;) {
      const c = row[i];
      let k = i;
      while (row[k + 1] === c) k++;
      if (c !== '.') out.push([x0 + i, y0 + j, k - i + 1, 1, c]);
      i = k + 1;
    }
  });
  return out;
}

// 頭：耳朵那一段 11 格寬、臉頰 13 格寬（x = -6～6），從耳尖 y = -12 到下巴 y = -1
const HEAD = grid([
  '.F.........F.',
  '.FF.......FF.',
  '.FFF.....FFF.',
  '.FFFFFFFFFFF.',
  'FFFFFFFFFFFFF',
  'FFFFFFFFFFFFF',
  'FFFFFFFFFFFFF',
  'FFFFFFFFFFFFF',
  'FFFFFFFFFFFFF',
  'FFFFFFFFFFFFF',
  '.FFFFFFFFFFF.',
  '..FFFFFFFFF..',
], -6, -12);

// 狗的頭：頭頂是平的，兩邊是垂耳（m），從 x = -7 到 7
const DOG_HEAD = grid([
  '...FFFFFFFFF...',
  '.mFFFFFFFFFFFm.',
  'mmFFFFFFFFFFFmm',
  'mmFFFFFFFFFFFmm',
  'mmFFFFFFFFFFFmm',
  'mmFFFFFFFFFFFmm',
  'mmFFFFFFFFFFFmm',
  '.m.FFFFFFFFF.m.',
  '....FFFFFFF....',
], -7, -9).map(([x, y, w, h, c]) => [x, y, w, h, c === 'm' ? 'Mk' : c]);

/** 一張臉：rows 是臉上的細節，跟 HEAD 對齊（13 × 12） */
const catFace = rows => [HEAD, grid(rows, -6, -12)];
/** 狗臉：拿掉耳朵裡面的粉紅色，墊上眼睛的斑點和白色的嘴巴，粉紅鼻子換成黑的；開心的時候吐舌頭 */
const dogFace = (rows, tongue) => [DOG_HEAD, [
  [1, -8, 4, 4, 'Mk'], [-2, -4, 5, 3, 'W'],
  ...grid(rows.map((row, i) => (i < 3 ? '.............' : row.replace('P', '.'))), -6, -12),
  [-1, -4, 3, 1, 'N'], ...(tongue ? [[0, -2, 1, 2, 'Tg']] : []),
]];

/** 兩耳中間上方的符號：5 × 5，左上角在 (-2, y0)；parts 會描外框，det 不會 */
const mark = (parts, det = parts.map(r => '.'.repeat(r.length)), y0 = -15) => [grid(parts, -2, y0), grid(det, -2, y0)];
const NONE = ['.....', '.....', '.....', '.....', '.....'];

const draw = face => ({
  happy: [face([                 // 開心：^ 形眼、ω 嘴
    '.............',
    '..P.......P..',
    '..P.......P..',
    '.............',
    '.............',
    '.............',
    '...L.....L...',
    '..L.L...L.L..',
    '.BB...P...BB.',
    '....M.M.M....',
    '.....M.M.....',
    '.............',
  ], true)],
  surprised: [face([             // 驚訝：圓眼睛（左上有高光）、小小的 o 形嘴、頭上驚嘆號
    '.............',
    '..P.......P..',
    '..P.......P..',
    '.............',
    '.............',
    '..wG.....wG..',
    '..GG.....GG..',
    '..EE.....EE..',
    '.B....P....B.',
    '.............',
    '......M......',
    '.............',
  ]), mark([
    '..Y..',
    '..Y..',
    '..Y..',
    '.....',
    '..Y..',
  ])],
  thinking: [face([              // 思考：眼睛往右上看、嘴歪一邊、頭上問號
    '.............',
    '..P.......P..',
    '..P.......P..',
    '.............',
    '.............',
    '....G.....G..',
    '....E.....E..',
    '.............',
    '.B....P....B.',
    '.......MM....',
    '.............',
    '.............',
  ]), mark([
    '.YYY.',
    '...Y.',
    '..YY.',
    '.....',
    '..Y..',
  ])],
  crying: [face([                // 哭哭：閉著眼睛、眼淚流下來、嘴角往下
    '.............',
    '..P.......P..',
    '..P.......P..',
    '.............',
    '.............',
    '.............',
    '..LLL...LLL..',
    '...u.....u...',
    '.B.T..P..T.B.',
    '...T.MMM.T...',
    '...TM...MT...',
    '.............',
  ])],
  angry: [face([                 // 生氣：眉頭往中間壓、嘴抿成一條線、頭上冒青筋
    '.............',
    '..P.......P..',
    '..P.......P..',
    '.............',
    '..MM.....MM..',
    '....M...M....',
    '...G.....G...',
    '...E.....E...',
    '.BB...P...BB.',
    '.............',
    '.....MMM.....',
    '.............',
  ]), mark(NONE, [             // 青筋沒有外框，往上放一格，才不會跟耳朵的外框夾出一格小洞
    '.R.R.',
    'RR.RR',
    '.....',
    'RR.RR',
    '.R.R.',
  ], -16)],
  love: [face([                  // 愛心：愛心眼、ω 嘴、頭上一顆愛心
    '.............',
    '..P.......P..',
    '..P.......P..',
    '.............',
    '.............',
    '..r.R...r.R..',
    '..RRR...RRR..',
    '...R.....R...',
    '.BB...P...BB.',
    '....M.M.M....',
    '.....M.M.....',
    '.............',
  ]), mark([                    // 愛心只有 4 列高：5 列的話外框會跟耳朵的外框夾出小洞
    '.R.R.',
    'RRRRR',
    '.RRR.',
    '..R..',
  ], [
    '.....',
    '.w...',
    '.....',
    '.....',
  ])],
});
export const EMOTES = draw(catFace);
export const DOG_EMOTES = draw(dogFace);

/** 所有表情共用的畫框 [x, y, 寬, 高]：17 × 17，頭在正中間，上面留給符號 */
export const EMOTE_BOX = [-8, -16, 17, 17];

/** 三滴血的心（名牌上的血量）。畫框 HEART_BOX 剛好包住外框 */
export const HEART = [[grid([
  '.RR.RR.',
  'RRRRRRR',
  'RRRRRRR',
  '.RRRRR.',
  '..RRR..',
  '...R...',
], -3, -6), grid(['.......', '.w.....'], -3, -6)]];
export const HEART_BOX = [-4, -7, 9, 8];

/** 表情另外用到的顏色，兩方共用 */
const EXTRA = {
  w: '#ffffff',                          // 眼睛、愛心的高光
  T: '#6ab8e6', u: '#b6e2f8',            // 眼淚（藍色系）
  R: '#e05a5a', r: '#f08a84', d: '#b03a42',   // 愛心、青筋（紅色系）
  Y: '#f6cf4e',                          // 驚嘆號、問號
};

/**
 * 調色盤：棋子的調色盤（可以是自定義過的，見 js/look.js 的 recolored）加上表情的顏色。
 * L 是閉著的眼睛、M 是嘴和眉毛：白方的毛淺，用深色；黑方的毛太深，深色看不到，
 * 眼睛改用跟睜眼時一樣的顏色，嘴和眉毛用淺灰
 */
export const emotePalette = (pal, side) => ({
  ...pal, ...EXTRA,
  L: side === 'w' ? '#262530' : pal.G, M: side === 'w' ? '#262530' : '#c4c2d6',
  shade: { ...pal.shade, R: ['r', 'd'] },
});
export const EMOTE_PALETTES = { w: emotePalette(PALETTES.w, 'w'), b: emotePalette(PALETTES.b, 'b') };
export const HEART_PALETTE = { ...EXTRA, O: '#262530', shade: { R: ['r', 'd'] } };
