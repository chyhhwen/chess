// 自定義隊伍的設定（大廳的「自定義」卡片）：寵物、顏色，還有六種棋子各自的裝飾和招式。
// 這裡只有資料和計算（有哪些選項、檢查格式、顏色怎麼換算），不碰畫面，node --test 測得到（tests/look.test.js）；
// 照設定把棋子組起來在 team.js。
//
// 一份設定（look）：
//   { pet: 'cat' | 'dog', fur, mark, eyes: '#rrggbb'（null 是用這種寵物原本的顏色）,
//     pieces: { k: { gear: 裝飾, color: 裝飾的顏色, move: 吃子的招式 }, q: …, r: …, b: …, n: …, p: … } }
// 存在瀏覽器裡（storage.js），連線時放在 HELLO 交給對方（protocol.js）。對方送來的顏色會放進 SVG，一定要先過 cleanLook。
//
// 分得出是哪一方，比照著選的顏色重要：毛色一定調成白方亮、黑方暗（sideColors），兩個人選一樣的顏色也不會搞混；
// 國王的皇冠、皇后的蝴蝶結也不能換掉，2D 棋盤只靠這個分辨。

/** 棋子的代號（跟 chess.js 一樣），照卡片上的順序 */
export const TYPES = ['k', 'q', 'r', 'b', 'n', 'p'];

export const PETS = { cat: '貓貓', dog: '狗狗' };

/** 裝飾；hat 是戴在頭頂的，國王、皇后頭上已經有皇冠、蝴蝶結，不能選 */
export const GEARS = {
  none: { name: '不戴' },
  collar: { name: '鈴鐺項圈' },
  scarf: { name: '圍巾' },
  bowtie: { name: '領結' },
  cape: { name: '披風' },
  shades: { name: '墨鏡' },
  wings: { name: '翅膀' },
  flower: { name: '小花', hat: true },
  party: { name: '派對帽', hat: true },
  tophat: { name: '高帽', hat: true },
  phones: { name: '耳機', hat: true },
};

/** 吃子的招式（畫面在 spell3d.js、聲音在 effects.js，代號一樣） */
export const MOVES = {
  stars: '星星連發',
  fire: '火球',
  thunder: '落雷',
  quake: '地裂',
  ice: '冰凍光線',
  portal: '黃金傳送門',
  claw: '貓抓',
  bone: '丟骨頭',
  yarn: '毛線球',
  bark: '汪汪音波',
  bubble: '泡泡',
  fish: '鹹魚巴掌',
};

/** 每種棋子原本的招式 */
export const DEFAULT_MOVES = { p: 'stars', n: 'fire', b: 'thunder', r: 'quake', q: 'ice', k: 'portal' };
const DEFAULT_GEAR_COLOR = '#e05a5a';

/** 沒自定義過的樣子：原本的貓、沒有裝飾、原本的招式 */
export const DEFAULT_LOOK = {
  pet: 'cat', fur: null, mark: null, eyes: null,
  pieces: Object.fromEntries(TYPES.map(t => [t, { gear: 'none', color: DEFAULT_GEAR_COLOR, move: DEFAULT_MOVES[t] }])),
};

/** 棋子 type 可以選哪些裝飾 */
export const gearsFor = type => Object.keys(GEARS).filter(g => !GEARS[g].hat || (type !== 'k' && type !== 'q'));

const isObject = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const isColor = v => typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v);
const colorOrNull = v => v === null || isColor(v);
const isPet = v => typeof v === 'string' && Object.hasOwn(PETS, v);
const isMove = v => typeof v === 'string' && Object.hasOwn(MOVES, v);

/** 檢查設定 → 只留認得的欄位的新物件；格式不對回傳 null */
export function cleanLook(v) {
  if (!isObject(v) || !isPet(v.pet) || ![v.fur, v.mark, v.eyes].every(colorOrNull) || !isObject(v.pieces)) return null;
  const pieces = {};
  for (const type of TYPES) {
    const p = v.pieces[type];
    if (!isObject(p) || !gearsFor(type).includes(p.gear) || !isColor(p.color) || !isMove(p.move)) return null;
    pieces[type] = { gear: p.gear, color: p.color, move: p.move };
  }
  return { pet: v.pet, fur: v.fur, mark: v.mark, eyes: v.eyes, pieces };
}

/* ─── 顏色 ─── */

// 用 OKLab 算：亮度 L 跟眼睛看到的差不多，黃色和藍色調到一樣的 L 看起來才真的一樣亮
const toLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = c => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** #rrggbb → OKLab [亮度 0 到 1, a, b] */
export function hexToLab(hex) {
  const n = parseInt(hex.slice(1), 16), [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function labToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLab → #rrggbb。螢幕顯示不出來的顏色（很亮又很鮮豔）降低鮮豔度，亮度和色相不變 */
export function labToHex([L, a, b]) {
  const light = Math.min(1, Math.max(0, L)), fits = k => labToRgb([light, a * k, b * k]).every(v => v > -1e-4 && v < 1 + 1e-4);
  let k = 1;
  if (!fits(1)) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 20; i++) {
      k = (lo + hi) / 2;
      if (fits(k)) lo = k;
      else hi = k;
    }
    k = lo;
  }
  const n = labToRgb([light, a * k, b * k]).map(v => Math.round(255 * Math.min(1, Math.max(0, toSrgb(Math.max(0, v))))));
  return `#${n.map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/** 變亮（by 是負的就變暗）；keep 是留多少鮮豔度 */
export const shift = (hex, by, keep = 1) => {
  const [L, a, b] = hexToLab(hex);
  return labToHex([L + by, a * keep, b * keep]);
};

/** 毛色的亮度範圍：白方、黑方中間空一大段，才不會搞混；黑方也不能全黑，不然看不出花紋和外框 */
export const FUR_LIGHT = { w: [0.78, 1], b: [0.2, 0.42] };
/** 眼睛跟毛色的亮度至少差多少，太近就調開 */
const EYE_GAP = 0.3;

/**
 * 選的顏色 → side 那一方實際用的顏色：
 * - 毛色：白方太暗就調亮、黑方太亮就調暗（FUR_LIGHT），本來就在範圍裡的照用
 * - 花紋：跟毛色調一樣多，深色花紋配淺色毛，換到黑方還是比較深
 * - 眼睛：跟毛色太接近看不到，調開
 * 沒選的（null）照舊是 null，眼睛要有毛色才知道怎麼調：fur 是實際的毛色
 */
export function sideColors({ fur, mark, eyes }, side, defaults) {
  const [lo, hi] = FUR_LIGHT[side], L = fur ? hexToLab(fur)[0] : 0, by = fur ? Math.max(lo, Math.min(hi, L)) - L : 0;
  const real = fur && (by ? shift(fur, by) : fur), [light] = hexToLab(real ?? defaults.fur);
  const spots = mark && (by ? shift(mark, Math.max(0.12, Math.min(0.97, hexToLab(mark)[0] + by)) - hexToLab(mark)[0]) : mark);
  let look = eyes;
  if (eyes) {
    const [e] = hexToLab(eyes);
    if (Math.abs(e - light) < EYE_GAP) look = shift(eyes, (side === 'w' ? light - EYE_GAP : light + EYE_GAP) - e);
  }
  return { fur: real, mark: spots, eyes: look };
}

/**
 * 把一份設定的顏色蓋到原本的調色盤 base 上（代號見 pieces/cats.js），沒選的顏色不動。
 * 亮面、暗面、白襪、紙箱、貓跳台都從毛色算，差多少照原本的白貓、黑貓
 */
export function recolored(base, look, side) {
  const { fur, mark, eyes } = sideColors(look, side, { fur: base.F });
  const pal = { ...base };
  if (fur) {
    const white = side === 'w';
    const [H, D] = white ? [shift(fur, 0.05, 0.5), shift(fur, -0.1)] : [shift(fur, 0.13), shift(fur, -0.07)];
    const box = white ? fur : shift(fur, 0.045);
    Object.assign(pal, {
      F: fur, H, D, W: white ? shift(fur, 0.16, 0.25) : shift(fur, 0.21, 0.6),
      K: box, Kl: H, Kd: white ? D : shift(fur, -0.03), Ki: shift(fur, white ? -0.27 : -0.12),
      Tc: box, Tl: H, Td: white ? D : shift(fur, -0.03),
    });
  }
  if (mark) Object.assign(pal, { Mk: mark, Ml: shift(mark, 0.06), Md: shift(mark, -0.07) });
  if (eyes) Object.assign(pal, { G: eyes, E: side === 'w' ? base.O : shift(eyes, -0.18) });
  return pal;
}

/** 裝飾的顏色：本色、亮面、暗面 */
export const gearColors = color => ({ Xc: color, Xl: shift(color, 0.1), Xd: shift(color, -0.13) });
