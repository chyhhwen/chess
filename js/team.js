// 一隊：照自定義的設定（look.js）把造型、調色盤、裝飾、招式組好，2D、3D、聊天的表情都跟這裡拿。
// 不碰畫面，node --test 測得到（tests/team.test.js）。
import { PIECES, PIECES_3D, PALETTES } from '../pieces/cats.js';
import { DOG_PIECES, DOG_PIECES_3D, DOG_PALETTES } from '../pieces/dogs.js';
import { EMOTES, DOG_EMOTES, EMOTE_BOX, emotePalette } from '../pieces/emotes.js';
import { flatGear, solidGear } from '../pieces/gear.js';
import { ACT_PARTS, partLayers } from './act3d.js';
import { DEFAULT_LOOK, TYPES, gearColors, recolored } from './look.js';
import { pixelBounds, rasterize, sheet, symbol } from './sprite.js';

export const ART = {
  cat: { flat: PIECES, solid: PIECES_3D, palettes: PALETTES, emotes: EMOTES },
  dog: { flat: DOG_PIECES, solid: DOG_PIECES_3D, palettes: DOG_PALETTES, emotes: DOG_EMOTES },
};

/** 2D 棋子的畫框 [x, y, 寬, 高]：腳底在 y = 0，每種棋子、每一隊都一樣大，換造型的時候比例不會變 */
export const PIECE_BOX = [-20, -37, 40, 40];

/**
 * look 這份設定在 side（'w' 白方、'b' 黑方）的樣子。pieces 是每種棋子：
 * - flat：2D 的圖層；dx、dy：要挪幾格才會置中、腳底在 0。照沒有裝飾的時候算，戴了東西也不會偏
 * - solid：3D 的圖層；parts：每個部位是第幾層；centre：3D 要挪幾格才會置中
 * - palette：這種棋子的調色盤（裝飾的顏色每種棋子不一樣）；move：吃子的招式
 */
export function makeTeam(look, side) {
  const art = ART[look.pet], base = recolored(art.palettes[side], look, side);
  const pieces = Object.fromEntries(TYPES.map(type => {
    const { gear, color, move } = look.pieces[type], palette = { ...base, ...gearColors(color) };
    const body = art.flat[type], { under, over } = flatGear(look.pet, type, gear);
    const behind = type === 'r' ? 1 : 0;   // 城堡的披風在箱子後壁的前面、頭的後面
    const box = pixelBounds(rasterize(body, palette)), xs = art.solid[type].flatMap(([parts]) => parts.flatMap(([x, , w]) => [x, x + w]));
    const solid = [...art.solid[type], ...solidGear(look.pet, type, gear)];
    return [type, {
      flat: [...body.slice(0, behind), ...under, ...body.slice(behind), ...over],
      dx: -Math.round((box.minX + box.maxX) / 2), dy: -box.maxY,
      solid,
      parts: Object.fromEntries(Object.keys(ACT_PARTS[type]).map(name => [name, partLayers(type, name, solid)])),
      centre: -Math.round((Math.min(...xs) + Math.max(...xs)) / 2),
      palette, move,
    }];
  }));
  return { look, side, pieces, emotes: art.emotes, emotePalette: emotePalette(base, side) };
}

/** 兩隊都是原本的樣子 */
export const defaultTeams = () => ({ w: makeTeam(DEFAULT_LOOK, 'w'), b: makeTeam(DEFAULT_LOOK, 'b') });

const pieceSymbol = (id, { flat, dx, dy, palette }) => symbol(id, PIECE_BOX, flat, palette, dx, dy);

/** 一隊的 2D 圖庫：棋子是 #cat-wk 這樣（狗狗也是），表情是 #emote-whappy */
export const teamSheet = team => sheet([
  ...TYPES.map(type => pieceSymbol(`cat-${team.side}${type}`, team.pieces[type])),
  ...Object.entries(team.emotes).map(([k, layers]) => symbol(`emote-${team.side}${k}`, EMOTE_BOX, layers, team.emotePalette)),
].join(''));
/** 只有棋子的圖庫，id 是 `${prefix}-wk` 這樣（大廳的預覽、tools/pieces.html 用） */
export const pieceSheet = (team, prefix) => sheet(TYPES.map(type => pieceSymbol(`${prefix}-${team.side}${type}`, team.pieces[type])).join(''));
