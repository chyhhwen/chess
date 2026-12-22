// 預告片的算圖引擎（three.js + 自己的 shader）。
//
// 一格畫面畫很多次（samples），每次的時間、鏡頭、光源、倒影的平面都差一點點，全部平均起來：
// 反鋸齒、景深、動態模糊、柔和的影子、角落的陰影（天光從四面八方來）、霧面的倒影就都有了，不用另外做特效。
// 要多好的畫質只看 samples：試看 4 到 8 次，正式算 32 次。
//
// 位置的單位跟遊戲的 3D 棋盤一樣：一格是 1，y 往上。顏色在 shader 裡是線性的，寫的時候用 #rrggbb（col 換算）。
// 一場戲（scenes.js）要給 render 的東西：
//   { world: T.Scene, update(秒) → 這一刻的鏡頭和光（見 DEFAULT_SHOT）, text(g, 秒): 畫字幕（2D canvas，不一定要有） }
import * as T from '../../vendor/three.min.js';

export { T };

/** 圖層：會有影子的東西、發光或透明的東西（沒有影子）、地板（倒影裡看不到自己） */
export const SOLID = 0, LIGHTS = 1, FLOOR = 2;

/** #rrggbb（或 0xrrggbb）→ 線性的 T.Color */
export const col = c => new T.Color().set(c);
export const linear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/* ─── shader ─── */

const COMMON = /* glsl */`
precision highp float;
precision highp sampler2DShadow;
uniform vec3 uEye;
uniform vec3 uKeyPos, uKeyColor, uKeyAxis, uSkyDir, uSkyColor, uBounce, uRimDir, uRimColor;
uniform vec2 uKeyCone;
uniform mat4 uKeyMat, uSkyMat, uReflectMat;
uniform sampler2DShadow uKeyMap, uSkyMap;
uniform sampler2D uReflectMap;
uniform vec4 uPointAt[4];
uniform vec3 uPointColor[4];
uniform vec3 uBgHigh, uBgLow, uBgGlow, uBgGlowDir;
uniform float uBgGlowPow, uFog, uShadowBias, uMirror;
uniform vec3 uMid;
const float PI = 3.14159265;

vec3 background(vec3 dir) {
  vec3 c = mix(uBgLow, uBgHigh, smoothstep(-.3, .7, dir.y));
  return c + uBgGlow * pow(max(dot(dir, uBgGlowDir), 0.), uBgGlowPow);
}
float lit(sampler2DShadow map, mat4 m, vec3 p) {
  vec4 c = m * vec4(p, 1.);
  vec3 q = c.xyz / c.w * .5 + .5;
  if (c.w <= 0. || any(lessThan(q, vec3(0.))) || any(greaterThan(q, vec3(1.)))) return 1.;
  return texture(map, q);
}
float cone(vec3 toLight) { return smoothstep(uKeyCone.y, uKeyCone.x, dot(-toLight, uKeyAxis)); }
/** 一盞燈照出來的：漫射加上亮點（GGX） */
vec3 lamp(vec3 n, vec3 v, vec3 l, vec3 albedo, float rough) {
  float nl = dot(n, l);
  if (nl <= 0.) return vec3(0.);
  vec3 h = normalize(l + v);
  float nh = max(dot(n, h), 0.), nv = max(dot(n, v), 1e-3), a = rough * rough, a2 = a * a, d = nh * nh * (a2 - 1.) + 1.;
  float k = (rough + 1.) * (rough + 1.) / 8., f = .04 + .96 * pow(1. - max(dot(v, h), 0.), 5.);
  return (albedo + a2 / (d * d) * .25 / ((nv * (1. - k) + k) * (nl * (1. - k) + k)) * f) * nl;
}
/** 方塊的倒角：靠近每一格邊緣的地方法向量往外斜，縫比較暗。cell 是第幾格，n 是方塊自己的面 */
vec3 bevel(vec3 cell, vec3 n, vec3 size, float strength, out float seam) {
  vec3 f = fract(cell), d = min(f, 1. - f), w = fwidth(cell);
  vec3 e = (1. - smoothstep(vec3(0.), size, d)) * (1. - abs(n));
  float fade = 1. - smoothstep(.12, .55, max(w.x, max(w.y, w.z)) / max(size.x, max(size.y, size.z)) * .1);
  seam = max(e.x, max(e.y, e.z)) * fade;
  return normalize(n + sign(f - .5) * e * strength * fade);
}
`;

const SOLID_VERT = /* glsl */`
in vec3 cell;
#ifdef GLOW
in float glow;
#endif
out vec3 vAt, vN, vCell, vCellN, vTint;
out float vGlow;
void main() {
  mat4 m = modelMatrix;
  vTint = vec3(1.);
#ifdef USE_INSTANCING
  m = m * instanceMatrix;
#endif
#ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
#endif
#ifdef USE_COLOR
  vTint *= color;
#endif
  vGlow = 0.;
#ifdef GLOW
  vGlow = glow;
#endif
  vCell = cell;
  vCellN = normal;
  vN = transpose(inverse(mat3(m))) * normal;
  vec4 p = m * vec4(position, 1.);
  vAt = p.xyz;
  gl_Position = projectionMatrix * viewMatrix * p;
}`;

const SOLID_FRAG = /* glsl */`
in vec3 vAt, vN, vCell, vCellN, vTint;
in float vGlow;
uniform vec3 uTint, uEmit, uBevel;
uniform float uRough, uGloss, uEyes, uSelf, uBevelK, uOpacity;
#ifdef MAP
uniform sampler2D uMap;
uniform vec4 uMapRect;
#endif
layout(location = 0) out vec4 outColor;
void main() {
  if (uMirror > 0. && vAt.y < -.001) discard;   // 倒影裡，地板下面的不要
  vec3 v = normalize(uEye - vAt), flatN = normalize(vN), albedo = vTint * uTint;
  float seam;
  vec3 cn = bevel(vCell, vCellN, uBevel, uBevelK, seam);
  // 倒角在方塊自己的座標裡斜，再用平的面怎麼轉到世界的來轉
  vec3 tilt = cn - vCellN * dot(cn, vCellN);
  vec3 tx = dFdx(vAt), ty = dFdy(vAt), cx = dFdx(vCell), cy = dFdy(vCell);
  // 解出 cell 的三個方向在世界裡是哪裡：面上的兩個方向由微分得到
  float g11 = dot(cx, cx), g12 = dot(cx, cy), g22 = dot(cy, cy), det = g11 * g22 - g12 * g12;
  float a1 = dot(tilt, cx), a2 = dot(tilt, cy);
  vec3 world = det > 1e-20 ? (tx * (g22 * a1 - g12 * a2) + ty * (g11 * a2 - g12 * a1)) / det : vec3(0.);
  float len = length(world);
  vec3 n = normalize(flatN * max(dot(cn, vCellN), .2) + (len > 0. ? world / len * length(tilt) : vec3(0.)));
#ifdef MAP
  vec2 uv = uMapRect.xy + vCell.xy * uMapRect.zw;
  if (vCellN.z > .5) albedo = texture(uMap, uv).rgb;
#endif
  albedo *= 1. - .26 * seam;

  vec3 toKey = uKeyPos - vAt, l = normalize(toKey), p = vAt + flatN * uShadowBias;
  float key = cone(l) * lit(uKeyMap, uKeyMat, p), sky = lit(uSkyMap, uSkyMat, p);
  vec3 c = lamp(n, v, l, albedo, uRough) * uKeyColor * key;
  c += albedo * uSkyColor * 2. * max(dot(n, uSkyDir), 0.) * sky;
  c += albedo * uBounce * (.6 - .4 * n.y);
  c += lamp(n, v, uRimDir, albedo, uRough) * uRimColor;
  for (int i = 0; i < 4; i++) {
    if (uPointAt[i].w <= 0.) continue;
    vec3 d = uPointAt[i].xyz - vAt;
    float r = length(d) / uPointAt[i].w;
    c += lamp(n, v, normalize(d), albedo, uRough) * uPointColor[i] / (1. + 6. * r * r) * smoothstep(1.6, .4, r);
  }
  // 周圍的倒影（很淡）
  float f = pow(1. - max(dot(n, v), 0.), 5.);
  c += background(reflect(-v, n)) * (uGloss * (.06 + .7 * f)) * (.4 + .6 * sky);
#ifdef MAP
  if (vCellN.z > .5) c += albedo * uSelf;
#else
  c += albedo * uSelf;
#endif
  c += vTint * vGlow * uEyes + uEmit * (vTint * .6 + .4);
#ifdef FLOORED
  // 地板：照倒影，斜斜看過去比較清楚
  vec4 q = uReflectMat * vec4(vAt.x, 0., vAt.z, 1.);
  vec3 mirror = texture(uReflectMap, q.xy / q.w * .5 + .5).rgb;
  float fr = pow(1. - max(dot(flatN, v), 0.), 4.);
  c = mix(c, mirror, step(.5, vCellN.y) * (1. - seam) * uGloss * (.1 + .75 * fr));
#endif
  float far = length(uEye - vAt);
  c = mix(background(-v), c, exp(-uFog * far * far));
  outColor = vec4(min(c, vec3(24.)), uOpacity);
}`;

/** 攝影棚的地板：顏色跟背景一樣（看不到接縫），只留下影子和倒影 */
const STUDIO_FRAG = /* glsl */`
in vec3 vAt, vN, vCell, vCellN, vTint;
in float vGlow;
uniform float uGloss, uShade, uPool;
layout(location = 0) out vec4 outColor;
void main() {
  vec3 v = normalize(uEye - vAt), l = normalize(uKeyPos - vAt), p = vAt + vec3(0., uShadowBias, 0.);
  float key = lit(uKeyMap, uKeyMat, p), sky = uSkyDir.y / .55 * lit(uSkyMap, uSkyMat, p);
  vec2 o = vAt.xz - uMid.xz;
  vec3 c = background(-v) * mix(1., .5 * key + .5 * sky, uShade) * (1. + uPool * exp(-dot(o, o) * .12));
  for (int i = 0; i < 4; i++) {
    if (uPointAt[i].w <= 0.) continue;
    vec3 d = uPointAt[i].xyz - vAt;
    float r = length(d) / uPointAt[i].w;
    c += .5 * uPointColor[i] * max(normalize(d).y, 0.) / (1. + 6. * r * r) * smoothstep(1.6, .4, r);
  }
  vec4 q = uReflectMat * vec4(vAt.x, 0., vAt.z, 1.);
  vec3 mirror = texture(uReflectMap, q.xy / q.w * .5 + .5).rgb;
  c = mix(c, mirror, uGloss * (.25 + .6 * pow(1. - max(v.y, 0.), 4.)));
  outColor = vec4(c, 1.);
}`;

const SKY_FRAG = /* glsl */`
in vec3 vAt, vN, vCell, vCellN, vTint;
in float vGlow;
layout(location = 0) out vec4 outColor;
void main() { outColor = vec4(background(normalize(vAt - uEye)), 1.); }`;

/** 自己發光的方塊（魔法、星星、灰塵）：上面亮、旁邊暗一點，才看得出是方塊 */
const LIGHT_FRAG = /* glsl */`
in vec3 vAt, vN, vCell, vCellN, vTint;
in float vGlow;
uniform float uPower, uOpacity;
layout(location = 0) out vec4 outColor;
void main() {
  if (uMirror > 0. && vAt.y < -.001) discard;   // 倒影裡，地板下面的不要
  vec3 n = normalize(vN);
  outColor = vec4(vTint * uPower * (.78 + .22 * n.y + .1 * n.x), uOpacity);
}`;

/** 聚光燈打在空氣裡的光柱：越靠近邊緣越淡 */
const BEAM_FRAG = /* glsl */`
in vec3 vAt, vN, vCell, vCellN, vTint;
in float vGlow;
uniform vec3 uTint;
uniform float uPower;
layout(location = 0) out vec4 outColor;
void main() {
  vec3 v = normalize(uEye - vAt);
  float edge = abs(dot(normalize(vN), v));
  outColor = vec4(uTint * uPower * pow(edge, 2.5) * smoothstep(0., .35, vCell.y) * mix(1., .35, vCell.y), 1.);
}`;

const FULL_VERT = 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const COPY_FRAG = 'precision highp float; in vec2 vUv; uniform sampler2D uFrom; uniform float uGain; layout(location = 0) out vec4 outColor; void main() { outColor = vec4(texture(uFrom, vUv).rgb * uGain, 1.); }';
/** 縮小一半（13 個點，亮的小東西才不會閃）；第一次順便只留下亮的 */
const DOWN_FRAG = /* glsl */`
precision highp float; in vec2 vUv; uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uKnee; layout(location = 0) out vec4 outColor;
vec3 at(float x, float y) { return texture(uFrom, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 c = at(0., 0.) * .125 + (at(-2., -2.) + at(2., -2.) + at(-2., 2.) + at(2., 2.)) * .03125
    + (at(0., -2.) + at(-2., 0.) + at(2., 0.) + at(0., 2.)) * .0625 + (at(-1., -1.) + at(1., -1.) + at(-1., 1.) + at(1., 1.)) * .125;
  if (uKnee > 0.) { float b = max(c.r, max(c.g, c.b)); c *= smoothstep(uKnee * .7, uKnee * 1.9, b); }
  outColor = vec4(c, 1.);
}`;
const UP_FRAG = /* glsl */`
precision highp float; in vec2 vUv; uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uGain; layout(location = 0) out vec4 outColor;
vec3 at(float x, float y) { return texture(uFrom, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  outColor = vec4((at(0., 0.) * 4. + (at(-1., 0.) + at(1., 0.) + at(0., -1.) + at(0., 1.)) * 2. + at(-1., -1.) + at(1., -1.) + at(-1., 1.) + at(1., 1.)) / 16. * uGain, 1.);
}`;
/** 最後：加上光暈、曝光、壓亮部、暗角、字幕、閃光、上下黑邊 */
const FINISH_FRAG = /* glsl */`
precision highp float; in vec2 vUv;
uniform sampler2D uSum, uBloom, uText;
uniform float uExposure, uBloomK, uVignette, uFade, uBars, uTextOn, uSeed, uSaturation;
uniform vec3 uFadeColor;
uniform vec2 uSize;
layout(location = 0) out vec4 outColor;
/** 亮的地方慢慢壓下來，不會整塊變白；暗的地方幾乎不動 */
vec3 film(vec3 x) { x = max(x, 0.); return (x * (2.2 * x + .1)) / (x * (2.05 * x + .62) + .12); }
vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 c = (texture(uSum, vUv).rgb + texture(uBloom, vUv).rgb * uBloomK) * uExposure;
  vec2 o = (vUv - .5) * vec2(uSize.x / uSize.y, 1.);
  c *= 1. - uVignette * smoothstep(.35, 1.15, length(o));
  float y = dot(c, vec3(.2126, .7152, .0722));
  c = film(max(mix(vec3(y), c, uSaturation), 0.));
  c = srgb(clamp(c, 0., 1.));
  c = mix(c, uFadeColor, uFade);
  c *= step(uBars, vUv.y) * step(uBars, 1. - vUv.y);
  if (uTextOn > 0.) { vec4 t = texture(uText, vUv); c = c * (1. - t.a) + t.rgb; }
  c += (hash(gl_FragCoord.xy + uSeed) + hash(gl_FragCoord.xy + uSeed + 71.7) - 1.) * 1.1 / 255.;
  outColor = vec4(c, 1.);
}`;

/* ─── 一刻的設定 ─── */

/**
 * update 沒寫到的就用這裡的：
 * - cam：eye 鏡頭在哪、aim 看哪、fov 視角（度，上下）、roll 歪幾弧度、focus 對焦在哪一點（預設是 aim）、lens 光圈半徑（越大景深越淺）
 * - key：主要的燈。at 在哪、to 照哪、color、power、size 燈多大（越大影子越柔）、cone [全亮, 全暗] 的角度（度），0 是到處都照得到
 * - sky：天光。high、low 上面和旁邊的顏色、power；bounce 從下面反彈上來的顏色
 * - rim：從背後來的邊光（沒有影子）
 * - points：最多四盞小燈 { at, color, power, reach: 照多遠 }
 * - bg：背景 { high, low, glow, glowAt: 往哪個方向發亮, glowPow, power }
 * - region：影子要照顧到的範圍 [中心, 半徑]：越小影子越清楚
 */
export const DEFAULT_SHOT = {
  cam: { eye: [0, 2, 6], aim: [0, 0.6, 0], fov: 32, roll: 0, focus: null, lens: 0.03 },
  key: { at: [-5, 9, 6], to: [0, 0, 0], color: '#fff0da', power: 1.1, size: 0.9, cone: null },
  sky: { high: '#cfc4ff', low: '#6a58b4', power: 0.42, bounce: '#3a2f6c', bounceK: 0.1 },
  rim: { from: [3, 4, -6], color: '#a58cff', power: 0.55 },
  points: [],
  bg: { high: '#120d26', low: '#2b1f58', glow: '#000000', glowAt: [0, 0.1, -1], glowPow: 6, power: 1 },
  region: [[0, 0.5, 0], 6],
  post: { exposure: 1, bloom: 0.35, knee: 1.6, vignette: 0.4, fade: 0, fadeColor: '#000000', bars: 0, saturation: 1.06, fog: 0, haze: 0.012 },
};

const fill = (shot = {}) => Object.fromEntries(Object.entries(DEFAULT_SHOT).map(([k, v]) => [k, Array.isArray(v) ? shot[k] ?? v : { ...v, ...shot[k] }]));

/* ─── 取樣 ─── */

const radical = (i, base) => {
  let f = 1, r = 0;
  for (; i > 0; i = Math.floor(i / base)) r += (f /= base) * (i % base);
  return r;
};
/** 方形 → 圓盤，面積平均 */
const disc = (u, v) => [Math.sqrt(u) * Math.cos(2 * Math.PI * v), Math.sqrt(u) * Math.sin(2 * Math.PI * v)];
const frac = x => x - Math.floor(x);
const coprime = n => [7, 11, 13, 5, 3, 1].find(k => n % k);

/** 第 i 次（一共 n 次）的偏移：每一種各自排得很均勻、彼此不相關 */
function sampleAt(i, n) {
  const k = (i * coprime(n) + 1) % n, j = (i * 5 + 3) % n;
  // 天光的方向：上半球平均分布，最低 6 度
  const y = 0.1 + 0.9 * ((k + 0.5) / n), a = k * 2.39996323, r = Math.sqrt(1 - y * y);
  return {
    time: (i + 0.5) / n,   // 快門從這一格的時間點往後開：切鏡的那一格才不會混到前一個畫面
    pixel: [frac(0.5 + i * 0.7548776662) - 0.5, frac(0.5 + i * 0.569840291) - 0.5],
    lens: disc((j + 0.5) / n, radical(j, 2)),
    light: disc((k + 0.5) / n, radical(k + 1, 3)),
    tilt: disc(radical(i + 1, 2), radical(i + 1, 5)),
    sky: [r * Math.cos(a), y, r * Math.sin(a)],
  };
}

/* ─── 引擎 ─── */

export class Engine {
  constructor(canvas, width, height, { shadow = 2048, skyShadow = 1024 } = {}) {
    const r = new T.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    r.setPixelRatio(1);
    r.setSize(width, height, false);
    r.outputColorSpace = T.LinearSRGBColorSpace;   // 換算、壓亮部都在 FINISH_FRAG 自己做
    r.toneMapping = T.NoToneMapping;
    r.autoClear = false;
    r.info.autoReset = false;
    this.renderer = r;
    this.width = width;
    this.height = height;
    this.camera = new T.PerspectiveCamera(32, width / height, 0.05, 160);
    this.mirror = this.camera.clone();
    this.keyCamera = new T.PerspectiveCamera(30, 1, 0.5, 60);
    this.skyCamera = new T.OrthographicCamera(-6, 6, 6, -6, 0.1, 60);
    this.camera.layers.enableAll();
    this.mirror.layers.disableAll();
    this.mirror.layers.enable(SOLID);
    this.mirror.layers.enable(LIGHTS);

    const hdr = (w, h, depthBuffer = false, type = T.HalfFloatType) => new T.WebGLRenderTarget(w, h, { type, depthBuffer, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false });
    const depth = size => {
      const map = new T.DepthTexture(size, size, T.FloatType);
      map.compareFunction = T.LessEqualCompare;
      map.minFilter = map.magFilter = T.LinearFilter;
      return new T.WebGLRenderTarget(size, size, { depthTexture: map, depthBuffer: true });
    };
    const blend = r.getContext().getExtension('EXT_float_blend') && r.getContext().getExtension('EXT_color_buffer_float') && r.getContext().getExtension('OES_texture_float_linear');
    this.targets = {
      frame: hdr(width, height, true),
      sum: hdr(width, height, false, blend ? T.FloatType : T.HalfFloatType),
      mirror: hdr(width >> 1, height >> 1, true),
      key: depth(shadow),
      sky: depth(skyShadow),
      down: [1, 2, 3, 4, 5, 6].map(k => hdr(Math.max(2, width >> k), Math.max(2, height >> k))),
      up: [1, 2, 3, 4, 5].map(k => hdr(Math.max(2, width >> k), Math.max(2, height >> k))),
    };

    const v3 = () => ({ value: new T.Vector3() }), c3 = () => ({ value: new T.Color(0, 0, 0) });
    this.shared = {
      uEye: v3(), uKeyPos: v3(), uKeyColor: c3(), uKeyAxis: v3(), uKeyCone: { value: new T.Vector2(-2, -3) },
      uSkyDir: v3(), uSkyColor: c3(), uBounce: c3(), uRimDir: v3(), uRimColor: c3(),
      uKeyMat: { value: new T.Matrix4() }, uSkyMat: { value: new T.Matrix4() }, uReflectMat: { value: new T.Matrix4() },
      uKeyMap: { value: this.targets.key.depthTexture }, uSkyMap: { value: this.targets.sky.depthTexture }, uReflectMap: { value: this.targets.mirror.texture },
      uPointAt: { value: Array.from({ length: 4 }, () => new T.Vector4()) }, uPointColor: { value: Array.from({ length: 4 }, () => new T.Color(0, 0, 0)) },
      uBgHigh: c3(), uBgLow: c3(), uBgGlow: c3(), uBgGlowDir: v3(), uBgGlowPow: { value: 6 }, uFog: { value: 0 }, uShadowBias: { value: 0.012 }, uMirror: { value: 0 }, uMid: v3(),
    };
    this.depthMaterial = new T.ShaderMaterial({
      glslVersion: T.GLSL3, colorWrite: false, side: T.DoubleSide,
      vertexShader: '#ifdef USE_INSTANCING\n#define M modelMatrix * instanceMatrix\n#else\n#define M modelMatrix\n#endif\nvoid main() { gl_Position = projectionMatrix * viewMatrix * M * vec4(position, 1.); }',
      fragmentShader: 'precision highp float; layout(location = 0) out vec4 outColor; void main() { outColor = vec4(1.); }',
    });

    // 字幕：跟畫面一樣大的 2D canvas
    this.textCanvas = new OffscreenCanvas(width, height);
    this.text = this.textCanvas.getContext('2d');
    this.textMap = new T.CanvasTexture(this.textCanvas);
    Object.assign(this.textMap, { colorSpace: T.NoColorSpace, premultiplyAlpha: true, generateMipmaps: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter });

    const full = (fragmentShader, uniforms, more = {}) => new T.ShaderMaterial({ glslVersion: T.GLSL3, vertexShader: FULL_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...more });
    const u = value => ({ value });
    this.passes = {
      add: full(COPY_FRAG, { uFrom: u(this.targets.frame.texture), uGain: u(1) }, { blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendEquation: T.AddEquation, transparent: true }),
      down: full(DOWN_FRAG, { uFrom: u(null), uTexel: u(new T.Vector2()), uKnee: u(0) }),
      copy: full(COPY_FRAG, { uFrom: u(null), uGain: u(1) }),
      up: full(UP_FRAG, { uFrom: u(null), uTexel: u(new T.Vector2()), uGain: u(1) }, { blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, blendEquation: T.AddEquation, transparent: true }),
      finish: full(FINISH_FRAG, {
        uSum: u(this.targets.sum.texture), uBloom: u(this.targets.up[0].texture), uText: u(this.textMap), uExposure: u(1), uBloomK: u(0.5), uVignette: u(0.3),
        uFade: u(0), uFadeColor: u(new T.Vector3()), uBars: u(0), uTextOn: u(0), uSeed: u(0), uSaturation: u(1), uSize: u(new T.Vector2(width, height)),
      }),
    };
    this.quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.passes.copy);
    this.quad.frustumCulled = false;
    this.quadScene = new T.Scene();
    this.quadScene.add(this.quad);
    this.quadCamera = new T.Camera();
    this.black = new T.Color(0, 0, 0);
  }

  /* ─── 材質 ─── */

  #material(fragment, uniforms, defines = {}, more = {}) {
    return new T.ShaderMaterial({ glslVersion: T.GLSL3, vertexShader: SOLID_VERT, fragmentShader: COMMON + fragment, uniforms: { ...this.shared, ...uniforms }, defines, ...more });
  }

  /**
   * 一般的東西。rough 粗糙、gloss 倒影多明顯、tint 顏色、self 自己發多少光、bevel 倒角多寬（佔一格的幾成，一個數或 [x, y, z]）、
   * floor：照得出倒影的地板、colors：每個頂點自己的顏色、glow：有會發光的眼睛、map：正面貼圖 { texture, rect: [u0, v0, du, dv] }
   */
  solid({ rough = 0.55, gloss = 0.35, tint = '#ffffff', self = 0, bevel = 0.11, bevelK = 0.85, floor = false, colors = false, glow = false, map = null, opacity = 1 } = {}) {
    const m = this.#material(SOLID_FRAG, {
      uRough: { value: rough }, uGloss: { value: gloss }, uTint: { value: col(tint) }, uSelf: { value: self }, uEmit: { value: new T.Color(0, 0, 0) }, uEyes: { value: 0 },
      uBevel: { value: new T.Vector3(...(Array.isArray(bevel) ? bevel : [bevel, bevel, bevel])) }, uBevelK: { value: bevelK }, uOpacity: { value: opacity },
      ...(map ? { uMap: { value: map.texture }, uMapRect: { value: new T.Vector4(...(map.rect ?? [0, 0, 1, 1])) } } : {}),
    }, { ...(floor ? { FLOORED: 1 } : {}), ...(glow ? { GLOW: 1 } : {}), ...(map ? { MAP: 1 } : {}) }, { vertexColors: colors });
    if (opacity < 1) Object.assign(m, { transparent: true });
    return m;
  }

  /** 自己發光的方塊。clear：半透明，加上去的 */
  light({ power = 2, clear = 0 } = {}) {
    return this.#material(LIGHT_FRAG, { uPower: { value: power }, uOpacity: { value: clear || 1 } }, {}, clear ? { transparent: true, depthWrite: false, blending: T.AdditiveBlending } : {});
  }

  /** 光柱：從 top 照到地上半徑 radius 的圓錐 */
  beam({ tint = '#cdbcff', power = 0.05, height = 12, radius = 1.6, top = 0.25 } = {}) {
    const g = boxless(new T.CylinderGeometry(top, radius, height, 64, 1, true), height);
    const m = new T.Mesh(g, this.#material(BEAM_FRAG, { uTint: { value: col(tint) }, uPower: { value: power } }, {}, { transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending }));
    m.position.y = height / 2;
    m.layers.set(LIGHTS);
    return m;
  }

  /** 背景：一個跟著鏡頭的大球 */
  backdrop() {
    const g = new T.SphereGeometry(80, 48, 24);
    g.setAttribute('cell', new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
    const m = new T.Mesh(g, this.#material(SKY_FRAG, {}, {}, { side: T.BackSide, depthWrite: false }));
    m.renderOrder = -10;
    m.frustumCulled = false;
    m.layers.set(LIGHTS);
    m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false;
    m.onBeforeRender = () => m.matrixWorld.makeTranslation(...this.shared.uEye.value);
    return m;
  }

  /** 攝影棚的地板（y = 0） */
  studio({ gloss = 0.35, shade = 0.75, pool = 0.12 } = {}) {
    const g = new T.PlaneGeometry(150, 150);
    g.rotateX(-Math.PI / 2);
    g.setAttribute('cell', g.attributes.position);
    const m = new T.Mesh(g, this.#material(STUDIO_FRAG, { uGloss: { value: gloss }, uShade: { value: shade }, uPool: { value: pool } }));
    m.layers.set(FLOOR);
    return m;
  }

  /* ─── 畫 ─── */

  #pass(material, target, clear = false) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    if (clear) this.renderer.clear();
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  /** 一次取樣 */
  #sample(scene, shot, s, floor) {
    const r = this.renderer, { cam, key, sky, rim, points, bg, region: [centre, radius], post } = shot, S = this.shared;
    const eye = new T.Vector3(...cam.eye), aim = new T.Vector3(...cam.aim), forward = aim.clone().sub(eye).normalize();
    const right = new T.Vector3().crossVectors(forward, new T.Vector3(0, 1, 0)).normalize(), up = new T.Vector3().crossVectors(right, forward);
    if (cam.roll) {
      const c = Math.cos(cam.roll), z = Math.sin(cam.roll), a = right.clone();
      right.multiplyScalar(c).addScaledVector(up, z);
      up.multiplyScalar(c).addScaledVector(a, -z);
    }
    const far = Math.max(0.2, typeof cam.focus === 'number' ? cam.focus : new T.Vector3(...(cam.focus ?? cam.aim)).sub(eye).dot(forward));
    const [lx, ly] = s.lens.map(v => v * cam.lens);
    const place = (camera, from, x, y, z) => {
      camera.matrixWorld.makeBasis(x, y, z.clone().negate()).setPosition(from);
      camera.matrixAutoUpdate = camera.matrixWorldAutoUpdate = false;
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    };
    /** 鏡頭在光圈上挪 (lx, ly)，畫面跟著斜，焦點那一面不會動；再加上不到一個像素的抖動 */
    const project = (camera, sx, sy) => {
      camera.fov = cam.fov;
      camera.updateProjectionMatrix();
      const e = camera.projectionMatrix.elements;
      e[8] += -e[0] * sx / far - (2 * s.pixel[0]) / this.width;
      e[9] += -e[5] * sy / far - (2 * s.pixel[1]) / this.height;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    };
    const from = eye.clone().addScaledVector(right, lx).addScaledVector(up, ly);
    place(this.camera, from, right, up, forward);
    project(this.camera, lx, ly);

    // 主要的燈
    const to = new T.Vector3(...key.to), at = new T.Vector3(...key.at), axis = to.clone().sub(at).normalize();
    const kx = new T.Vector3().crossVectors(axis, Math.abs(axis.y) > 0.99 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize(), ky = new T.Vector3().crossVectors(kx, axis);
    at.addScaledVector(kx, s.light[0] * key.size).addScaledVector(ky, s.light[1] * key.size);
    const mid = new T.Vector3(...centre), away = Math.max(radius * 1.05, mid.distanceTo(at));
    this.keyCamera.fov = 2 * Math.asin(Math.min(0.95, radius / away)) * 180 / Math.PI;
    this.keyCamera.near = Math.max(0.1, away - radius * 1.6);
    this.keyCamera.far = away + radius * 1.6;
    this.keyCamera.updateProjectionMatrix();
    this.keyCamera.position.copy(at);
    this.keyCamera.lookAt(mid);
    this.keyCamera.updateMatrixWorld();
    S.uKeyPos.value.copy(at);
    S.uKeyAxis.value.copy(to).sub(at).normalize();
    S.uKeyColor.value.copy(col(key.color)).multiplyScalar(key.power);
    S.uKeyCone.value.set(...(key.cone ? key.cone.map(a => Math.cos(a * Math.PI / 180)) : [-2, -3]));

    // 天光：這一次從哪個方向來
    const dir = new T.Vector3(...s.sky);
    this.skyCamera.left = this.skyCamera.bottom = -radius;
    this.skyCamera.right = this.skyCamera.top = radius;
    this.skyCamera.far = radius * 5;
    this.skyCamera.updateProjectionMatrix();
    this.skyCamera.position.copy(mid).addScaledVector(dir, radius * 2.4);
    this.skyCamera.up.set(0, Math.abs(dir.y) > 0.98 ? 0 : 1, Math.abs(dir.y) > 0.98 ? 1 : 0);
    this.skyCamera.lookAt(mid);
    this.skyCamera.updateMatrixWorld();
    S.uSkyDir.value.copy(dir);
    S.uSkyColor.value.copy(col(sky.low)).lerp(col(sky.high), dir.y).multiplyScalar(sky.power);
    S.uBounce.value.copy(col(sky.bounce)).multiplyScalar(sky.bounceK);
    S.uRimDir.value.set(...rim.from).normalize();
    S.uRimColor.value.copy(col(rim.color)).multiplyScalar(rim.power);
    S.uShadowBias.value = Math.max(0.006, radius * 0.0032);
    for (let i = 0; i < 4; i++) {
      const p = points[i];
      S.uPointAt.value[i].set(...(p?.at ?? [0, 0, 0]), p && p.power > 0 ? p.reach ?? 4 : 0);
      S.uPointColor.value[i].copy(p ? col(p.color).multiplyScalar(p.power) : this.black);
    }
    S.uBgHigh.value.copy(col(bg.high)).multiplyScalar(bg.power);
    S.uBgLow.value.copy(col(bg.low)).multiplyScalar(bg.power);
    S.uBgGlow.value.copy(col(bg.glow)).multiplyScalar(bg.power);
    S.uBgGlowDir.value.set(...bg.glowAt).normalize();
    S.uBgGlowPow.value = bg.glowPow;
    S.uFog.value = post.fog;
    S.uMid.value.copy(mid);

    scene.world.matrixWorldAutoUpdate = false;   // 只在這裡算一次，下面四次 render 不用再算
    scene.world.updateMatrixWorld();
    // 影子
    scene.world.overrideMaterial = this.depthMaterial;
    for (const [target, camera] of [[this.targets.key, this.keyCamera], [this.targets.sky, this.skyCamera]]) {
      r.setRenderTarget(target);
      r.clear();
      r.render(scene.world, camera);
    }
    scene.world.overrideMaterial = null;
    S.uKeyMat.value.multiplyMatrices(this.keyCamera.projectionMatrix, this.keyCamera.matrixWorldInverse);
    S.uSkyMat.value.multiplyMatrices(this.skyCamera.projectionMatrix, this.skyCamera.matrixWorldInverse);

    // 倒影：鏡頭翻到地板下面往上看。平面歪一點點，離地板越遠的東西越模糊
    if (floor) {
      const n = new T.Vector3(s.tilt[0] * post.haze, 1, s.tilt[1] * post.haze).normalize(), foot = new T.Vector3(aim.x, 0, aim.z);
      const flip = v => v.clone().addScaledVector(n, -2 * v.dot(n)), under = from.clone().addScaledVector(n, -2 * from.clone().sub(foot).dot(n));
      const f = flip(forward), y = flip(up).negate(), x = new T.Vector3().crossVectors(f, y);
      // 翻過去之後左右相反：x 用叉積算（不是鏡像），貼圖座標由 uReflectMat 投影，剛好對得上
      place(this.mirror, under, x, y, f);
      project(this.mirror, lx, -ly);
      S.uReflectMat.value.multiplyMatrices(this.mirror.projectionMatrix, this.mirror.matrixWorldInverse);
      S.uEye.value.copy(under);
      r.setRenderTarget(this.targets.mirror);
      r.clear();
      S.uMirror.value = 1;
      r.render(scene.world, this.mirror);
      S.uMirror.value = 0;
    }
    S.uEye.value.copy(from);
    r.setRenderTarget(this.targets.frame);
    r.clear();
    r.render(scene.world, this.camera);
  }

  /** 畫一格：scene 的第 t 秒。fps 是快門要開多久（shutter 是一格的幾成） */
  render(scene, t, { samples = 8, shutter = 0.6, fps = 60 } = {}) {
    const r = this.renderer, P = this.passes, G = this.targets;
    scene.at?.(t);   // 一場裡有好幾個世界的（角色卡）：先換好
    r.setClearColor(0x000000, 1);
    r.setRenderTarget(G.sum);
    r.clear();
    P.add.uniforms.uGain.value = 1 / samples;
    let floor = false;
    scene.world.traverse(o => { floor ||= o.visible && o.layers.isEnabled(FLOOR); });
    let post = null;
    for (let i = 0; i < samples; i++) {
      const s = sampleAt(i, samples), shot = fill(scene.update(t + s.time * shutter / fps));
      this.#sample(scene, shot, s, floor);
      this.#pass(P.add, G.sum);
      if (i === samples >> 1) post = shot.post;
    }

    // 光暈：一路縮小，再一路放大加回來
    let from = G.sum;
    G.down.forEach((target, i) => {
      P.down.uniforms.uFrom.value = from.texture;
      P.down.uniforms.uTexel.value.set(1 / from.width, 1 / from.height);
      P.down.uniforms.uKnee.value = i ? 0 : post.knee;
      this.#pass(P.down, target, true);
      from = target;
    });
    for (let i = G.up.length - 1; i >= 0; i--) {
      P.copy.uniforms.uFrom.value = G.down[i].texture;
      P.copy.uniforms.uGain.value = 0.7;
      this.#pass(P.copy, G.up[i], true);
      const wide = i === G.up.length - 1 ? G.down[i + 1] : G.up[i + 1];
      P.up.uniforms.uFrom.value = wide.texture;
      P.up.uniforms.uTexel.value.set(1 / wide.width, 1 / wide.height);
      P.up.uniforms.uGain.value = 0.85;
      this.#pass(P.up, G.up[i]);
    }

    const F = P.finish.uniforms;
    this.text.clearRect(0, 0, this.width, this.height);
    F.uTextOn.value = scene.text?.(this.text, t) === false || !scene.text ? 0 : 1;
    if (F.uTextOn.value) this.textMap.needsUpdate = true;
    F.uExposure.value = post.exposure;
    F.uBloomK.value = post.bloom;
    F.uVignette.value = post.vignette;
    F.uSaturation.value = post.saturation;
    F.uFade.value = post.fade;
    F.uFadeColor.value.set(...[1, 3, 5].map(i => parseInt(post.fadeColor.slice(i, i + 2), 16) / 255));
    F.uBars.value = post.bars;
    F.uSeed.value = (t * 977.13) % 64;
    this.#pass(P.finish, null);
    r.info.reset();
  }
}

/** 不是方塊的幾何也要有 cell：y 是由下到上 0 到 1 */
function boxless(g, height) {
  const p = g.attributes.position, cell = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) cell[i * 3 + 1] = p.getY(i) / height + 0.5;
  g.setAttribute('cell', new T.BufferAttribute(cell, 3));
  return g;
}
