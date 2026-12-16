// AI 用的盤面編碼和走法編號，跟訓練專案（chess-zero）的 Rust 一字不差：
//   盤面編碼 src/encode.rs、走法編號 src/moveindex.rs。tests/ai-encode.test.js 拿 Rust 匯出的對照表逐局面比。
// 純函式、只吃 FEN 字串，不碰畫面，主執行緒和 Web Worker 都能 import。
//
// 一律從「輪到走的那方」來看：黑方走時棋盤上下翻（格子 sq → sq ^ 56），左右不翻。
// 格子編號 a1 = 0、b1 = 1 …… h8 = 63。

export const PLANES = 20;
export const POLICY_SIZE = 73 * 64;

/**
 * 20 張 8×8 平面，攤平成 [平面][橫列][直行] 的 Float32Array(1280)，橫列 0 是輪到走那方的第一橫列。
 *
 * | 平面   | 內容 |
 * | 0..6   | 我方 國王、皇后、城堡、主教、騎士、士兵 |
 * | 6..12  | 對方，同上 |
 * | 12     | 這個局面之前出現過（含現在共 2 次以上）整張 1 |
 * | 13..17 | 我方短、長入堡，對方短、長入堡，整張 1 或 0 |
 * | 17     | 能合法吃過路兵的話，吃過去的那一格是 1 |
 * | 18     | 半回合計數 ÷ 100 |
 * | 19     | 整張 1 |
 *
 * repeats：這個局面含現在出現過幾次（Game 的 repeats）。
 * 吃過路兵直接讀 FEN：chess.js 只在真的能合法吃時才寫進 FEN，跟 Rust 的 legal_ep_square 一樣。
 */
export function encode(fen, repeats) {
  const [placement, turn, castling, ep, halfmove] = fen.split(' ');
  const out = new Float32Array(PLANES * 64);
  const fill = (plane, v) => out.fill(v, plane * 64, (plane + 1) * 64);
  const flip = turn === 'w' ? 0 : 56;

  if (repeats >= 2) fill(12, 1);
  const rights = turn === 'w' ? ['K', 'Q', 'k', 'q'] : ['k', 'q', 'K', 'Q'];
  rights.forEach((r, i) => { if (castling.includes(r)) fill(13 + i, 1); });
  fill(18, Number(halfmove) / 100);
  fill(19, 1);

  const rows = placement.split('/');   // rows[0] 是第 8 橫列
  for (let r = 0; r < 8; r++) {
    let file = 0;
    for (const ch of rows[r]) {
      if (ch >= '1' && ch <= '8') { file += Number(ch); continue; }
      const white = ch === ch.toUpperCase();
      const mine = white === (turn === 'w');
      const sq = ((7 - r) * 8 + file) ^ flip;
      out[((mine ? 0 : 6) + PIECE_ORDER.indexOf(ch.toLowerCase())) * 64 + sq] = 1;
      file++;
    }
  }
  if (ep !== '-') out[17 * 64 + (square(ep) ^ flip)] = 1;
  return out;
}

/**
 * 走法（UCI，入堡是 e1g1）→ 編號 0..4671，編號 = 平面 × 64 + 出發格（都從輪到走的那方看）。
 * - 0..56：像皇后一樣直走或斜走，方向 × 7 + (距離 − 1)，方向依序是 北、東北、東、東南、南、西南、西、西北。
 *   升皇后、入堡（國王橫走兩格）也在這裡
 * - 56..64：騎士的 8 種跳法（KNIGHT_JUMPS 的順序）
 * - 64..73：低升變，(橫移 + 1) × 3 + 棋子，橫移是 −1 左斜吃、0 直走、+1 右斜吃，棋子依序是騎士、主教、城堡
 * uci 要是這個局面的合法走法，不檢查；turn 是輪到誰（'w'／'b'）。
 */
export function moveIndex(uci, turn) {
  const flip = turn === 'w' ? 0 : 56;
  const from = square(uci.slice(0, 2)) ^ flip;
  const to = square(uci.slice(2, 4)) ^ flip;
  const df = (to % 8) - (from % 8);
  const dr = Math.floor(to / 8) - Math.floor(from / 8);
  const promo = uci[4];

  let plane;
  if (promo && promo !== 'q') {
    plane = 64 + (df + 1) * 3 + UNDER.indexOf(promo);
  } else {
    const k = KNIGHT_JUMPS.findIndex(([x, y]) => x === df && y === dr);
    if (k >= 0) {
      plane = 56 + k;
    } else {
      const dir = DIRS.findIndex(([x, y]) => x === Math.sign(df) && y === Math.sign(dr));
      plane = dir * 7 + Math.max(Math.abs(df), Math.abs(dr)) - 1;
    }
  }
  return plane * 64 + from;
}

const PIECE_ORDER = ['k', 'q', 'r', 'b', 'n', 'p'];
/** [橫移, 縱移]：北、東北、東、東南、南、西南、西、西北 */
const DIRS = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];
const KNIGHT_JUMPS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const UNDER = ['n', 'b', 'r'];

/** 'e4' → 28 */
const square = s => (s.charCodeAt(1) - 49) * 8 + (s.charCodeAt(0) - 97);
