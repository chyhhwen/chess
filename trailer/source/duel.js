// 一次吃子：時間表、姿勢、魔法都是遊戲自己的（js/cine3d.js、js/act3d.js、js/spell3d.js），這裡只換成預告片的畫法。
// u 是「動畫時間」（毫秒，跟 cinePlan 一樣從過場開始算），真的第幾秒對到哪裡由每一場自己決定（clock），才能對到拍子。
import { ATTACK_MS, castPose } from '../../js/act3d.js';
import { cinePlan } from '../../js/cine3d.js';
import { aimOf } from '../../js/math3d.js';
import { SPELLS, clashAt, flyMs, spellAt, victimPose } from '../../js/spell3d.js';
import { Cubes, Pet, faceTo, shatter } from './props.js';

/** 這幾招丟的是東西，不是光：要被燈照到，自己只亮一點點 */
const THINGS = new Set(['bone', 'fish', 'yarn', 'quake']);

export class Duel {
  /**
   * a 攻擊方、b 被吃的：{ team, type, at: [x, z] }。hold：對轟的僵持多撐幾毫秒。
   * cheat：像演舞台劇，兩隻都往鏡頭（+z）偏幾弧度，才看得到臉
   */
  constructor(engine, put, { a, b, move, clash = false, hold = 0, cheat = 0.5 }) {
    const { dist, d } = aimOf(a.at, b.at);
    const plan = cinePlan({ windup: ATTACK_MS[a.type], fly: flyMs(move, dist), react: SPELLS[move].react, hop: 420, clash });
    if (hold) {
      for (const k of ['push', 'impact', 'fall', 'hop', 'back', 'land', 'end', 'skip']) plan[k] += hold;
      plan.clash = [plan.clash[0], plan.push];
    }
    const open = turn => turn - Math.sign(turn) * cheat;
    Object.assign(this, { plan, move, d, dist, from: a.at, to: b.at, turnA: open(faceTo(a.at, b.at)), turnB: open(faceTo(b.at, a.at)) });
    this.a = put(new Pet(engine, a.team, a.type));
    this.b = put(new Pet(engine, b.team, b.type));
    const thing = THINGS.has(move) && !clash;
    this.magic = put(new Cubes(engine, clash ? 1300 : 700, thing ? { lit: true, self: 0.16, rough: 0.6 } : { power: 1.9 }));
    this.mist = put(new Cubes(engine, clash ? 900 : 400, { power: 0.5, clear: 0.34 }));
    this.bits = put(new Cubes(engine, 220, { lit: true, rough: 0.6 }));
    // 碎片從牠最後的樣子飛出來
    this.b.hurl(this.to, this.turnB, victimPose(move, plan, plan.fall, this.from, this.to));
    const { color, mix } = SPELLS[move].shards;
    this.shards = shatter(this.b, { tint: color, mix, power: 0.8, push: d.map(v => v * 0.5) });
  }

  set visible(on) {
    for (const o of [this.a, this.b, this.magic.mesh, this.mist.mesh, this.bits.mesh]) o.visible = on;
  }

  /** 把雙方和魔法擺成動畫時間 u 的樣子，回傳這一刻的光（給 points）。idleA、idleB：還沒開打時的小動作（limbs） */
  at(u, { limbsA, limbsB, bright = 1.7 } = {}) {
    const { a, b, plan, move, from, to } = this, spot = plan.clash ? clashAt(plan, u, from, to) : null;
    this.visible = true;
    const base = spot ? [spot.a[0], spot.a[1], spot.a[2]] : [from[0], 0, from[1]];
    a.place(base, this.turnA).pose({ ...castPose(a.type, plan, u), limbs: limbsA }).shine({ eyes: 0.4 });
    const p = victimPose(move, plan, u, from, to);
    b.hurl(to, this.turnB, p).pose({ limbs: limbsB, shut: u >= plan.impact }).shine({ emit: SPELLS[move].light, power: p.glow * 0.5, dark: p.dark, eyes: 0.4 });
    b.visible = u < plan.fall;
    const { cubes, glass, light } = spellAt(move, plan, u, from, to);
    this.magic.set(cubes);
    this.mist.set(glass);
    this.bits.set(this.shards((u - plan.fall) / 1000));
    return { at: light.at, color: light.color, power: light.power * bright, reach: 3.4 };
  }

  /** 以這兩隻為準的位置：along 從攻擊方（0）走到被吃的（1）、out 往鏡頭這邊（+z）幾格、high 多高 */
  spot(along, out, high) {
    const [dx, dz] = this.d, k = dx >= 0 ? 1 : -1;
    return [this.from[0] + dx * this.dist * along - dz * k * out, high, this.from[1] + dz * this.dist * along + dx * k * out];
  }
}
