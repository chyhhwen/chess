// 3D 棋盤的吃子過場（像《哈利波特》的巫師棋）：
// 鏡頭飛下來、壓到棋盤的高度，從攻擊方的背後（偏一點，像越過肩膀）看著被吃的貓；
// 攻擊方先出招（act3d.js 的 attackPose），再衝過去，鏡頭跟著往前推；
// 撞上的那一下放慢、鏡頭震一下，碎片慢慢飛，停一下，鏡頭再滑回玩家原本的視角。過場時畫面上下有黑邊。
//
// 這裡只算「第幾毫秒的時候該怎樣」，不碰 three.js，node --test 測得到（tests/cine3d.test.js）；畫由 board3d.js 做。
// 時間都是「動畫時間」：慢動作的時候動畫時間走得比真的時間慢（rateAt），跳、碎片、出招都照動畫時間跑，一起變慢。
// 位置的單位是格子（一格是 1，棋盤中心是 0），[x, y, z]，y 往上。

/** 鏡頭飛下來、飛回去要多久（毫秒）；撞完停多久 */
export const CINE_IN = 500;
export const CINE_OUT = 650;
export const CINE_HOLD = 150;
/** 撞上前、後多久之內是慢動作，慢成幾倍 */
export const SLOW_BEFORE = 110;
export const SLOW_AFTER = 320;
export const SLOW_RATE = 0.3;
/** 鏡頭震多大（格）、多快停 */
export const SHAKE = 0.06;
export const SHAKE_MS = 140;
/** 過場時的視角（度）：比平常（32）寬一點，近的時候才看得到兩隻 */
export const CINE_FOV = 40;

const smooth = u => u * u * (3 - 2 * u);
const clamp01 = u => Math.min(1, Math.max(0, u));
const lerp = (a, b, u) => a + (b - a) * u;

/**
 * 一次過場的時間表（都從過場開始算，動畫時間的毫秒）：
 * windup 出招開始、lunge 衝出去、impact 撞上（被吃的貓碎掉）、slow 慢動作的範圍、back 開始飛回去、end 結束
 */
export function cinePlan(windupMs, lungeMs) {
  const windup = CINE_IN, lunge = windup + windupMs, impact = lunge + lungeMs;
  const back = impact + SLOW_AFTER + CINE_HOLD;
  return { windup, lunge, impact, slow: [impact - SLOW_BEFORE, impact + SLOW_AFTER], back, end: back + CINE_OUT };
}

/** 過場到 u 毫秒時，動畫時間要走多快（1 是正常） */
export function rateAt(plan, u) {
  return u >= plan.slow[0] && u < plan.slow[1] ? SLOW_RATE : 1;
}

/**
 * 過場到 u 毫秒時：blend 鏡頭有多少是過場的（0 是玩家原本的視角）、bars 黑邊多寬（0 到 1）、
 * push 鏡頭往前推到哪（0 在攻擊方背後，1 在撞擊點前面）、shake 現在震多大（格）
 */
export function cineAt(plan, u) {
  const blend = u < plan.windup ? smooth(clamp01(u / CINE_IN)) : u < plan.back ? 1 : 1 - smooth(clamp01((u - plan.back) / CINE_OUT));
  const push = smooth(clamp01((u - plan.lunge) / (plan.impact - plan.lunge || 1)));
  const shake = u >= plan.impact && u < plan.end ? SHAKE * Math.exp(-(u - plan.impact) / SHAKE_MS) : 0;
  return { blend, bars: blend, push, shake };
}

/**
 * 過場的鏡頭擺哪、看哪：from 攻擊方從哪裡出發、land 落在哪、victim 被吃的貓在哪（吃過路兵時不在落點），都是 [x, z]。
 * 從攻擊方背後、往棋盤中間那一側偏一點，低低的看過去；push 越大越往前推、越低。回傳 { eye: [x, y, z], aim: [x, y, z] }
 */
export function cineShot(from, land, victim, push) {
  let dx = land[0] - from[0], dz = land[1] - from[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) [dx, dz] = [0, -1];
  else [dx, dz] = [dx / len, dz / len];
  // 側邊：選靠棋盤中間的那一邊，鏡頭比較不會跑到棋盤外面看出去
  let px = -dz, pz = dx;
  if (px * -from[0] + pz * -from[1] < 0) [px, pz] = [-px, -pz];
  const start = { eye: [from[0] - dx * 1.7 + px * 0.55, 0.8, from[1] - dz * 1.7 + pz * 0.55], aim: [lerp(from[0], victim[0], 0.55), 0.4, lerp(from[1], victim[1], 0.55)] };
  const end = { eye: [land[0] - dx * 1.25 + px * 0.7, 0.55, land[1] - dz * 1.25 + pz * 0.7], aim: [victim[0], 0.45, victim[1]] };
  const mix = (a, b) => a.map((v, i) => lerp(v, b[i], push));
  return { eye: mix(start.eye, end.eye), aim: mix(start.aim, end.aim) };
}
