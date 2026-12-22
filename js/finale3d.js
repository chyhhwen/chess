// 3D 結局：一盤棋下完時播一段，鏡頭飛到國王身邊，演完回到玩家的視角。演完的樣子（倒下的國王、地上的皇冠）留在棋盤上。
//
// - 將死、三滴血扣完（mate）：國王的皇冠彈飛，掉到地上彈兩下、滾出去、轉幾圈才停，國王往旁邊倒下；
//   鏡頭拉遠繞場，贏的那方的貓全部跳起來慶祝，放煙火（有貓臉、愛心、貓掌的形狀）
// - 投降（resign）：國王自己把皇冠放在地上，舉起白旗，低頭鞠躬
// - 時間到、斷線太久（sleep）：輸的那方全部睡著，頭上冒 Zzz
// - 和棋（draw）：兩隻國王跳到棋盤中間，碰碰鼻子，冒愛心，再跳回去
//
// 這裡只算「第幾毫秒的時候，誰在哪、什麼姿勢、有什麼方塊、鏡頭在哪」，不碰 three.js，node --test 測得到（tests/finale3d.test.js）；
// 畫由 board3d.js 做。先用 stageFinale 排好戲（鏡頭從哪看、皇冠往哪滾、國王往哪倒），之後每一格都照它算。
// 時間、位置的單位跟 cine3d.js 一樣；方位是從 +z 往 +x 轉幾弧度。
import { aimOf, bump, hold, lerp, mix, rnd, smooth, span } from './math3d.js';
import { bag, dots, floating, glyph, sparks } from './cubes3d.js';
import { CINE_IN, CINE_OUT, SHAKE_MS, angleGap, orbit, pickOrbit, turnTo } from './cine3d.js';
import { fullPose } from './act3d.js';

const { sin, cos, PI, abs, max, min, floor, hypot } = Math;

const KINDS = { checkmate: 'mate', hearts: 'mate', resign: 'resign', timeout: 'sleep', abandon: 'sleep' };
/** 棋局的結果（Game.result）演哪一種結局 */
export const finaleKind = ({ winner, reason }) => (winner ? KINDS[reason] ?? 'mate' : 'draw');

/** 煙火：每隔多久一發、往上竄多久、炸開之後多久 */
const FIRE_EVERY = 330, FIRE_RISE = 420, FIRE_MS = 1050;
/** 皇冠落地彈起來的時間（從飛出去開始算） */
const BOUNCES = [760, 1060, 1270];

/**
 * 每種結局的時間表（從開始算的毫秒）。共同的：back 鏡頭開始飛回去、end 結束、skip 跳過時直接到哪裡（結束的樣子）、slow 慢動作的範圍。
 * mate：pop 皇冠彈飛、topple 開始倒、thud 倒在地上、wide 鏡頭開始拉遠繞場
 * resign：pop 拿下皇冠、put 放在地上、flag 舉白旗、bow 鞠躬、cheer 贏的那方慶祝
 * sleep：doze 開始睡著、cheer 贏的那方慶祝
 * draw：go 跳過去、meet 落地、touch 碰鼻子、part 分開、home 跳回去
 */
const timed = (plan, back) => ({ ...plan, slow: plan.slow ?? null, back, end: back + CINE_OUT, skip: back + CINE_OUT });
export const FINALES = {
  mate: timed({ pop: 700, slow: [920, 1110], topple: 1560, thud: 2080, wide: 2800 }, 7300),
  resign: timed({ pop: 650, put: 1450, flag: 1000, bow: 1700, cheer: 2100 }, 3500),
  sleep: timed({ doze: 650, cheer: 2700 }, 3900),
  draw: timed({ go: 200, meet: 950, touch: 1500, part: 3000, home: 3200 }, 3300),
};

/** 什麼時候播什麼音效（effects.js 的 STAGE） */
export function finaleCues(kind) {
  const p = FINALES[kind];
  const cues = {
    mate: [
      { at: p.pop, cue: 'pop' }, ...BOUNCES.map(t => ({ at: p.pop + t, cue: 'clink' })), { at: p.pop + BOUNCES[2], cue: 'roll' },
      { at: p.thud, cue: 'thud' }, { at: p.wide, cue: 'party' }, ...rockets(p).map((r, i) => ({ at: r.t0 + FIRE_RISE, cue: `boom${(i % 3) + 1}` })),
    ],
    resign: [{ at: p.pop, cue: 'sigh' }, { at: p.put, cue: 'clink' }, { at: p.flag, cue: 'flag' }, { at: p.cheer, cue: 'cheer' }],
    sleep: [{ at: p.doze, cue: 'lullaby' }, { at: p.doze + 1000, cue: 'snore' }, { at: p.doze + 2100, cue: 'snore' }],
    draw: [{ at: p.go, cue: 'hop' }, { at: p.touch, cue: 'kiss' }, { at: p.home, cue: 'hop' }],
  }[kind];
  return cues.sort((a, b) => a.at - b.at);
}

/* ─── 排戲 ─── */

const EDGE = 3.85;
/** 地上 dist 格外的地方，從 at 往哪個方位最空（離別的貓最遠、不出棋盤），一樣空就選離 prefer 最近的。回傳 { angle, room: 離最近的貓多遠 } */
function pickGround(at, others, dist, prefer, avoid = null) {
  let best = null;
  for (let k = 0; k < 24; k++) {
    const angle = (k / 24) * 2 * PI, d = [sin(angle), cos(angle)], spot = [at[0] + d[0] * dist, at[1] + d[1] * dist];
    // 路上也不能撞到：從離開自己的格子開始看
    const room = min(...[1, 0.8].flatMap(f => others.map(o => hypot(at[0] + d[0] * dist * f - o.at[0], at[1] + d[1] * dist * f - o.at[1]))), 9);
    const outside = max(0, abs(spot[0]) - EDGE, abs(spot[1]) - EDGE);
    const gap = min(...prefer.map(p => angleGap(angle, p)));
    const score = min(room, 0.62) * 10 - outside * 20 - gap * 0.6 - (avoid !== null && angleGap(angle, avoid) < 1.1 ? 3 : 0);
    if (!best || score > best.score) best = { score, angle, room };
  }
  return best;
}

/** 和棋時兩隻國王碰面的兩格（從玩家看過去一左一右）：都是空的、離兩隻國王和棋盤中間最近。找不到是 null */
function meetingSpots(kings, cats, home) {
  const flat = abs(cos(home)) >= abs(sin(home)), taken = cats.filter(c => c.id[1] !== 'k');
  const free = ([x, z]) => abs(x) < 4 && abs(z) < 4 && !taken.some(c => c.at[0] === x && c.at[1] === z);
  const middle = mix(kings[0].at, kings[1].at, 0.5);
  let best = null;
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const a = [i - 3.5, j - 3.5], b = flat ? [a[0] + 1, a[1]] : [a[0], a[1] + 1];
      if (!free(a) || !free(b)) continue;
      const m = mix(a, b, 0.5), score = hypot(m[0] - middle[0], m[1] - middle[1]) + 0.7 * hypot(...m);
      if (!best || score < best.score) best = { score, a, b };
    }
  }
  if (!best) return null;
  const axis = flat ? 0 : 1, swap = kings[0].at[axis] > kings[1].at[axis];
  return swap ? [best.b, best.a] : [best.a, best.b];
}

/**
 * 排戲。result 是 Game.result；cats 是盤面上的棋子 [{ sq, id: 'wk', at: [x, z], turn: 轉了幾弧度 }]；home 是玩家的視角在哪個方位。
 * 回傳的東西交給下面每個函式
 */
export function stageFinale(result, cats, home) {
  const kind = finaleKind(result), plan = FINALES[kind], winner = result.winner;
  const find = color => cats.find(c => c.id === `${color}k`);
  if (kind === 'draw') {
    const kings = [find('w'), find('b')], spots = meetingSpots(kings, cats, home) ?? kings.map(k => k.at);
    const middle = mix(...spots, 0.5), shot = { far: 3.7, high: 1.7, aim: 0.75 };
    // 從垂直於兩隻的方向看，才看得到鼻子碰在一起
    const { d } = aimOf(...spots), sides = [Math.atan2(d[1], -d[0]), Math.atan2(-d[1], d[0])];
    const face = angleGap(sides[0], home) < angleGap(sides[1], home) ? sides[0] : sides[1];
    const view = pickOrbit(middle, { face, home, others: cats.filter(c => c.id[1] !== 'k'), shot });
    return { kind, plan, winner, kings, spots, middle, shot, view, home, hide: view.hide };
  }
  const king = find(winner === 'w' ? 'b' : 'w'), others = cats.filter(c => c !== king);
  const shot = kind === 'sleep' ? { far: 5.2, high: 3.1, aim: 0.45 } : { far: 3.3, high: 1.5, aim: 0.75 };
  const view = pickOrbit(king.at, { face: king.turn, home, others: kind === 'sleep' ? [] : others, shot });
  const script = { kind, plan, winner, king, shot, view, home, hide: view.hide };
  if (kind === 'sleep') return script;
  // 皇冠滾到鏡頭這一邊；國王往鏡頭的左邊或右邊倒，躺著才看得清楚。旁邊都有貓的話就斜斜靠在牠身上
  const crown = pickGround(king.at, others, kind === 'mate' ? 1.3 : 0.62, [view.angle]);
  const fall = pickGround(king.at, others, 0.85, [view.angle + PI / 2, view.angle - PI / 2], crown.angle);
  return { ...script, crown: crown.angle, fall: fall.angle, flat: fall.room >= 0.55 };
}

/* ─── 皇冠 ─── */

/** 皇冠戴在頭上時的中心在多高、放在地上時的中心多高、滾的時候半徑多大（格） */
export const CROWN_ON = 25 / 24;
const CROWN_UP = 4 / 24, CROWN_SIDE = 3.4 / 24;

/**
 * 離開頭上的皇冠到 u 毫秒時在哪：{ p: 中心 [x, y, z], heading, tilt, roll }，方向是先自轉 roll、再歪 tilt、最後轉到 heading。
 * 還戴在頭上（或這種結局不會掉）是 null
 */
export function crownAt(script, u) {
  const { kind, plan, king, crown: angle } = script;
  if (angle === undefined || u < plan.pop) return null;
  const d = [sin(angle), cos(angle)], put = (out, y, side = 0) => [king.at[0] + d[0] * out + d[1] * side, y, king.at[1] + d[1] * out - d[0] * side];
  if (kind === 'resign') {                           // 自己輕輕拿下來，放在前面
    const t = smooth(span(u, plan.pop, plan.put));
    return { p: put(0.62 * t, lerp(CROWN_ON, CROWN_UP, t) + 0.42 * bump(t, 0, 1)), heading: king.turn, tilt: 0, roll: PI * t };
  }
  const t = u - plan.pop, [a, b, c] = BOUNCES, flight = span(t, 0, a);
  const roll = 12 * smooth(span(t, 0, a)) + 5 * span(t, a, c);
  if (t < a) return { p: put(0.72 * flight, lerp(CROWN_ON, CROWN_SIDE, flight) + 1.35 * 4 * flight * (1 - flight)), heading: angle, tilt: 4.5 * PI * flight, roll };
  if (t < c) {                                       // 彈兩下
    const k = t < b ? 0 : 1, s = k ? span(t, b, c) : span(t, a, b);
    return { p: put(lerp([0.72, 0.92][k], [0.92, 1.02][k], s), CROWN_SIDE + [0.3, 0.1][k] * 4 * s * (1 - s)), heading: angle, tilt: PI / 2 + (k ? 0 : 0.6 * bump(s, 0, 1)), roll };
  }
  // 用邊邊滾一小段弧線，再像硬幣一樣轉幾圈，立著停下來
  const run = 1 - (1 - span(t, c, c + 700)) ** 2, spin = span(t, c + 500, c + 1300);
  const out = lerp(1.02, 1.3, run), tilt = (PI / 2) * (1 - smooth(spin)) * (0.75 + 0.25 * cos(spin * 9 * PI));
  return { p: put(out, lerp(CROWN_UP, CROWN_SIDE, sin(tilt)), 0.16 * bump(run, 0, 1)), heading: angle + 0.9 * run + 5 * PI * smooth(spin), tilt, roll: roll + 1.9 * run };
}

/* ─── 貓 ─── */

/** 跳起來慶祝：每隻的節奏、高度都不一樣，剛好落地才停 */
function cheer(u, from, to, i) {
  const beat = 400 + rnd(i) * 150, begin = from + rnd(i + 50) * 300, n = floor((to - begin) / beat), t = (u - begin) / beat;
  if (t <= 0 || t >= n) return {};
  const k = t % 1, y = (0.24 + 0.22 * rnd(i + 90)) * 4 * k * (1 - k);
  const flat = 0.15 * (1 - min(1, y / 0.09)) * min(1, t * 5, (n - t) * 5);
  return { y, ry: 0.3 * sin(PI * t) * (i % 2 ? 1 : -1), sx: 1 + flat * 0.6, sy: 1 - flat, shut: rnd(i + 7) > 0.5 };
}

/** 往 angle 那個方位歪 a 弧度（board3d.js 的 lean：[往哪 x, 往哪 z, 幾弧度]） */
const leanTo = (angle, a) => [sin(angle), cos(angle), a];

/**
 * 到 u 毫秒時，cat（stageFinale 的 cats 之一，第 i 隻）整隻的姿勢，只寫跟平常不一樣的：
 * x、y、z 挪幾格，ry 多轉幾弧度，lean 往哪歪（[x, z, 弧度]，以腳底為中心），sx、sy 縮放，shut 有沒有閉眼
 */
export function catPose(script, u, cat, i) {
  const { kind, plan, winner, king } = script, mine = winner && cat.id[0] === winner;
  if (kind === 'draw') return drawPose(script, u, cat, i);
  if (kind === 'mate') {
    if (mine) return cheer(u, plan.wide - 250, plan.back + 200, i);
    if (cat.sq !== king.sq) {                        // 輸的那方縮起來、閉上眼睛
      const sad = smooth(span(u, plan.thud + rnd(i) * 400, plan.thud + 600 + rnd(i) * 400));
      return { sy: 1 - 0.1 * sad, sx: 1 + 0.05 * sad, shut: sad > 0.5 };
    }
    // 晃兩下，倒下去彈一下
    const t = span(u, plan.topple, plan.thud), settle = span(u, plan.thud, plan.thud + 260), most = script.flat ? 1.52 : 0.85;
    const a = most * t ** 2.4 - 0.13 * bump(settle, 0, 1) + 0.05 * sin(u / 45) * bump(u, plan.pop, plan.topple);
    return { lean: leanTo(script.fall, a), y: 0.27 * sin(a) };
  }
  if (kind === 'resign') {
    if (mine) return cheer(u, plan.cheer, plan.back + 200, i);
    if (cat.sq === king.sq) return {};
    const bow = smooth(span(u, plan.bow + rnd(i) * 300, plan.bow + 500 + rnd(i) * 300));
    return { sy: 1 - 0.09 * bow, sx: 1 + 0.04 * bow, shut: bow > 0.5 };
  }
  if (mine) return cheer(u, plan.cheer, plan.back + 200, i);
  // 一隻一隻睡著：晃一晃，趴低、歪向一邊，慢慢呼吸
  const at = plan.doze + rnd(i) * 900, nod = smooth(span(u, at, at + 550)), breath = sin(u / 330 + i) * nod * (1 - span(u, plan.back, plan.end));
  return {
    sx: 1 + 0.08 * nod - 0.012 * breath, sy: 1 - 0.17 * nod + 0.02 * breath,
    lean: leanTo(rnd(i + 30) * 2 * PI, 0.15 * nod + 0.05 * sin(u / 90) * bump(u, at - 200, at + 300)), shut: u > at + 180,
  };
}

/** 和棋：國王跳到中間、轉向對方、碰鼻子、再跳回來；其他的貓跟著搖 */
function drawPose({ plan, kings, spots, middle }, u, cat, i) {
  const k = kings.findIndex(c => c.sq === cat.sq);
  if (k < 0) {
    const on = hold(u, plan.touch, plan.touch + 300, plan.part, plan.part + 300), away = Math.atan2(middle[0] - cat.at[0], middle[1] - cat.at[1]) + PI / 2;
    return { lean: leanTo(away, 0.1 * sin(u / 170 + (i % 2) * PI) * on), y: 0.04 * abs(sin(u / 170)) * on };
  }
  const go = span(u, plan.go, plan.meet), home = span(u, plan.home, plan.home + plan.meet - plan.go), there = smooth(go) * (1 - smooth(home));
  const [x, z] = mix(cat.at, spots[k], there), other = spots[1 - k], { d, dist } = aimOf(spots[k], other);
  const near = hold(u, plan.touch - 260, plan.touch, plan.part, plan.part + 200), nuzzle = 0.03 * sin(u / 110) * near;
  const far = hypot(spots[k][0] - cat.at[0], spots[k][1] - cat.at[1]), arc = far ? 1.1 + 0.12 * far : 0;
  return {
    x: x - cat.at[0] + d[0] * 0.13 * near * min(1, dist), z: z - cat.at[1] + d[1] * 0.13 * near * min(1, dist), y: arc * (4 * go * (1 - go) + 4 * home * (1 - home)),
    ry: dist ? turnTo('k', cat.turn, spots[k], other) * there : 0, lean: [d[0], d[1], (0.2 + nuzzle) * near * min(1, dist)], shut: near > 0.7,
  };
}

/** 輸的那方的國王，頭、身體、皇冠各自的姿勢（格式跟 act3d.js 的 actPose 一樣）；和棋是 null */
export function kingPose(script, u) {
  const { kind, plan } = script;
  if (kind === 'draw') return null;
  const off = crownAt(script, u) ? { sx: 0, sy: 0 } : {};   // 皇冠離開頭上之後另外畫
  if (kind === 'mate') {
    const scared = 1 - span(u, plan.pop, plan.pop + 100), up = hold(u, plan.pop + 60, plan.pop + 220, plan.topple - 250, plan.topple);
    return fullPose('k', {
      whole: { x: 0.7 * sin(u / 15) * scared * span(u, 150, 350), y: 4 * bump(u, plan.pop, plan.pop + 220) },
      parts: { head: { rx: -0.42 * up + 0.25 * bump(u, plan.topple, plan.thud) }, crown: { y: 1.2 * abs(sin(u / 40)) * scared * span(u, 300, 600), ...off } },
      shut: u > plan.topple + 120 || (u > 420 && u < 540),
    });
  }
  if (kind === 'resign') {
    const sigh = smooth(span(u, 200, plan.pop)), bow = smooth(span(u, plan.bow, plan.bow + 500));
    return fullPose('k', { whole: { rx: 0.2 * bow, sy: 1 - 0.04 * sigh }, parts: { head: { rx: 0.2 * sigh + 0.28 * bow, y: -0.6 * bow }, crown: off }, shut: u > plan.put });
  }
  const nod = smooth(span(u, plan.doze + 200, plan.doze + 900));
  return fullPose('k', { parts: { head: { rx: 0.34 * nod, y: -0.8 * nod }, crown: { x: 1.4 * nod, rz: -0.24 * nod } }, shut: u > plan.doze + 350 });
}

/* ─── 煙火、彩帶、白旗、Zzz、愛心 ─── */

const FESTIVE = [[0xfff2a8, 0xffb52e], [0xffc2dd, 0xff5fa2], [0xc4f1ff, 0x3fb6ff], [0xd8ffc4, 0x55d94f], [0xf0d0ff, 0xb36bff], [0xffd7c2, 0xff6a3d]];
const SHAPES = ['ball', 'cat', 'ball', 'heart', 'ball', 'paw'];
const HEART = { X: 0xff6b8b, o: 0xffffff };

/** 每一發煙火：什麼時候發射、在哪裡炸開、什麼形狀 */
function rockets({ wide, back }) {
  const out = [];
  for (let i = 0; wide + i * FIRE_EVERY < back - FIRE_RISE - FIRE_MS + 300; i++) {
    out.push({ t0: wide + 100 + i * FIRE_EVERY + rnd(i) * 160, at: [(rnd(i + 3) - 0.5) * 6.6, 3 + rnd(i + 8) * 1.1, (rnd(i + 5) - 0.5) * 6.6], shape: SHAPES[i % 6], colors: FESTIVE[(i * 5) % 6], i });
  }
  return out;
}

/** 煙火；回傳最亮的那一發的光 */
function fireworks(add, plan, u, face) {
  let light = null;
  for (const { t0, at: [x, top, z], shape, colors: [hi, mid], i } of rockets(plan)) {
    const t = u - t0;
    if (t <= 0 || t >= FIRE_RISE + FIRE_MS) continue;
    if (t < FIRE_RISE) {
      const y = top * (1 - (1 - t / FIRE_RISE) ** 2);
      for (let j = 0; j < 8; j++) add(x + 0.03 * sin(j * 9 + u / 40), max(0.05, y - j * 0.12), z, 0.09 * (1 - j / 8), j < 2 ? hi : mid);
      continue;
    }
    const k = (t - FIRE_RISE) / FIRE_MS, out = 1 - (1 - k) ** 3, y = top - 0.7 * k * k, size = 0.12 * (1 - k * k);
    if (shape === 'ball') {
      for (let j = 0; j < 44; j++) {
        const h = 1 - (2 * (j + 0.5)) / 44, r = Math.sqrt(1 - h * h), a = j * 2.39996, reach = (0.95 + 0.3 * rnd(i)) * out;
        add(x + cos(a) * r * reach, y + h * reach, z + sin(a) * r * reach, size * (j % 3 ? 1 : 0.7), j % 3 ? mid : hi, { ry: a, rx: k * 5 });
      }
    } else {
      dots(add, shape, [x, y, z], (shape === 'cat' ? 0.23 : 0.27) * out, size * 1.15, face, { X: mid, o: hi });
    }
    add(x, y, z, 1.5 * bump(k, 0, 0.35), hi, { glass: true, ry: u / 300 });
    const power = 2.6 * (1 - k) ** 2;
    if (!light || power > light.power) light = { at: [x, y, z], color: mid, power };
  }
  return light;
}

function confetti(add, u, from, to, n) {
  const on = span(u, from, from + 500) * (1 - span(u, to, to + 450));
  if (on <= 0) return;
  for (let i = 0; i < n; i++) {
    const t = (u / (2600 + 900 * rnd(i)) + rnd(i + 20)) % 1;
    add((rnd(i + 40) - 0.5) * 8.6 + 0.3 * sin(t * 9 + i), 4.4 * (1 - t), (rnd(i + 60) - 0.5) * 8.6, [0.1 * on, 0.02, 0.06 * on], FESTIVE[i % 6][1], { rx: t * 12 + i, ry: i, rz: t * 9 });
  }
}

/** 白旗：旗桿從地上伸出來，旗子飄 */
function flag(add, [x, z], up, u, face) {
  const h = 1.5 * up, right = [cos(face), -sin(face)];
  add(x, h / 2, z, [0.05, h, 0.05], 0xb98a52, { ry: face });
  add(x, h + 0.03, z, 0.09 * up, 0xf6cf4e, { ry: face });
  for (let i = 0; i < 11; i++) {
    for (let j = 0; j < 7; j++) {
      const wave = 0.07 * sin(u / 130 - i * 0.75) * (i / 11), out = (0.06 + i * 0.068) * up, dip = 0.05 * sin(u / 190 - i * 0.5) * (i / 11);
      add(x + right[0] * out + sin(face) * wave, h - 0.06 - j * 0.066 * up + dip, z + right[1] * out + cos(face) * wave, 0.07 * up, (i + j) % 5 ? 0xffffff : 0xe8e4f2, { ry: face });
    }
  }
}

/** 到 u 毫秒時的方塊和光（格式跟 spellAt 一樣）。face 是鏡頭現在在哪個方位（符號要正對鏡頭） */
export function finaleAt(script, u, face) {
  const { kind, plan, king } = script, { cubes, glass, add } = bag(700);
  let light = null;
  if (kind === 'mate') {
    const crown = crownAt(script, u), gold = [0xfff1b0, 0xf6cf4e, 0xc9952c];
    sparks(add, gold, [king.at[0], CROWN_ON, king.at[1]], (u - plan.pop) / 420, 22, 0.8);
    if (crown) sparks(add, gold, [crown.p[0], 0.05, crown.p[2]], (u - plan.pop - BOUNCES[0]) / 380, 18, 0.6);
    const dizzy = hold(u, plan.thud + 80, plan.thud + 300, plan.back - 900, plan.back - 600);
    if (dizzy > 0) {                                 // 頭上轉圈圈的星星
      const lie = script.flat ? 0.72 : 0.5, at = [king.at[0] + sin(script.fall) * lie, script.flat ? 0.75 : 1.15, king.at[1] + cos(script.fall) * lie];
      for (let i = 0; i < 4; i++) {
        const a = u / 230 + (i / 4) * 2 * PI, s = 0.07 * dizzy;
        for (const r of [0, PI / 4]) add(at[0] + cos(a) * 0.32, at[1] + 0.04 * sin(u / 160 + i), at[2] + sin(a) * 0.32, s, i % 2 ? 0xfff2a8 : 0xffc93c, { ry: u / 200 + r, rz: r });
      }
    }
    confetti(add, u, plan.wide + 300, plan.back - 100, 80);
    light = fireworks(add, plan, u, face);
  } else if (kind === 'resign') {
    const up = smooth(span(u, plan.flag, plan.flag + 450)), side = script.view.angle + PI * 0.62;
    if (up > 0) flag(add, [king.at[0] + sin(side) * 0.5, king.at[1] + cos(side) * 0.5], up, min(u, plan.end), script.view.angle);
    sparks(add, [0xffffff, 0xe7e0d3], [king.at[0] + sin(script.crown) * 0.62, 0.04, king.at[1] + cos(script.crown) * 0.62], (u - plan.put) / 350, 14, 0.4);
    confetti(add, u, plan.cheer, plan.back - 200, 46);
  } else if (kind === 'sleep') {
    const on = hold(u, plan.doze + 500, plan.doze + 800, plan.back - 300, plan.back + 200);
    const { angle } = script.view, tall = [cos(angle), -sin(angle)];
    for (const [k, [x, z]] of [[0, 0], [-1.05, 0.55], [1.1, 0.35], [0.45, -0.95]].entries()) {
      for (let i = 0; i < 3 && on > 0; i++) {
        const t = ((u - plan.doze) / 1700 + i / 3 + k * 0.21) % 1;
        floating(add, 'z', [king.at[0] + tall[0] * x + sin(angle) * z + tall[0] * 0.35 * t, 0.95 + (k ? 0 : 0.25), king.at[1] + tall[1] * x + cos(angle) * z + tall[1] * 0.35 * t], t, { face, colors: { X: k ? 0xbfd0ff : 0xffffff }, px: (k ? 0.042 : 0.062) * (0.5 + t) * on, rise: 1.1, seed: k * 2 + i });
      }
    }
    if (on > 0) glyph(add, 'moon', [king.at[0] - tall[0] * 1.5 - sin(angle) * 1.6, 1.4 + 1.1 * smooth(span(u, plan.doze, plan.doze + 1200)), king.at[1] - tall[1] * 1.5 - cos(angle) * 1.6], 0.11 * on, face, { X: 0xfff0a8 });
    light = { at: [king.at[0], 2.2, king.at[1]], color: 0x8fa8ff, power: 0.9 * on };
  } else {
    const [x, z] = script.middle, on = hold(u, plan.touch, plan.touch + 200, plan.part, plan.part + 300);
    sparks(add, [0xffffff, 0xffb3c8, 0xff6b8b], [x, 0.82, z], (u - plan.touch) / 500, 26, 0.8);
    for (let i = 0; i < 9; i++) {
      const t = span(u, plan.touch + i * 130, plan.touch + i * 130 + 1100), out = (rnd(i) - 0.5) * 1.1;
      floating(add, 'heart', [x + cos(face) * out, 0.95, z - sin(face) * out], t, { face, colors: HEART, px: 0.03 + 0.022 * rnd(i + 4), rise: 1.3, seed: i });
    }
    light = { at: [x, 1, z], color: 0xff8fb0, power: 1.1 * on };
  }
  return { cubes, glass, light: light ?? { at: [0, 3, 0], color: 0xffffff, power: 0 } };
}

/* ─── 鏡頭 ─── */

/** 等速，頭尾慢慢起步、停下來 */
function glide(t) {
  const ramp = 0.15, v = 1 / (1 - ramp);
  return t < ramp ? (v * t * t) / (2 * ramp) : t > 1 - ramp ? 1 - (v * (1 - t) ** 2) / (2 * ramp) : v * (t - ramp / 2);
}

/** 到 u 毫秒時鏡頭擺哪、看哪：{ eye, aim, blend: 有多少是過場的, shake } */
export function finaleShot(script, u) {
  const { kind, plan, shot, view, home } = script, at = script.middle ?? script.king.at;
  const blend = smooth(span(u, 0, CINE_IN)) * (1 - smooth(span(u, plan.back, plan.end)));
  const near = { ...shot, high: view.high };
  if (kind !== 'mate') {                             // 慢慢往旁邊滑、推近一點
    const t = span(u, 0, plan.back), turn = 0.22 * (angleGap(view.angle + 0.1, home) < angleGap(view.angle, home) ? 1 : -1);
    return { ...orbit(at, view.angle + turn * t, { ...near, far: near.far * (1 - 0.1 * t) }), blend, shake: 0 };
  }
  // 將死：先盯著國王和皇冠，再拉遠，從長的那一邊繞場大半圈，回到玩家的方位
  const crown = crownAt(script, u), pull = smooth(span(u, plan.wide, plan.wide + 1200));
  const short = Math.atan2(sin(home - view.angle), cos(home - view.angle)), sweep = short > 0 ? short - 2 * PI : short + 2 * PI;
  const s = orbit(mix(at, [0, 0], pull), view.angle + sweep * glide(span(u, plan.wide, plan.back)), {
    far: lerp(near.far - 0.4 * smooth(span(u, 0, plan.pop)), 10, pull), high: lerp(near.high, 5.6, pull), aim: lerp(near.aim, 1.3, pull),
  });
  const look = crown ? 0.38 * hold(u, plan.pop, plan.pop + 250, plan.wide - 100, plan.wide + 300) : 0;
  return { eye: s.eye, aim: look ? mix(s.aim, crown.p, look) : s.aim, blend, shake: u >= plan.thud ? 0.05 * Math.exp(-(u - plan.thud) / SHAKE_MS) : 0 };
}
