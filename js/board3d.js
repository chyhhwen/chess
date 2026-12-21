// 3D 棋盤：用 three.js 畫棋盤和方塊貓（模型由 voxel.js 從 pieces/cats.js 長出來）。
// 只負責「畫」和「點到哪一格」：選子、走子、拖曳、鍵盤、升變選單都還是 board.js 在管，
// 由 board.setView(這個物件) 掛上去，board.js 每次重畫時呼叫 draw()。
// 2D 的格子還在（透明、疊在畫布上面），滑鼠、觸控、鍵盤、報讀照舊；它說是哪一格時用 squareAt() 問這裡。
//
// 相機一開始在下方那一方的後面，跟 2D 一樣；可以轉、平移、縮放（turn、pan、zoom，resetView 歸位），怎麼拖由 board.js 判斷。
// 翻轉棋盤只是把棋子換位置，相機不動，
// 下方那一方（我方）的貓面向對手、背對玩家，上方的面向玩家（對方的主教側身抓柱子）。
// 不是一直重畫：盤面、拖曳、大小變了才畫一張（requestAnimationFrame），手機比較省電。
// 動畫（參考預告片）：走子時貓跳到新的格子（拖曳放下的從手指放開的地方落下去），落地壓扁一下再彈回來；
// 被吃掉的貓等對方落地時碎成小方塊飛散；平常每隔幾秒隨機一隻貓眨眼；
// 點到棋子時牠會做自己的動作，拖曳時會掙扎、跟著手甩來甩去（act3d.js）。
// 只有動畫在跑的時候才一格一格重畫；系統設定「減少動態效果」時都不做。
// three.js 很大（gzip 約 190 KB），切到 3D 才用 loadThree() 下載。
import { PIECES_3D, PALETTES } from '../pieces/cats.js';
import { voxelMesh, closedEyes, hideFace, voxelPoints, hexToRgb } from './voxel.js';
import { ACT_PARTS, ACT_MS, ACT_BITS, actPose, heldPose } from './act3d.js';

/** 一個像素多大（一格是 1）：最寬的主教 26 個像素，比一格寬一點點（貓尾巴、貓抓柱會伸出去一點） */
const VOXEL = 1 / 24;
/** 拖曳中的棋子抬多高、選起來的棋子抬多高 */
const LIFT = 0.35;
const PICKED = 0.08;
/** 拿起來要多久（毫秒）；像被拎著後頸：繞這個高度擺動，手每秒移動一格就歪幾弧度、最多歪多少，彈簧多硬、多快停 */
const LIFT_MS = 160;
const GRIP = 0.85;
const SWING = 0.09;
const SWING_MAX = 0.6;
const SWING_SPRING = 90;
const SWING_DAMP = 7;
/** 棋盤貼圖的大小（像素） */
const TEX = 1024;
/** 相機一開始從水平往上幾度、可以轉到幾度（不到 90：正上方時 lookAt 分不出哪邊是上） */
const ELEVATION = 42;
const ELEVATION_RANGE = [15, 89];
/** 可以縮放幾倍；平移最多離棋盤中心幾格；拖過整個棋盤的寬度轉幾度 */
const ZOOM_RANGE = [0.6, 2.5];
const PAN_MAX = 4;
const TURN_DEGREES = 180;
const FOV = 32;
const RIM = '#6f5fae';
/** 跳一格要多久（毫秒），每多一格加多少；跳多高 */
const HOP_MS = 220;
const HOP_MS_PER_SQ = 45;
const HOP_MAX_MS = 450;
const HOP_HEIGHT = 0.3;
/** 拖曳放下之後落地要多久 */
const DROP_MS = 140;
/** 眨眼：隔多久眨一次（毫秒，隨機在這之間）、閉眼多久 */
const BLINK_EVERY = [1200, 3500];
const BLINK_MS = 150;
/** 落地壓扁多久、壓多扁 */
const SQUASH_MS = 160;
const SQUASH = 0.18;
/** 碎片：幾塊、飛多久、重力 */
const SHARDS = 70;
const SHARD_MS = 1100;
const GRAVITY = 14;
/** 做動作的棋子：本尊移到這一層（相機看不到，滑鼠還點得到），畫面上換成拆開的部位 */
const HIDDEN_LAYER = 1;

const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, max) => Math.max(-max, Math.min(max, v));
const within = (v, [lo, hi]) => Math.max(lo, Math.min(hi, v));
/** 棋子轉幾度：對方的面向玩家；我方（在下方的）背對玩家。主教的造型是側身，斜斜轉過去，才看得到背也看得到貓抓柱；騎士也斜一點，往前伸的前腳才不會被身體擋住 */
const AWAY = { b: Math.PI * 0.3, n: Math.PI * 0.76 };
const facing = (id, orientation) => (id[0] !== orientation ? 0 : AWAY[id[1]] ?? Math.PI);
const ease = t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

let threeModule = null;
export function loadThree() {
  threeModule ??= import('../vendor/three.min.js');
  return threeModule;
}

/** 建立 3D 棋盤。瀏覽器不支援 WebGL 時會丟錯 */
export async function createBoard3D(wrap) {
  const THREE = await loadThree();
  return new Board3D(THREE, wrap);
}

/** sRGB → 線性（three.js 的頂點顏色要線性的） */
const linear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

class Board3D {
  #T;
  #wrap;
  #grid;
  #renderer;
  #scene;
  #camera;
  #look = { yaw: 0, pitch: ELEVATION, zoom: 1, pan: [0, 0] };   // 玩家轉的視角（度、倍、格）
  #distance = 20;         // 相機離看的點多遠
  #raycaster;
  #floor;                 // y = 0 的平面，算滑鼠指到棋盤哪裡
  #ctx;                   // 棋盤貼圖的 2D canvas
  #texture;
  #material;
  #checkMaterial;         // 被將軍的國王：整隻微微發紅（格子上的紅光常被前面的貓擋住）
  #geometries = new Map();
  #group;                 // 棋子
  #meshes = [];
  #dragMesh = null;
  #dragAt = null;         // 拖曳中的棋子在哪（x, z）
  #held = null;           // 拖曳中的棋子的動畫：{ sq, id, t0, last, at: 上一格的位置, tilt: [x, z], speed: [x, z], mesh, body, parts }
  #cells = [];
  #frame = 0;
  #prev = null;           // 上一次 draw 的盤面：{ orientation, ids: Map(格子 → 'wq' 這樣的代號) }，用來看哪顆棋子動了
  #hops = new Map();      // 跳到哪一格 → { from: [x, y, z], to: [x, z], t0, ms, height }
  #drop = null;           // 剛放開的拖曳：{ from: 格子, at: [x, z], time }
  #acts = new Map();      // 正在做動作的棋子：格子 → { id, t0, bits: 撒過幾次碎片, mesh, body, parts }
  #blinkTimer = 0;
  #effects;               // 被吃掉的貓（等對方落地）和碎片
  #bursts = [];           // { at: 何時碎、ghost: 還沒碎前的貓、shards: InstancedMesh、parts: [...] }
  #observer;
  #onFocus = () => this.#cells.length && this.#paint(this.#cells);

  constructor(T, wrap) {
    this.#T = T;
    this.#wrap = wrap;
    this.#grid = wrap.querySelector('.squares');

    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });   // 透明：夜空是 CSS 畫的（style.css 的 .board3d）
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.domElement.className = 'board3d';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    renderer.domElement.addEventListener('webglcontextrestored', () => this.#request());
    wrap.prepend(renderer.domElement);
    this.#renderer = renderer;

    const scene = new T.Scene();
    this.#scene = scene;

    this.#camera = new T.PerspectiveCamera(FOV, 1, 0.1, 100);
    this.#raycaster = new T.Raycaster();
    this.#raycaster.layers.enable(HIDDEN_LAYER);
    this.#floor = new T.Plane(new T.Vector3(0, 1, 0), 0);

    // 光源跟 2D 一樣在左上（玩家看過去的左前方上面）
    scene.add(new T.HemisphereLight(0xe9e2ff, 0x3a2f5c, 1.5));
    const sun = new T.DirectionalLight(0xfff3df, 2.4);
    sun.position.set(-5, 10, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -6.5, right: 6.5, top: 6.5, bottom: -6.5, near: 1, far: 30 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    scene.add(sun);

    // 棋盤：紫色的底座＋上面一張貼圖（格子、上一步、可以走的點、座標都畫在貼圖上，跟 2D 同一套顏色）
    const base = new T.Mesh(
      new T.BoxGeometry(8.7, 0.4, 8.7),
      new T.MeshStandardMaterial({ color: RIM, roughness: 0.6 }),
    );
    base.position.y = -0.21;
    base.receiveShadow = true;
    scene.add(base);

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TEX;
    this.#ctx = canvas.getContext('2d');
    this.#texture = new T.CanvasTexture(canvas);
    this.#texture.colorSpace = T.SRGBColorSpace;
    this.#texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const top = new T.Mesh(
      new T.PlaneGeometry(8, 8),
      new T.MeshStandardMaterial({ map: this.#texture, roughness: 0.55 }),
    );
    top.rotation.x = -Math.PI / 2;
    top.receiveShadow = true;
    scene.add(top);

    this.#material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    this.#checkMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, emissive: 0xe83a3a, emissiveIntensity: 0.45 });
    this.#group = new T.Group();
    scene.add(this.#group);
    this.#effects = new T.Group();
    scene.add(this.#effects);

    this.#grid?.addEventListener('focus', this.#onFocus);
    this.#grid?.addEventListener('blur', this.#onFocus);
    this.#observer = new ResizeObserver(() => this.#resize());
    this.#observer.observe(wrap);
    this.#resize();
    this.#scheduleBlink();
  }

  /* ─── board.js 呼叫的 ─── */

  /** cells：每一格 { sq, row, col, piece, cls }（row 0 是畫面最上面那排，cls 跟 2D 格子的 class 一樣） */
  draw({ cells, orientation }) {
    this.#cells = cells;
    this.#findMoves(cells, orientation);
    this.#paint(cells);
    this.#group.clear();
    this.#meshes = [];
    this.#dragMesh = null;
    const acts = this.#acts;
    this.#acts = new Map();     // 還在原地的才留下來繼續做，走掉、被吃、拖起來的就不做了
    const held = this.#held;
    this.#held = null;
    for (const { sq, row, col, piece, cls } of cells) {
      if (!piece) continue;
      const id = piece.color + piece.type;
      const material = cls.includes('check') ? this.#checkMaterial : this.#material;
      const mesh = new this.#T.Mesh(this.#geometry(id), material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.sq = sq;
      mesh.rotation.order = 'XZY';   // 先轉向，再照畫面的方向歪（拖曳時甩來甩去用）
      mesh.rotation.y = facing(id, orientation);
      mesh.position.set(col - 3.5, cls.includes('selected') ? PICKED : 0, row - 3.5);
      if (cls.includes('ghost')) {
        this.#dragMesh = mesh;
        this.#place();
        if (!reducedMotion()) this.#hold(held?.sq === sq && held.id === id ? held : { sq, id }, mesh);
      } else {
        if (this.#hops.has(sq)) this.#hops.get(sq).mesh = mesh;
        this.#meshes.push(mesh);
        const act = acts.get(sq);
        if (act?.id === id) this.#startAct(sq, act, mesh);
      }
      this.#group.add(mesh);
    }
    this.#request();
  }

  /** 螢幕座標 (x, y) 在哪一格：先看有沒有點到棋子（點到高高的貓頭也算那一格），沒有再看地板 */
  squareAt(x, y) {
    if (!this.#pointer(x, y)) return null;
    const hit = this.#raycaster.intersectObjects(this.#meshes, false)[0];
    if (hit) return hit.object.userData.sq;
    const p = this.#raycaster.ray.intersectPlane(this.#floor, new this.#T.Vector3());
    if (!p) return null;
    const col = Math.floor(p.x + 4), row = Math.floor(p.z + 4);
    return this.#cells.find(c => c.row === row && c.col === col)?.sq ?? null;
  }

  /** 拖曳中的棋子跟著手指（sq 是 null 表示放開了） */
  drag(sq, x, y) {
    if (!sq) {
      // 記下放開的位置：接著 draw 的時候，如果這顆棋子真的走了，就從這裡落下去，不用再跳一次
      this.#drop = this.#dragMesh && this.#dragAt
        ? { from: this.#dragMesh.userData.sq, at: this.#dragAt, time: performance.now() }
        : null;
      this.#dragAt = null;
      this.#held = null;
      return;
    }
    if (this.#pointer(x, y)) {
      const p = this.#raycaster.ray.intersectPlane(this.#floor, new this.#T.Vector3());
      if (p) this.#dragAt = [Math.max(-4.2, Math.min(4.2, p.x)), Math.max(-4.2, Math.min(4.2, p.z))];
    }
    if (!this.#held) this.#place();   // 有動畫的話由 #stepHeld 擺
    this.#request();
  }

  /** 點到 sq 的棋子：做牠的動作。正在做、正在跳的不重來 */
  act(sq) {
    const mesh = this.#meshes.find(m => m.userData.sq === sq);
    const piece = this.#cells.find(c => c.sq === sq)?.piece;
    if (!mesh || !piece || reducedMotion() || this.#acts.has(sq) || this.#hops.has(sq)) return;
    this.#startAct(sq, { id: piece.color + piece.type, t0: performance.now(), bits: 0 }, mesh);
    this.#request();
  }

  /** 視角跟著手指轉：往右拖棋盤就往右轉，往下拖就更從上面看 */
  turn(dx, dy) {
    const perPx = TURN_DEGREES / (this.#wrap.clientWidth || 1);
    const look = this.#look, front = this.#inFront();
    look.yaw = (look.yaw - dx * perPx) % 360;
    look.pitch = within(look.pitch + dy * perPx, ELEVATION_RANGE);
    this.#fit();
    if (front !== this.#inFront()) this.draw({ cells: this.#cells, orientation: this.#prev?.orientation });   // 我方主教的臉要不要畫
    this.#request();
  }

  /** 棋盤跟著手指平移 */
  pan(dx, dy) {
    const { yaw, pitch, pan } = this.#look;
    const a = (yaw * Math.PI) / 180;
    const perPx = (2 * this.#distance * Math.tan((FOV * Math.PI) / 360)) / (this.#wrap.clientHeight || 1);
    const x = dx * perPx;
    const z = (dy * perPx) / Math.max(0.4, Math.sin((pitch * Math.PI) / 180));   // 斜著看，畫面上的一格比較矮
    pan[0] = clamp(pan[0] - x * Math.cos(a) - z * Math.sin(a), PAN_MAX);
    pan[1] = clamp(pan[1] + x * Math.sin(a) - z * Math.cos(a), PAN_MAX);
    this.#fit();
    this.#request();
  }

  zoom(factor) {
    this.#look.zoom = within(this.#look.zoom * factor, ZOOM_RANGE);
    this.#fit();
    this.#request();
  }

  /** 視角回到一開始的樣子 */
  resetView() {
    this.#look = { yaw: 0, pitch: ELEVATION, zoom: 1, pan: [0, 0] };
    this.#fit();
    this.draw({ cells: this.#cells, orientation: this.#prev?.orientation });
  }

  dispose() {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#blinkTimer);
    this.#observer.disconnect();
    this.#grid?.removeEventListener('focus', this.#onFocus);
    this.#grid?.removeEventListener('blur', this.#onFocus);
    this.#scene.traverse(o => {
      if (o.isMesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    for (const g of this.#geometries.values()) g.dispose();
    this.#texture.dispose();
    this.#renderer.dispose();
    this.#renderer.domElement.remove();
  }

  /* ─── 內部 ─── */

  /** 相機是不是轉到對手那一邊了（看得到我方的正面） */
  #inFront() {
    return Math.cos((this.#look.yaw * Math.PI) / 180) < 0;
  }

  #place() {
    if (!this.#dragMesh) return;
    if (this.#dragAt) this.#dragMesh.position.set(this.#dragAt[0], LIFT, this.#dragAt[1]);
    else this.#dragMesh.position.y = LIFT;
  }

  /** 把螢幕座標換成射線；不在畫布上回傳 false */
  #pointer(x, y) {
    const r = this.#renderer.domElement.getBoundingClientRect();
    if (!r.width || x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
    const ndc = new this.#T.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this.#raycaster.setFromCamera(ndc, this.#camera);
    return true;
  }

  /** 造型要往左右挪幾個像素才會在格子中間（只拿幾層來畫時也用整隻的，部位才對得齊） */
  #centre(type) {
    const xs = PIECES_3D[type].flatMap(([parts]) => parts.flatMap(([x, , w]) => [x, x + w]));
    return -Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
  }

  /** 每種棋子的模型做一次就留著：放大、水平置中、腳底在 y = 0，顏色換成線性的。only：只要哪幾層；away：背對玩家（預設看是不是我方） */
  #geometry(id, { shut = false, only = null, away = id[0] === this.#prev?.orientation } = {}) {
    const faceless = away && id[1] === 'b' && !this.#inFront();
    const cacheKey = `${id}:${away ? 'away' : ''}:${faceless ? 'faceless' : ''}:${shut ? 'shut' : ''}:${only ?? ''}`;
    let g = this.#geometries.get(cacheKey);
    if (g) return g;
    const T = this.#T;
    const all = PIECES_3D[id[1]], layers = only ? only.map(i => all[i]) : all;
    const seen = faceless ? hideFace(layers) : layers;
    const m = voxelMesh(shut ? closedEyes(seen) : seen, PALETTES[id[0]], away);
    g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(m.positions, 3));
    g.setAttribute('normal', new T.BufferAttribute(m.normals, 3));
    g.setAttribute('color', new T.BufferAttribute(m.colors.map(linear), 3));
    g.setIndex(new T.BufferAttribute(m.index, 1));
    g.translate(this.#centre(id[1]), 0, 0);
    g.scale(VOXEL, VOXEL, VOXEL);
    g.computeBoundingSphere();
    this.#geometries.set(cacheKey, g);
    return g;
  }

  /**
   * 跟上一次的盤面比，找出哪顆棋子從哪格走到哪格（同一種棋子少了一顆、多了一顆就是它走了），排好跳過去的動畫。
   * 入堡是兩顆、悔棋最多兩顆；比這多（開新局、接回存檔）或翻轉了棋盤就直接換，不跳
   */
  #findMoves(cells, orientation) {
    const ids = new Map(cells.filter(c => c.piece).map(c => [c.sq, c.piece.color + c.piece.type]));
    const at = new Map(cells.map(c => [c.sq, [c.col - 3.5, c.row - 3.5]]));
    const prev = this.#prev;
    this.#prev = { orientation, ids };
    const drop = this.#drop && performance.now() - this.#drop.time < 1000 ? this.#drop : null;
    this.#drop = null;
    if (!prev || prev.orientation !== orientation || reducedMotion()) return;
    const gone = [...prev.ids].filter(([sq, id]) => ids.get(sq) !== id);
    const moves = [];
    for (const [to, id] of ids) {
      if (prev.ids.get(to) === id) continue;
      const i = gone.findIndex(([, g]) => g === id);
      if (i < 0) continue;              // 升變出來的棋子、悔棋拿回來的被吃的子：直接出現
      moves.push([gone[i][0], to, id]);
      gone.splice(i, 1);
    }
    const now = performance.now();
    // 拿起來又放回去：從放開的地方落回原來那格（還選著的話停在選取的高度）
    if (drop && !moves.length && ids.has(drop.from) && ids.get(drop.from) === prev.ids.get(drop.from)) {
      const y = cells.find(c => c.sq === drop.from).cls.includes('selected') ? PICKED : 0;
      this.#hops.set(drop.from, { from: [drop.at[0], LIFT, drop.at[1]], to: at.get(drop.from), y, t0: now, ms: DROP_MS, height: 0 });
    }
    if (!moves.length || moves.length > 2) return;
    // 剩下沒對上的、而且是對方顏色的，就是被吃掉的（吃過路兵也是）：等走的那顆落地再碎掉
    const mover = moves[0][2][0];
    for (const [sq, id] of gone) {
      if (id[0] === mover) continue;
      const to = moves.find(([, t]) => t === sq) ?? moves[0];
      const [fx, fz] = at.get(to[0]), [tx, tz] = at.get(to[1]);
      const land = drop?.from === to[0] ? DROP_MS : Math.min(HOP_MAX_MS, HOP_MS + HOP_MS_PER_SQ * Math.hypot(tx - fx, tz - fz));
      this.#burst(id, at.get(sq), now + land, facing(id, orientation));
    }
    for (const [from, to, id] of moves) {
      const [fx, fz] = at.get(from), [tx, tz] = at.get(to);
      if (drop?.from === from) {
        this.#hops.set(to, { from: [drop.at[0], LIFT, drop.at[1]], to: [tx, tz], t0: now, ms: DROP_MS, height: 0 });
        continue;
      }
      const dist = Math.hypot(tx - fx, tz - fz);
      const knight = id[1] === 'n';
      this.#hops.set(to, {
        from: [fx, 0, fz], to: [tx, tz], t0: now,
        ms: Math.min(HOP_MAX_MS, HOP_MS + HOP_MS_PER_SQ * dist),
        height: HOP_HEIGHT + 0.06 * dist + (knight ? 0.25 : 0),   // 騎士跳得特別高
      });
    }
  }

  /** 把跳到一半的棋子擺到現在的位置，落地後壓扁一下再彈回來；回傳還有沒有在動的 */
  #stepHops(now) {
    for (const [sq, h] of this.#hops) {
      const t = Math.min(1, Math.max(0, (now - h.t0) / h.ms));
      const e = ease(t);
      const m = h.mesh;
      m?.position.set(
        h.from[0] + (h.to[0] - h.from[0]) * e,
        h.from[1] * (1 - e) + (h.y ?? 0) * e + h.height * 4 * t * (1 - t),
        h.from[2] + (h.to[1] - h.from[2]) * e,
      );
      const u = (now - h.t0 - h.ms) / SQUASH_MS;   // 落地之後過了多久（0 到 1）
      const squash = u > 0 && u < 1 ? Math.sin(Math.PI * u) * SQUASH : 0;
      m?.scale.set(1 + squash * 0.6, 1 - squash, 1 + squash * 0.6);
      if (u >= 1) this.#hops.delete(sq);
    }
    return this.#hops.size > 0;
  }

  /** 被吃掉的貓：先照原樣站著，到 at 的時候碎成小方塊往外飛、掉到棋盤上彈一下、縮小不見 */
  #burst(id, [x, z], at, turn) {
    const T = this.#T;
    const ghost = new T.Mesh(this.#geometry(id), this.#material);
    ghost.position.set(x, 0, z);
    ghost.rotation.y = turn;
    ghost.castShadow = true;
    this.#effects.add(ghost);
    const dx = this.#centre(id[1]), cos = Math.cos(turn), sin = Math.sin(turn);
    const pts = voxelPoints(PIECES_3D[id[1]], PALETTES[id[0]], SHARDS);
    const parts = pts.map(([px, py, pz, rgb]) => {
      const lx = (px + dx) * VOXEL, lz = pz * VOXEL;
      const p = [x + lx * cos + lz * sin, py * VOXEL, z - lx * sin + lz * cos];
      const out = [p[0] - x, p[2] - z];
      const len = Math.hypot(...out) || 1;
      const speed = 1.2 + Math.random() * 1.8;
      return { rgb, p, v: [(out[0] / len) * speed + (Math.random() - 0.5), 2 + Math.random() * 3, (out[1] / len) * speed + (Math.random() - 0.5)], spin: Math.random() * 10 };
    });
    this.#scatter(parts, VOXEL * 2.2, at, ghost);
  }

  /** 一把小方塊，at 的時候開始飛。parts：{ rgb, p: 從哪裡, v: 速度, spin }；ghost：飛之前先站在那裡的貓 */
  #scatter(parts, size, at, ghost = null) {
    const T = this.#T;
    const shards = new T.InstancedMesh(new T.BoxGeometry(size, size, size), new T.MeshStandardMaterial({ roughness: 0.8 }), parts.length);
    shards.castShadow = true;
    shards.visible = false;
    shards.frustumCulled = false;   // 方塊會到處飛，不能用一開始的範圍判斷看不看得到
    parts.forEach(({ rgb }, i) => shards.setColorAt(i, new T.Color(...rgb.map(linear))));
    shards.instanceColor.needsUpdate = true;
    this.#effects.add(shards);
    this.#bursts.push({ at, ghost, shards, parts, size });
  }

  /** 把棋子換成拆開的部位，記在 act 裡（act.id 要先有） */
  #split(act, mesh) {
    const T = this.#T, type = act.id[1], dx = this.#centre(type);
    const body = new T.Group();
    act.parts = Object.entries(ACT_PARTS[type]).map(([name, { layers, pivot: [px, py] }]) => {
      const geometry = [false, true].map(shut => this.#geometry(act.id, { shut, only: layers }));
      const part = new T.Mesh(geometry[0], mesh.material);
      part.castShadow = part.receiveShadow = true;
      const joint = new T.Group();          // 轉動的中心在 pivot
      part.position.set(-(px + dx) * VOXEL, -py * VOXEL, 0);
      joint.add(part);
      body.add(joint);
      return { name, joint, part, geometry, at: [(px - 0.5) * VOXEL, py * VOXEL] };
    });
    // 整隻是繞著身體中線（x = 0.5）轉，不是格子中間：尾巴讓身體偏一邊
    act.centre = (0.5 + dx) * VOXEL;
    act.body = body;
    act.mesh = mesh;
    mesh.add(body);
    mesh.layers.set(HIDDEN_LAYER);
  }

  /** 開始（或重畫之後接著）做動作 */
  #startAct(sq, act, mesh) {
    this.#split(act, mesh);
    this.#acts.set(sq, act);
    this.#poseAct(act, performance.now());
  }

  /** 開始（或重畫之後接著）被拿著的動畫 */
  #hold(held, mesh) {
    const now = performance.now(), { x, z } = mesh.position;
    held.t0 ??= now;
    held.last ??= now;
    held.at ??= [x, z];
    held.tilt ??= [0, 0];
    held.speed ??= [0, 0];
    this.#split(held, mesh);
    this.#held = held;
    this.#stepHeld(now);
  }

  /** 拖曳中的棋子：慢慢抬起來、自己掙扎，身體像被拎著後頸一樣跟著手甩；回傳還有沒有在動的 */
  #stepHeld(now) {
    const h = this.#held;
    if (!h) return false;
    const { mesh, tilt, speed } = h;
    const [x, z] = this.#dragAt ?? h.at;
    const dt = Math.min(1 / 30, (now - h.last) / 1000);   // 分頁卡住時不要一次算太多，彈簧會飛掉
    if (dt > 0) {
      // 往右移，腳落在左邊（繞 z 軸轉負的）；往玩家這邊移，腳落在後面（繞 x 軸轉正的）
      const goal = [clamp(((z - h.at[1]) / dt) * SWING, SWING_MAX), clamp((-(x - h.at[0]) / dt) * SWING, SWING_MAX)];
      for (const i of [0, 1]) {
        speed[i] += ((goal[i] - tilt[i]) * SWING_SPRING - speed[i] * SWING_DAMP) * dt;
        tilt[i] = clamp(tilt[i] + speed[i] * dt, SWING_MAX);
      }
      h.at = [x, z];
      h.last = now;
    }
    mesh.rotation.x = tilt[0];
    mesh.rotation.z = tilt[1];
    // 轉動的中心在脖子（GRIP 那麼高），不是腳底
    const up = new this.#T.Vector3(0, GRIP, 0).applyEuler(mesh.rotation);
    const lift = PICKED + (LIFT - PICKED) * ease(Math.min(1, (now - h.t0) / LIFT_MS));
    mesh.position.set(x - up.x, lift + GRIP - up.y, z - up.z);
    this.#applyPose(h, heldPose(h.id[1], (now - h.t0) / 1000));
    return true;
  }

  #poseAct(act, now) {
    const type = act.id[1];
    const t = Math.min(1, Math.max(0, (now - act.t0) / ACT_MS[type]));
    this.#applyPose(act, actPose(type, t));
    return t;
  }

  #applyPose(act, pose) {
    const put = (o, p, x, y) => {
      o.position.set(x + p.x * VOXEL, y + p.y * VOXEL, p.z * VOXEL);
      o.rotation.set(p.rx, p.ry, p.rz);
      o.scale.set(p.sx, p.sy, p.sx);
    };
    put(act.body, pose.whole, act.centre, 0);
    for (const { name, joint, part, geometry, at } of act.parts) {
      put(joint, pose.parts[name], ...at);
      part.geometry = geometry[Number(pose.shut)];
    }
  }

  /** 動作往前走一格，時間到就撒碎片、做完換回本尊；回傳還有沒有在動的 */
  #stepActs(now) {
    for (const [sq, act] of this.#acts) {
      const t = this.#poseAct(act, now);
      const bits = ACT_BITS[act.id[1]];
      while (act.bits < bits.length && bits[act.bits].at <= t) this.#sprinkle(act, bits[act.bits++], now);
      if (t < 1) continue;
      act.mesh.remove(act.body);
      act.mesh.layers.set(0);
      this.#acts.delete(sq);
    }
    return this.#acts.size > 0;
  }

  #sprinkle({ id, mesh }, { from: [x, y], n, colors }, now) {
    const dx = this.#centre(id[1]);
    mesh.updateMatrixWorld();
    const p = mesh.localToWorld(new this.#T.Vector3((x + dx) * VOXEL, y * VOXEL, 2 * VOXEL)).toArray();
    const parts = Array.from({ length: n }, (_, i) => {
      const a = Math.random() * Math.PI * 2, speed = 0.4 + Math.random() * 0.8;
      return {
        rgb: hexToRgb(PALETTES[id[0]][colors[i % colors.length]]),
        p,
        v: [Math.cos(a) * speed, 1.5 + Math.random() * 1.5, Math.sin(a) * speed],
        spin: Math.random() * 10,
      };
    });
    this.#scatter(parts, VOXEL * 1.4, now);
  }

  /** 碎片一格一格往前算；回傳還有沒有在飛的 */
  #stepBursts(now) {
    const T = this.#T, o = new T.Object3D();
    this.#bursts = this.#bursts.filter(b => {
      const t = (now - b.at) / 1000;
      if (t < 0) return true;
      if (b.ghost) b.ghost.visible = false;
      b.shards.visible = true;
      const life = (now - b.at) / SHARD_MS;
      if (life >= 1) {
        if (b.ghost) this.#effects.remove(b.ghost);
        this.#effects.remove(b.shards);
        b.shards.dispose();
        b.shards.geometry.dispose();
        b.shards.material.dispose();
        return false;
      }
      b.parts.forEach(({ p, v, spin }, i) => {
        let y = p[1] + v[1] * t - (GRAVITY / 2) * t * t;
        const half = b.size / 2;
        if (y < half) y = half + Math.abs(Math.sin(t * 9)) * 0.05 * (1 - life);   // 掉到棋盤上就停在桌面，抖一下
        o.position.set(p[0] + v[0] * t * (1 - life * 0.5), y, p[2] + v[2] * t * (1 - life * 0.5));
        o.rotation.set(spin * t, spin * t * 0.7, 0);
        o.scale.setScalar(1 - life ** 2);
        o.updateMatrix();
        b.shards.setMatrixAt(i, o.matrix);
      });
      b.shards.instanceMatrix.needsUpdate = true;
      return true;
    });
    return this.#bursts.length > 0;
  }

  /** 隨機挑一隻沒在動、看得到臉的貓眨一下眼：換成閉眼的模型，過一下換回來 */
  #scheduleBlink() {
    const [lo, hi] = BLINK_EVERY;
    this.#blinkTimer = setTimeout(() => {
      const idle = this.#meshes.filter(m => !this.#hops.has(m.userData.sq) && !this.#acts.has(m.userData.sq) && m.position.y === 0 && m.rotation.y === 0);
      if (!document.hidden && !reducedMotion() && idle.length) {
        const mesh = idle[Math.floor(Math.random() * idle.length)];
        const p = this.#cells.find(c => c.sq === mesh.userData.sq)?.piece;
        if (p) {
          const open = mesh.geometry;
          mesh.geometry = this.#geometry(p.color + p.type, { shut: true });
          this.#request();
          this.#blinkTimer = setTimeout(() => {
            mesh.geometry = open;   // 這段時間重畫過的話，這隻已經不在畫面上了，換回來也沒差
            this.#request();
            this.#scheduleBlink();
          }, BLINK_MS);
          return;
        }
      }
      this.#scheduleBlink();
    }, lo + Math.random() * (hi - lo));
  }

  /** 棋盤貼圖：跟 style.css 的 .sq 一樣的顏色和記號 */
  #paint(cells) {
    const g = this.#ctx, S = TEX / 8;
    const css = getComputedStyle(this.#wrap);
    const v = name => css.getPropertyValue(name).trim();
    const showCursor = !!this.#grid?.matches(':focus-visible');
    g.textBaseline = 'alphabetic';
    for (const { sq, row, col, cls } of cells) {
      const x = col * S, y = row * S, light = cls.includes('light');
      g.fillStyle = v(light ? '--sq-light' : '--sq-dark');
      g.fillRect(x, y, S, S);
      if (cls.includes('selected') || cls.includes('last')) {
        g.fillStyle = v(cls.includes('selected') ? '--selected' : '--last');
        g.fillRect(x, y, S, S);
      }
      if (cls.includes('check')) {
        const grad = g.createRadialGradient(x + S / 2, y + S / 2, 0, x + S / 2, y + S / 2, S * 0.72 * Math.SQRT1_2);
        grad.addColorStop(0, v('--check'));
        grad.addColorStop(0.4 / 0.72, 'rgba(232, 58, 58, 0.45)');
        grad.addColorStop(1, 'rgba(232, 58, 58, 0)');
        g.fillStyle = grad;
        g.fillRect(x, y, S, S);
      }
      if (cls.includes('target')) {
        g.fillStyle = v('--hint');
        g.beginPath();
        g.arc(x + S / 2, y + S / 2, S * 0.14, 0, Math.PI * 2);
        g.fill();
      }
      if (cls.includes('capture')) {
        g.strokeStyle = v('--hint');
        g.lineWidth = S * 0.08;
        g.beginPath();
        g.arc(x + S / 2, y + S / 2, S * 0.41, 0, Math.PI * 2);
        g.stroke();
      }
      if (cls.includes('hover')) {
        g.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        g.lineWidth = S * 0.06;
        g.strokeRect(x + S * 0.03, y + S * 0.03, S * 0.94, S * 0.94);
      }
      if (showCursor && cls.includes('cursor')) {
        g.lineWidth = S * 0.1;
        g.strokeStyle = '#ffffff';
        g.strokeRect(x + S * 0.09, y + S * 0.09, S * 0.82, S * 0.82);
        g.lineWidth = S * 0.05;
        g.strokeStyle = '#262530';
        g.strokeRect(x + S * 0.025, y + S * 0.025, S * 0.95, S * 0.95);
      }
      g.fillStyle = v(light ? '--coord-light' : '--coord-dark');
      g.font = `700 ${Math.round(S * 0.2)}px system-ui, sans-serif`;
      if (col === 0) {
        g.textAlign = 'left';
        g.fillText(sq[1], x + S * 0.06, y + S * 0.05 + S * 0.16);
      }
      if (row === 7) {
        g.textAlign = 'right';
        g.fillText(sq[0], x + S * 0.94, y + S * 0.95);
      }
    }
    this.#texture.needsUpdate = true;
    this.#request();
  }

  #resize() {
    const w = this.#wrap.clientWidth, h = this.#wrap.clientHeight;
    if (!w || !h) return;
    this.#renderer.setSize(w, h, false);
    this.#camera.aspect = w / h;
    this.#fit();
    this.#request();
  }

  /**
   * 擺相機：照 #look 的方向看過去（一開始是下方那一方後面、往上 ELEVATION 度），
   * 找最近、又剛好看得到整個底座和最遠那排高高的國王的距離，上下置中，再照玩家的縮放、平移調整
   */
  #fit() {
    const T = this.#T, cam = this.#camera;
    const { yaw, pitch, zoom, pan } = this.#look;
    const a = (pitch * Math.PI) / 180;
    const sx = Math.sin((yaw * Math.PI) / 180), sz = Math.cos((yaw * Math.PI) / 180);
    const aim = (d, x, z) => {
      cam.position.set(x + sx * Math.cos(a) * d, Math.sin(a) * d, z + sz * Math.cos(a) * d);
      cam.lookAt(x, 0, z);
      cam.updateMatrixWorld();
    };
    cam.updateProjectionMatrix();
    const pts = [];
    for (const x of [-4.35, 4.35]) {
      for (const z of [-4.35, 4.35]) pts.push(new T.Vector3(x, 0, z), new T.Vector3(x, -0.41, z));
      pts.push(new T.Vector3(x * 0.9, 1.25, -3.5), new T.Vector3(x * 0.9, 1.25, 3.5));
    }
    const project = (d, tz) => {
      aim(d, sx * tz, sz * tz);
      let minX = 1, maxX = -1, minY = 1, maxY = -1;
      for (const p of pts) {
        const q = p.clone().project(cam);
        minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
        minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
      }
      return { minX, maxX, minY, maxY };
    };
    const fits = (d, tz) => {
      const b = project(d, tz);
      return b.minX > -0.97 && b.maxX < 0.97 && b.minY > -0.97 && b.maxY < 0.97;
    };
    const nearest = tz => {
      let lo = 10, hi = 60;   // 太近的話角落會跑到相機後面，投影會算錯
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid, tz)) hi = mid;
        else lo = mid;
      }
      return hi;
    };
    // 上下留白一樣多：畫面中心偏下就把相機連同看的點往前挪（棋盤在畫面上就往上跑），反過來往後挪
    let tz = 0, d = nearest(tz);
    for (let i = 0; i < 4; i++) {
      const b = project(d, tz);
      tz -= ((b.minY + b.maxY) / 2) * 3;
      d = nearest(tz);
    }
    this.#distance = d / zoom;
    aim(this.#distance, sx * tz + pan[0], sz * tz + pan[1]);
  }

  #request() {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      const now = performance.now();
      const hopping = this.#stepHops(now);
      const holding = this.#stepHeld(now);
      const acting = this.#stepActs(now);   // 先做動作再算碎片：這一格剛撒的才畫得到
      const moving = this.#stepBursts(now) || hopping || acting || holding;
      this.#renderer.render(this.#scene, this.#camera);
      if (moving) this.#request();
    });
  }
}
