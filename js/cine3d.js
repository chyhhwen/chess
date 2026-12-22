// 3D 棋盤的吃子過場（像《哈利波特》的巫師棋）：
// 鏡頭飛下來，從攻擊方的背後（偏一點，像越過肩膀）看著被吃的貓；
// 攻擊方留在原地施法（姿勢是 act3d.js 的 castPose，魔法是 spell3d.js），鏡頭跟著咒語往前推；
// 打中的那一下放慢、鏡頭震一下，被吃的貓照咒語做反應、最後消失，攻擊方才跳過去，鏡頭同時滑回玩家原本的視角。
// 過場時畫面上下有黑邊。
// - 魔法對轟（clash）：同一種棋子互吃時，雙方飄到空中，兩道咒語在中間撞上、推來推去，最後攻擊方推過去，把對方轟回地上
// - 短版（brief）：計時的棋用，不動鏡頭、沒有慢動作，剛好 BRIEF_MS，才不會吃掉對手的時間
// 升變（morph3d.js）、結局（finale3d.js）的鏡頭也用這裡的 orbit、pickOrbit。
//
// 這裡只算「第幾毫秒的時候該怎樣」，不碰 three.js，node --test 測得到（tests/cine3d.test.js）；畫由 board3d.js 做。
// 時間都是「動畫時間」：慢動作的時候動畫時間走得比真的時間慢（rateAt），跳、碎片、施法都照動畫時間跑，一起變慢。
// 位置的單位是格子（一格是 1，棋盤中心是 0），[x, y, z]，y 往上。
import { aimOf, clamp01, lerp, mix, smooth, span } from './math3d.js';

/** 鏡頭飛下來、飛回去要多久（毫秒）；被吃的貓消失後停多久 */
export const CINE_IN = 500;
export const CINE_OUT = 650;
export const CINE_HOLD = 150;
/** 雙方轉成面對面要多久（毫秒） */
export const CINE_TURN = 300;
/** 對轟：咒語飛到中間撞上、僵持、最後推過去各多久（毫秒） */
export const CLASH_MEET = 260;
export const CLASH_MS = 1050;
export const CLASH_PUSH = 300;
/** 對轟時雙方隔幾格、飄多高 */
export const CLASH_APART = 2.8;
export const CLASH_LIFT = 1.25;
/** 短版全長、最後跳過去那一段多久（毫秒） */
export const BRIEF_MS = 1000;
export const BRIEF_HOP = 240;
/** 施法的動作做到第幾 % 時咒語飛出去 */
export const CAST_AT = 0.6;
/** 打中前、後多久之內是慢動作，慢成幾倍 */
export const SLOW_BEFORE = 60;
export const SLOW_AFTER = 170;
export const SLOW_RATE = 0.3;
/** 鏡頭震多大（格）、多快停 */
export const SHAKE = 0.06;
export const SHAKE_MS = 140;
/** 被吃的貓消失之後，剩下的魔法多久散掉（毫秒） */
export const CINE_FADE = 320;
/** 過場時的視角（度）：比平常（32）寬，近的時候才看得到兩隻和頭上的魔法 */
export const CINE_FOV = 48;

/**
 * 一次過場的時間表（都從過場開始算，動畫時間的毫秒）：
 * turn 雙方轉成面對面（[開始, 多久]）、windup 開始施法、cast 咒語飛出去、push 開始推向對方（沒有對轟就是 cast）、
 * impact 打中、slow 慢動作的範圍、fall 被吃的貓消失、hop 攻擊方跳過去、land 攻擊方落地、back 鏡頭開始飛回去、end 結束；
 * clash 對轟僵持的範圍（沒有是 null）、act 施法的動作多久、fade 剩下的魔法多久散掉、skip 跳過時直接到哪裡。
 * 傳進來的是每一段多久：windup 施法的動作、fly 咒語飛多久、react 中招後的反應、hop 跳過去；clash：是不是對轟；brief：是不是短版
 */
export function cinePlan({ windup: act, fly, react, hop, clash = false, brief = false }) {
  if (brief) {
    // 照原本的比例壓縮，剛好在跳過去之前演完
    const fall = BRIEF_MS - BRIEF_HOP, k = fall / (act * CAST_AT + fly + react);
    const cast = act * CAST_AT * k, end = BRIEF_MS;
    return {
      turn: [0, CINE_TURN / 2], windup: 0, cast, clash: null, push: cast, impact: cast + fly * k, slow: null,
      fall, hop: fall, land: end, back: end, end, act: act * k, fade: BRIEF_HOP, skip: end,
    };
  }
  const windup = CINE_IN, cast = windup + act * CAST_AT;
  const push = clash ? cast + CLASH_MEET + CLASH_MS : cast;
  const impact = push + (clash ? CLASH_PUSH : fly), fall = impact + react, back = fall + CINE_HOLD, land = back + hop;
  return {
    turn: [windup - CINE_TURN, CINE_TURN], windup, cast, clash: clash ? [cast + CLASH_MEET, push] : null, push,
    impact, slow: [impact - SLOW_BEFORE, impact + SLOW_AFTER],
    fall, hop: back, land, back, end: Math.max(back + CINE_OUT, land), act, fade: CINE_FADE, skip: land,
  };
}

/** 過場到 u 毫秒時，動畫時間要走多快（1 是正常）。plan.slow 是慢動作的範圍，沒有就是 null */
export function rateAt(plan, u) {
  return plan.slow && u >= plan.slow[0] && u < plan.slow[1] ? SLOW_RATE : 1;
}

/**
 * 過場到 u 毫秒時：blend 鏡頭有多少是過場的（0 是玩家原本的視角）、bars 黑邊多寬（0 到 1）、
 * push 鏡頭跟著咒語往前推到哪（0 在攻擊方背後，1 在被吃的貓前面）、shake 現在震多大（格；打中、碎掉各震一次）
 */
export function cineAt(plan, u) {
  const blend = u < plan.windup ? smooth(clamp01(u / CINE_IN)) : u < plan.back ? 1 : 1 - smooth(clamp01((u - plan.back) / CINE_OUT));
  const push = smooth(span(u, plan.push, plan.impact));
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

/** 對轟時雙方飄到哪裡：在兩格的正中間，隔 CLASH_APART 格面對面（太近的退開、太遠的靠近） */
export function clashSpots(from, victim) {
  const { d } = aimOf(from, victim), mid = mix(from, victim, 0.5), half = CLASH_APART / 2;
  return { a: [mid[0] - d[0] * half, mid[1] - d[1] * half], b: [mid[0] + d[0] * half, mid[1] + d[1] * half] };
}

/** 對轟的鏡頭：從 side 那一側看，雙方一左一右；在空中，視線從別的棋子頭上過去，不會被擋到。u 是整段走了多少，慢慢繞過去一點 */
export function clashShot(from, victim, side, u) {
  const { d } = aimOf(from, victim), mid = mix(from, victim, 0.5);
  const a = lerp(-0.3, 0.22, u), out = 4.5 * Math.cos(a), along = 4.5 * Math.sin(a);
  return {
    eye: [mid[0] - d[1] * side * out + d[0] * along, CLASH_LIFT + 0.95, mid[1] + d[0] * side * out + d[1] * along],
    aim: [mid[0], CLASH_LIFT + 0.6, mid[1]],
  };
}

/** 過場到 u 毫秒時鏡頭擺哪、看哪。對轟時先在旁邊看，推過去的時候再飛到被吃的貓前面 */
export function duelShot(plan, u, from, victim, view) {
  if (!plan.clash) return cineShot(from, victim, cineAt(plan, u).push, view);
  const a = clashShot(from, victim, view.side, span(u, plan.windup, plan.push)), b = cineShot(from, victim, 1, view);
  const k = smooth(span(u, plan.push, plan.impact));
  return { eye: mix(a.eye, b.eye, k), aim: mix(a.aim, b.aim, k) };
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
 * others 是其他棋子 [{ sq, at: [x, z] }]；clash：對轟，只有最後打中時才在地上，前面在空中不會被擋。
 * 回傳 { view: 給 duelShot 的 { side, lift }, hide: 還是會擋到的棋子在哪幾格（過場時變透明） }
 */
export function pickView(from, victim, others, clash = false) {
  // 靠棋盤中間的那一側：鏡頭比較不會跑到棋盤外面看出去
  const inner = (victim[1] - from[1]) * from[0] - (victim[0] - from[0]) * from[1] < 0 ? -1 : 1;
  let best = null;
  for (const lift of [0, 0.5, 1]) {
    for (const side of [inner, -inner]) {
      const hide = new Set();
      let own = 0;   // 攻擊方自己擋到被吃的貓：不能變透明，要避開
      for (let push = clash ? 1 : 0; push <= 1; push += 0.125) {
        const { eye } = cineShot(from, victim, push, { side, lift });
        const seen = [[victim[0], 0.3, victim[1]], [victim[0], 1, victim[1]]];
        if (!clash && blocks(from, eye, seen[1])) own++;
        if (push < 0.5) seen.push([from[0], 0.4, from[1]]);   // 前半段也要看得到攻擊方施法
        for (const { sq, at } of others) if (seen.some(p => blocks(at, eye, p))) hide.add(sq);
      }
      const score = hide.size + own + lift * 1.5 + (side === inner ? 0 : 0.25);
      if (!best || score < best.score) best = { score, view: { side, lift }, hide: [...hide] };
    }
  }
  return { view: best.view, hide: best.hide };
}

/** 繞著 [x, z] 看：angle 從哪個方位（從 +z 往 +x 轉幾弧度）、離多遠、鏡頭多高、看多高 */
export function orbit([x, z], angle, { far, high, aim }) {
  return { eye: [x + Math.sin(angle) * far, high, z + Math.cos(angle) * far], aim: [x, aim, z] };
}

/** 兩個角度差多少（0 到 π） */
export const angleGap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** 挑方位時，最多離玩家的視角多遠：再過去鏡頭會從頭頂翻過去 */
const MAX_SWING = (115 / 180) * Math.PI;

/**
 * 看一隻貓（升變、結局的國王）要從哪個方位、多高：不要被別的棋子擋到，盡量看得到臉（face 是臉朝哪），
 * 又不能離玩家的視角 home 太遠。others 是其他棋子 [{ sq, at }]；shot 是給 orbit 的距離、高度。
 * 回傳 { angle, high, hide: 還是會擋到的棋子在哪幾格 }
 */
export function pickOrbit(at, { face, home, others, shot }) {
  let best = null;
  for (const lift of [0, 0.6, 1.2]) {
    for (let k = -6; k <= 6; k++) {
      const angle = home + (k / 6) * MAX_SWING, { eye } = orbit(at, angle, { ...shot, high: shot.high + lift });
      const hide = others.filter(o => [0.3, 1].some(y => blocks(o.at, eye, [at[0], y, at[1]]))).map(o => o.sq);
      const score = hide.length + lift * 1.2 + angleGap(angle, face) * 0.8;
      if (!best || score < best.score) best = { score, angle, high: shot.high + lift, hide };
    }
  }
  return { angle: best.angle, high: best.high, hide: best.hide };
}

/**
 * 比較前後兩個盤面（Map(格子 → 'wq' 這樣的代號)），看出走了什麼：
 * - moves：[[從, 到, 代號]]，入堡是兩顆、悔棋最多兩顆
 * - captured：[[格子, 代號]]，被吃掉的（吃過路兵也是）。悔棋（有棋子憑空出現，又不是升變）沒有
 * - promo：{ from, to, pawn, id }，升變；其他是 null
 * - jump：差太多（開新局、接回存檔），不是走一步，直接換就好
 */
export function readMove(prev, next) {
  const gone = [...prev].filter(([sq, id]) => next.get(sq) !== id);
  const moves = [], fresh = [];
  for (const [to, id] of next) {
    if (prev.get(to) === id) continue;
    const i = gone.findIndex(([, g]) => g === id);
    if (i < 0) fresh.push([to, id]);     // 升變出來的、悔棋拿回來的被吃的子
    else moves.push([gone.splice(i, 1)[0][0], to, id]);
  }
  // 升變：底線多了一顆棋子，隔壁橫列、同一直行或隔壁直行少了一顆自己的兵
  let promo = null;
  if (!moves.length && fresh.length === 1) {
    const [to, id] = fresh[0], pawn = `${id[0]}p`, row = id[0] === 'w' ? '78' : '21';
    const i = to[1] === row[1] && id !== pawn
      ? gone.findIndex(([sq, g]) => g === pawn && sq[1] === row[0] && Math.abs(sq.charCodeAt(0) - to.charCodeAt(0)) <= 1) : -1;
    if (i >= 0) promo = { from: gone.splice(i, 1)[0][0], to, pawn, id };
  }
  const mover = (promo?.id ?? moves[0]?.[2])?.[0], undo = !promo && fresh.length > 0;
  const captured = undo || !mover ? [] : gone.filter(([, id]) => id[0] !== mover);
  return { moves, captured, promo, jump: moves.length > 2 || fresh.length > 2 || gone.length > 2 };
}
