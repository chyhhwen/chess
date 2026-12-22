// 3D 動畫共用的小函式：緩急、內插、固定的「隨機」數。不碰 three.js。

export const clamp01 = u => Math.min(1, Math.max(0, u));
/** t 在 a 到 b 之間走了多少（0 到 1，外面夾住） */
export const span = (t, a, b) => clamp01((t - a) / (b - a));
export const smooth = u => u * u * (3 - 2 * u);
/** 在 a 到 b 之間鼓起來一次：0 → 1 → 0 */
export const bump = (t, a, b) => Math.sin(Math.PI * span(t, a, b));
/** a 到 b 慢慢變 1，停住，c 到 d 慢慢變回 0 */
export const hold = (t, a, b, c, d) => smooth(span(t, a, b)) * (1 - smooth(span(t, c, d)));
export const lerp = (a, b, u) => a + (b - a) * u;
/** 兩個點（一樣長的陣列）之間 */
export const mix = (a, b, u) => a.map((v, i) => lerp(v, b[i], u));
/** 第 i 個的「隨機」數（0 到 1），每次都一樣 */
export const rnd = i => {
  const v = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};
/** 從 a 看 b（都是 [x, z]）：d 是方向（長度 1）、dist 是多遠。同一點時當作往對面看 */
export function aimOf(a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], dist = Math.hypot(dx, dz);
  return dist < 1e-6 ? { d: [0, -1], dist: 0 } : { d: [dx / dist, dz / dist], dist };
}
