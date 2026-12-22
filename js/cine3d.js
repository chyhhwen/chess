// 3D 棋盤的吃子過場（像《哈利波特》的巫師棋）：
// 鏡頭飛下來，從攻擊方的背後（偏一點，像越過肩膀）看著被吃的貓；
// 攻擊方留在原地施法（姿勢是 act3d.js 的 attackPose，魔法是 spell3d.js），鏡頭跟著咒語往前推；
// 打中的那一下放慢、鏡頭震一下，被吃的貓照咒語做反應、最後消失，攻擊方才跳過去，鏡頭同時滑回玩家原本的視角。
// 過場時畫面上下有黑邊。
//
// 這裡只算「第幾毫秒的時候該怎樣」，不碰 three.js，node --test 測得到（tests/cine3d.test.js）；畫由 board3d.js 做。
// 時間都是「動畫時間」：慢動作的時候動畫時間走得比真的時間慢（rateAt），跳、碎片、施法都照動畫時間跑，一起變慢。
// 位置的單位是格子（一格是 1，棋盤中心是 0），[x, y, z]，y 往上。

/** 鏡頭飛下來、飛回去要多久（毫秒）；被吃的貓消失後停多久 */
export const CINE_IN = 500;
export const CINE_OUT = 650;
export const CINE_HOLD = 150;
/** 施法的動作做到第幾 % 時咒語飛出去 */
export const CAST_AT = 0.6;
/** 打中前、後多久之內是慢動作，慢成幾倍 */
export const SLOW_BEFORE = 60;
export const SLOW_AFTER = 170;
export const SLOW_RATE = 0.3;
/** 鏡頭震多大（格）、多快停 */
export const SHAKE = 0.06;
export const SHAKE_MS = 140;
/** 過場時的視角（度）：比平常（32）寬，近的時候才看得到兩隻和頭上的魔法 */
export const CINE_FOV = 48;

const smooth = u => u * u * (3 - 2 * u);
const clamp01 = u => Math.min(1, Math.max(0, u));
const lerp = (a, b, u) => a + (b - a) * u;

/**
 * 一次過場的時間表（都從過場開始算，動畫時間的毫秒）：
 * windup 開始施法、cast 咒語飛出去、impact 打中、slow 慢動作的範圍、fall 被吃的貓消失（攻擊方這時跳過去）、
 * land 攻擊方落地、back 鏡頭開始飛回去、end 結束。
 * 傳進來的是每一段多久：windup 施法的動作、fly 咒語飛多久、react 中招後的反應、hop 跳過去
 */
export function cinePlan({ windup: windupMs, fly, react, hop }) {
  const windup = CINE_IN, cast = windup + windupMs * CAST_AT, impact = cast + fly, fall = impact + react;
  const land = fall + CINE_HOLD + hop, back = fall + CINE_HOLD;
  return { windup, cast, impact, slow: [impact - SLOW_BEFORE, impact + SLOW_AFTER], fall, hop: back, land, back, end: Math.max(back + CINE_OUT, land) };
}

/** 過場到 u 毫秒時，動畫時間要走多快（1 是正常） */
export function rateAt(plan, u) {
  return u >= plan.slow[0] && u < plan.slow[1] ? SLOW_RATE : 1;
}

/**
 * 過場到 u 毫秒時：blend 鏡頭有多少是過場的（0 是玩家原本的視角）、bars 黑邊多寬（0 到 1）、
 * push 鏡頭跟著咒語往前推到哪（0 在攻擊方背後，1 在被吃的貓前面）、shake 現在震多大（格；打中、碎掉各震一次）
 */
export function cineAt(plan, u) {
  const blend = u < plan.windup ? smooth(clamp01(u / CINE_IN)) : u < plan.back ? 1 : 1 - smooth(clamp01((u - plan.back) / CINE_OUT));
  const push = smooth(clamp01((u - plan.cast) / (plan.impact - plan.cast || 1)));
  const jolt = (at, size) => (u >= at && u < plan.end ? size * Math.exp(-(u - at) / SHAKE_MS) : 0);
  return { blend, bars: blend, push, shake: jolt(plan.impact, SHAKE) + jolt(plan.fall, SHAKE * 0.6) };
}

/**
 * 過場的鏡頭擺哪、看哪：from 攻擊方在哪、victim 被吃的貓在哪，都是 [x, z]。
 * 從攻擊方背後、往 side 那一側偏一點看過去；攻擊方不動，push 越大鏡頭越往前。lift 是再抬高幾格。
 * 回傳 { eye: [x, y, z], aim: [x, y, z] }
 */
export function cineShot(from, victim, push, { side = 1, lift = 0 } = {}) {
  let dx = victim[0] - from[0], dz = victim[1] - from[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) [dx, dz] = [0, -1];
  else [dx, dz] = [dx / len, dz / len];
  const px = -dz * side, pz = dx * side;
  const eye = (at, behind, out, y) => [at[0] - dx * behind + px * out, y, at[1] - dz * behind + pz * out];
  const start = { eye: eye(from, 2.6, 1, 2.2 + lift), aim: [lerp(from[0], victim[0], 0.4), 0.8, lerp(from[1], victim[1], 0.4)] };
  const end = { eye: eye(victim, 3.1, 1.7, 1.9 + lift), aim: [victim[0], 1.1, victim[1]] };
  const mix = (a, b) => a.map((v, i) => lerp(v, b[i], push));
  return { eye: mix(start.eye, end.eye), aim: mix(start.aim, end.aim) };
}

/** 棋子的臉在 rotation.y = 0 時朝哪（從 +z 往 +x 轉幾弧度）：主教是側身，臉朝 +x，其他都朝 +z */
const FRONT = { b: Math.PI / 2 };

/** 站在 from、本來轉 home 弧度的 type 要再轉多少，臉才會朝著 to（從比較近的那一邊轉，-π 到 π） */
export function turnTo(type, home, from, to) {
  const a = Math.atan2(to[0] - from[0], to[1] - from[1]) - (FRONT[type] ?? 0) - home;
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** 一隻貓多寬（半徑）、多高（格）：算有沒有擋到鏡頭用 */
const BODY = 0.5;
const TALL = 1.2;

/** 站在 at（[x, z]）的貓有沒有擋在 eye 到 target 中間（或鏡頭就在牠身上） */
export function blocks(at, eye, target) {
  const dx = target[0] - eye[0], dz = target[2] - eye[2];
  const len2 = dx * dx + dz * dz || 1;
  const u = clamp01(((at[0] - eye[0]) * dx + (at[1] - eye[2]) * dz) / len2);   // 視線離牠最近的地方
  if (Math.hypot(eye[0] + dx * u - at[0], eye[2] + dz * u - at[1]) > BODY) return false;
  // 視線往下看：在牠身體範圍裡最低到哪
  const reach = Math.min(1, u + BODY / Math.sqrt(len2));
  return Math.min(lerp(eye[1], target[1], u), lerp(eye[1], target[1], reach)) < TALL;
}

/**
 * 挑不會被別的棋子擋到的鏡頭：左右兩側、幾種高度都試，選擋到最少的（一樣多就選低的、靠棋盤中間的）。
 * others 是其他棋子 [{ sq, at: [x, z] }]。
 * 回傳 { view: 給 cineShot 的 { side, lift }, hide: 還是會擋到的棋子在哪幾格（過場時變透明） }
 */
export function pickView(from, victim, others) {
  // 靠棋盤中間的那一側：鏡頭比較不會跑到棋盤外面看出去
  const inner = (victim[1] - from[1]) * from[0] - (victim[0] - from[0]) * from[1] < 0 ? -1 : 1;
  let best = null;
  for (const lift of [0, 0.5, 1]) {
    for (const side of [inner, -inner]) {
      const hide = new Set();
      let own = 0;   // 攻擊方自己擋到被吃的貓：不能變透明，要避開
      for (let push = 0; push <= 1; push += 0.125) {
        const { eye } = cineShot(from, victim, push, { side, lift });
        const seen = [[victim[0], 0.3, victim[1]], [victim[0], 1, victim[1]]];
        if (blocks(from, eye, seen[1])) own++;
        if (push < 0.5) seen.push([from[0], 0.4, from[1]]);   // 前半段也要看得到攻擊方施法
        for (const { sq, at } of others) if (seen.some(p => blocks(at, eye, p))) hide.add(sq);
      }
      const score = hide.size + own + lift * 1.5 + (side === inner ? 0 : 0.25);
      if (!best || score < best.score) best = { score, view: { side, lift }, hide: [...hide] };
    }
  }
  return { view: best.view, hide: best.hide };
}
