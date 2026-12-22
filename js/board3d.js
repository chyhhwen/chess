// 3D 棋盤：用 three.js 畫棋盤和方塊貓、方塊狗（模型由 voxel.js 從 pieces/ 的圖層長出來；兩隊長什麼樣子是 team.js 的 makeTeam）。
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
// 過場（可以用 cinematic 關掉），一次只演一段（#scene）：
// - 吃子（cine3d.js、spell3d.js）：雙方轉成面對面，攻擊方留在原地施法，用哪一招看隊伍的設定，打中時慢動作＋震一下，
//   被吃的貓照咒語做反應、消失，攻擊方才跳過去，鏡頭滑回原本的視角。同一種棋子互吃時先在空中對轟
// - 升變（morph3d.js）：兵在光柱裡變身。吃子同時升變就接在吃子後面
// - 結局（finale3d.js）：main.js 在棋局結束時呼叫 finale()。演完的樣子留著，直到盤面變了（開新局）
// 過場中點一下棋盤（或按 Esc）跳過。過場中又來一步（對手、電腦很快就走了），先排著（#queue），演完才輪到它。
// 計時的棋（brief）吃子、升變改播約 1 秒的短版：不動鏡頭、不擋點擊，又來一步就直接跳到下一步，不會吃掉棋鐘的時間。
// 表情（mood3d.js）：emote() 讓一方的貓做動作。三滴血時國王頭上有心，被將軍就碎一顆。
// 慢動作是讓「動畫時間」（#now）走得比真的時間慢：跳、碎片、施法都照動畫時間跑，所以一起變慢。
// 只有動畫在跑的時候才一格一格重畫；系統設定「減少動態效果」時都不做。
// three.js 很大（gzip 約 190 KB），切到 3D 才用 loadThree() 下載。
import { defaultTeams } from './team.js';
import { voxelMesh, closedEyes, hideFace, voxelPoints, hexToRgb } from './voxel.js';
import { mix, smooth, span } from './math3d.js';
import { bag } from './cubes3d.js';
import { ACT_PARTS, ACT_MS, ACT_BITS, ATTACK_MS, HURT_MS, actPose, castPose, heldPose, hurtPose } from './act3d.js';
import { cinePlan, cineAt, duelShot, orbit, pickOrbit, pickView, rateAt, readMove, turnTo, CINE_FOV, CINE_IN } from './cine3d.js';
import { SPELLS, clashAt, flyMs, hitTimes, spellAt, victimPose } from './spell3d.js';
import { morphAt, morphPlan, morphPose } from './morph3d.js';
import { CROWN_ON, catPose, crownAt, finaleAt, finaleCues, finaleShot, kingPose, stageFinale } from './finale3d.js';
import { CRACK_MS, MOOD_MS, heartsAt, moodAt, moodPose } from './mood3d.js';
import { stepCues } from './effects.js';
import { HEARTS } from './game.js';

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
/** 被吃的貓繞這個高度翻轉（身體中間） */
const WAIST = 0.5;
/** 特效最多幾個方塊（實心的、半透明的各自算） */
const CUBES = 1200;
/** 三滴血的心飄在棋盤上面多高 */
const HEARTS_Y = 1.52;
/** 最後一步走完之後，隔多久才開始演結局（毫秒） */
const FINALE_WAIT = 250;
/** 升變的鏡頭離多遠、多高、看哪個高度；直走升變時，鏡頭動了多久兵才跳；吃子升變時，落地之後隔多久才變身 */
const MORPH_SHOT = { far: 3.7, high: 2, aim: 0.95 };
const MORPH_START = 160;
const MORPH_PAUSE = 120;
/** 咒語照在旁邊棋子上的光多強；半透明的方塊多透明 */
const SPELL_LIGHT = 6;
const GLASS = 0.32;
/** 擋到過場鏡頭的棋子變多透明 */
const SEE_THROUGH = 0.12;
/** 音效晚了這麼多毫秒（分頁卡住）就不補播 */
const LATE_MS = 250;

const reducedMotion = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, max) => Math.max(-max, Math.min(max, v));
const within = (v, [lo, hi]) => Math.max(lo, Math.min(hi, v));
/** 棋子轉幾度：對方的面向玩家；我方（在下方的）背對玩家。主教的造型是側身，斜斜轉過去，才看得到背也看得到貓抓柱；騎士也斜一點，往前伸的前腳才不會被身體擋住 */
const AWAY = { b: Math.PI * 0.3, n: Math.PI * 0.76 };
const facing = (id, orientation) => (id[0] !== orientation ? 0 : AWAY[id[1]] ?? Math.PI);
const ease = t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
/** 盤面：格子 → 'wq' 這樣的代號 */
const idsOf = cells => new Map(cells.filter(c => c.piece).map(c => [c.sq, c.piece.color + c.piece.type]));
const sameIds = (a, b) => a.size === b.size && [...a].every(([sq, id]) => b.get(sq) === id);
/** 跳一下要多久、跳多高（騎士跳得特別高） */
const hopMs = dist => Math.min(HOP_MAX_MS, HOP_MS + HOP_MS_PER_SQ * dist);
const hopHeight = (dist, type) => HOP_HEIGHT + 0.06 * dist + (type === 'n' ? 0.25 : 0);

let threeModule = null;
export function loadThree() {
  threeModule ??= import('../vendor/three.min.js');
  return threeModule;
}

/** 建立 3D 棋盤，畫在 wrap 裡。瀏覽器不支援 WebGL 時會丟錯 */
export async function createBoard3D(wrap, sound = SILENT) {
  const THREE = await loadThree();
  return new Board3D(THREE, wrap, sound);
}

/** 沒給聲音的時候用（測試） */
const SILENT = { play() {}, step() {}, stop() {}, duck() {} };

/** sRGB → 線性（three.js 的頂點顏色要線性的） */
const linear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

class Board3D {
  #T;
  #teams = defaultTeams();   // { w, b }：兩隊的造型、顏色、招式（team.js）；用 setTeams 換
  #wrap;
  #grid;
  #renderer;
  #world;                 // three.js 的場景（#scene 是正在演的過場）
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
  #shown = null;          // 畫面上現在的盤面：{ cells, orientation, hearts, ids: Map(格子 → 'wq' 這樣的代號) }
  #queue = [];            // 過場演完才輪到的：盤面（跟 #shown 一樣），或結局 { finale: Game.result }
  #hops = new Map();      // 跳到哪一格 → { from: [x, y, z], to: [x, z], t0, ms, height, path: 跳之前在哪（對轟時飄在空中）, turn: 跳之前轉向對方 }
  #drop = null;           // 剛放開的拖曳：{ from: 格子, at: [x, z], time }
  #acts = new Map();      // 正在做動作的棋子：格子 → { id, t0, ms, pose: (t) => 姿勢, bits: 還沒撒的碎片, mesh, body, parts }
  #blinkTimer = 0;
  #effects;               // 被吃掉的貓（等對方落地）和碎片
  #bursts = [];           // { at: 何時碎、ghost: 還沒碎前的貓、shards: InstancedMesh、parts: [...] }
  #observer;
  #clock = { real: performance.now(), virt: performance.now() };   // 動畫時間（慢動作時比真的時間走得慢），見 #now
  #cineOn = true;
  #brief = false;         // 計時的棋：吃子、升變播短版
  /**
   * 正在演的過場：{ t0: 開始的動畫時間, plan: 時間表（end 結束、skip 跳過時直接到哪裡、slow 慢動作）,
   * full: 有沒有拿走鏡頭（短版沒有）, cues: 還沒播的音效 [{ at, set, cue, ms }], play(u): 擺好棋子，回傳方塊和光,
   * film(u): 鏡頭（見 #film）, hide(u): { squares, blend } 變透明的棋子, finish(): 收掉自己做的東西,
   * stays: 演完的樣子要留著（結局）, settled: 已經演完、留著 }
   */
  #scene = null;
  #veil = null;           // 升變：{ sq, id }，這一格先畫成兵，變身了才換
  #effect;                // 特效：{ solid, glass: InstancedMesh, light: 照亮旁邊的光 }
  #moods = new Map();     // 正在做表情的那一方 → { emote, t0 }
  #cracks = new Map();    // 三滴血：哪一方的心要碎一顆 → { at: 什麼時候, done: 碎了沒 }
  #sound;                 // sound.js 的 Sound，跟整個網頁共用
  #later = [];            // 走子的音效，等落地才播：[{ at: 動畫時間, set, cue }]
  #faded = new Map();     // 過場時變透明的棋子：mesh → 本來的材質
  #home = null;           // 玩家的視角：{ eye: [x, y, z], aim: [x, y, z] }（#fit 算的）
  #bars;                  // 過場的上下黑邊
  #onFocus = () => this.#cells.length && this.#paint(this.#cells);

  constructor(T, wrap, sound) {
    this.#T = T;
    this.#sound = sound;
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
    this.#bars = ['top', 'bottom'].map(side => {
      const bar = document.createElement('div');
      bar.className = `cine-bar ${side}`;
      bar.setAttribute('aria-hidden', 'true');
      return bar;
    });
    renderer.domElement.after(...this.#bars);
    this.#renderer = renderer;

    const scene = new T.Scene();
    this.#world = scene;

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

    // 特效的方塊自己發光，不受光源影響。光一直都在（平常強度 0）：光的數量變了，材質要重新編譯，會卡一下
    const cubes = material => {
      const mesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), material, CUBES);
      mesh.frustumCulled = false;
      mesh.setColorAt(0, new T.Color(1, 1, 1));
      mesh.count = 0;
      scene.add(mesh);
      return mesh;
    };
    this.#effect = {
      solid: cubes(new T.MeshBasicMaterial()),
      glass: cubes(new T.MeshBasicMaterial({ transparent: true, opacity: GLASS, depthWrite: false })),
      light: new T.PointLight(0xffffff, 0, 5, 1.6),
    };
    scene.add(this.#effect.light);

    this.#grid?.addEventListener('focus', this.#onFocus);
    this.#grid?.addEventListener('blur', this.#onFocus);
    this.#observer = new ResizeObserver(() => this.#resize());
    this.#observer.observe(wrap);
    this.#resize();
    this.#scheduleBlink();
  }

  /* ─── board.js 呼叫的 ─── */

  /**
   * cells：每一格 { sq, row, col, piece, cls }（row 0 是畫面最上面那排，cls 跟 2D 格子的 class 一樣）；
   * hearts：三滴血雙方剩幾顆心 { w, b }，其他玩法是 null
   */
  draw({ cells, orientation, hearts = null }) {
    const state = { cells, orientation, hearts, ids: idsOf(cells) }, now = this.#now();
    if (this.#scene && !this.#scene.stays && now >= this.#scene.t0 + this.#scene.plan.end) this.#endScene();   // 分頁在背景時沒有一格一格重畫，過場早就演完了
    const waiting = this.#queue.findLastIndex(q => q.ids), last = waiting < 0 ? this.#shown : this.#queue[waiting];
    const same = last?.orientation === orientation && sameIds(last.ids, state.ids);
    if (same && waiting >= 0) this.#queue[waiting] = state;    // 只是選取、游標變了
    else if (same || !this.#scene) this.#show(state);
    else if (this.#scene.settled || document.hidden || last.orientation !== orientation || readMove(last.ids, state.ids).jump) this.#cut(state);
    else if (this.#scene.full) this.#queue.push(state);
    else {
      this.skip();                                             // 短版：不等了，馬上到下一步
      this.#later = [];
      this.#show(state);
    }
  }

  /** 把盤面畫出來。跟現在的比，走了一步的話開始播動畫 */
  #show(state) {
    const { cells, orientation } = state, prev = this.#shown;
    this.#shown = state;
    this.#cells = cells;
    this.#animate(prev, state);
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
      const id = this.#veil?.sq === sq ? this.#veil.id : piece.color + piece.type;
      const material = cls.includes('check') && !this.#scene?.stays ? this.#checkMaterial : this.#material;   // 演結局時要看得清楚，不發紅
      const mesh = new this.#T.Mesh(this.#geometry(id), material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.rotation.order = 'XZY';   // 先轉向，再照畫面的方向歪（拖曳時甩來甩去用）
      const turn = facing(id, orientation), y = cls.includes('selected') ? PICKED : 0;
      mesh.rotation.y = turn;
      mesh.position.set(col - 3.5, y, row - 3.5);
      mesh.userData = { sq, id, turn, y, at: [col - 3.5, row - 3.5] };   // 平常站在哪、朝哪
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

  /** 換隊伍（{ w, b }）：換掉的那一隊重做模型。正在播的過場、動作都停掉，直接換成最新的盤面 */
  setTeams(teams) {
    const changed = ['w', 'b'].filter(side => teams[side] !== this.#teams[side]);
    if (!changed.length) return;
    this.#teams = teams;
    for (const [key, g] of this.#geometries) {
      if (!changed.includes(key[0])) continue;
      this.#geometries.delete(key);
      g.dispose();
    }
    const last = this.#queue.findLast(q => q.ids) ?? this.#shown;
    if (last) this.#cut(last);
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
    const type = piece.type;
    this.#startAct(sq, { id: piece.color + type, t0: this.#now(), ms: ACT_MS[type], pose: t => actPose(type, t), bits: [...ACT_BITS[type]] }, mesh);
    this.#request();
  }

  /** 要不要播過場（吃子、升變、結局）；關掉時正在播的直接跳過 */
  get cinematic() {
    return this.#cineOn;
  }

  set cinematic(on) {
    this.#cineOn = !!on;
    if (!on) this.skip();
  }

  /** 計時的棋：吃子、升變播約 1 秒的短版，不動鏡頭 */
  set brief(on) {
    this.#brief = !!on;
  }

  /** 棋局結束了：演結局。result 是 Game.result。最後一步的動畫、過場演完才開始。不能演（過場關掉了、分頁在背景…）回傳 false */
  finale(result) {
    if (!this.#cineOn || reducedMotion() || document.hidden || !this.#shown || !this.#home) return false;
    this.#queue.push({ finale: result });
    if (!this.#scene) this.#next();
    this.#request();
    return true;
  }

  /** color 那一方送了表情：牠的貓一起做動作。過場中不做（結局演完之後可以） */
  emote(color, emote) {
    if (reducedMotion() || document.hidden || (this.#scene && !this.#scene.settled)) return;
    this.#moods.set(color, { emote, t0: this.#now() });
    this.#sound.play('mood', emote);
    this.#request();
  }

  /**
   * 跳過正在播的過場：直接到攻擊方落地、變身完（碎片照常飛）、結局演完的樣子，鏡頭馬上回來。
   * 有跳過、而且那一下點擊不算數才回傳 true；短版沒有擋住棋盤，點擊照樣算走子，回傳 false
   */
  skip() {
    const s = this.#scene, now = this.#now();
    if (!s || s.settled || now < s.t0) return false;
    this.#clock.virt = Math.max(now, s.t0 + s.plan.skip);
    this.#sound.stop();
    if (s.stays) this.#settle();
    else this.#endScene();
    this.#next();
    this.#request();
    return s.full;
  }

  /** 視角跟著手指轉：往右拖棋盤就往右轉，往下拖就更從上面看 */
  turn(dx, dy) {
    const perPx = TURN_DEGREES / (this.#wrap.clientWidth || 1);
    const look = this.#look, front = this.#inFront();
    look.yaw = (look.yaw - dx * perPx) % 360;
    look.pitch = within(look.pitch + dy * perPx, ELEVATION_RANGE);
    this.#fit();
    if (front !== this.#inFront() && this.#shown) this.#show(this.#shown);   // 我方主教的臉要不要畫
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
    if (this.#shown) this.#show(this.#shown);
  }

  dispose() {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#blinkTimer);
    this.#observer.disconnect();
    this.#sound.stop();
    this.#sound.duck(1);
    this.#fade([], 0);
    this.#grid?.removeEventListener('focus', this.#onFocus);
    this.#grid?.removeEventListener('blur', this.#onFocus);
    this.#world.traverse(o => {
      if (o.isMesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    for (const g of this.#geometries.values()) g.dispose();
    this.#texture.dispose();
    this.#renderer.dispose();
    this.#renderer.domElement.remove();
    for (const bar of this.#bars) bar.remove();
  }

  /* ─── 內部 ─── */

  /** 動畫時間（毫秒）：平常跟 performance.now() 一起走，過場慢動作的時候走得比較慢 */
  #now() {
    const real = performance.now(), c = this.#clock, s = this.#scene;
    c.virt += (real - c.real) * (s && !s.settled ? rateAt(s.plan, c.virt - s.t0) : 1);
    c.real = real;
    return c.virt;
  }

  /** 播這一刻的音效；過場、表情時間到了就收掉，輪到下一個排著的 */
  #advance(now) {
    const done = [...this.#moods].filter(([, { t0 }]) => now - t0 >= MOOD_MS);
    for (const [color] of done) this.#moods.delete(color);
    if (done.length) this.#show(this.#shown);   // 回到平常的樣子
    this.#later = this.#later.filter(({ at, set, cue }) => {
      if (at > now) return true;
      if (now - at < LATE_MS) this.#sound.play(set, cue);
      return false;
    });
    const s = this.#scene;
    if (!s || s.settled) return;
    const u = now - s.t0;
    while (s.cues.length && s.cues[0].at <= u) {
      const { at, set, cue, ms } = s.cues.shift();
      if (u - at < LATE_MS) this.#sound.play(set, cue, ms);
    }
    if (u < s.plan.end) return;
    if (s.stays) this.#settle();
    else this.#endScene();
    this.#next();
  }

  /** 過場這一刻的樣子；回傳 { moving: 還有沒有在動, effect: 這一格的方塊和光 } */
  #playScene(now) {
    const s = this.#scene;
    if (!s) return {};
    const u = s.settled ? s.plan.end : now - s.t0;
    if (u < 0) return { moving: true };
    const effect = s.play(u);
    if (s.settled) return { effect };
    if (s.full) {
      this.#film(s.film(u));
      const { squares, blend } = s.hide(u);
      this.#fade(squares, blend);
    }
    return { moving: true, effect };
  }

  /** 過場演完（或跳過）：棋子、鏡頭回到平常的樣子 */
  #endScene() {
    const s = this.#scene;
    this.#scene = this.#veil = null;
    s.finish?.();
    if (s.full) this.#giveBack();
    this.#show(this.#shown);
  }

  /** 結局演完：鏡頭還給玩家，棋子留在最後的樣子 */
  #settle() {
    this.#scene.settled = true;
    this.#giveBack();
  }

  /** 開始一段過場。拿走鏡頭的把音樂壓低：吃子、升變還聽得到一點，結局有自己的音樂 */
  #begin(scene) {
    this.#scene = scene;
    this.#moods.clear();
    if (scene.full) this.#sound.duck(scene.stays ? 0 : 0.35);
  }

  /** 鏡頭還給玩家，音樂也回來 */
  #giveBack() {
    this.#sound.duck(1);
    this.#setBars(0);
    this.#fade([], 0);
    this.#fit();
  }

  /** 沒有在演的時候，輪到下一個排著的：盤面（可能又開始一段過場），或結局 */
  #next() {
    while (this.#queue.length && !(this.#scene && !this.#scene.settled)) {
      const { finale, ...state } = this.#queue.shift();
      if (finale) this.#startFinale(finale);
      else if (this.#scene) this.#cut(state);
      else this.#show(state);
    }
  }

  /** 開新局、翻轉棋盤：正在演的、排著的全部不要了，直接換成新的盤面 */
  #cut(state) {
    this.#queue = [];
    this.#acts.clear();
    this.#hops.clear();
    this.#moods.clear();
    this.#cracks.clear();
    this.#later = [];
    for (const b of this.#bursts) this.#dropBurst(b);
    this.#bursts = [];
    this.#sound.stop();
    if (this.#scene) this.#endScene();
    this.#shown = null;   // 不要從舊的盤面跳過去
    this.#show(state);
  }

  /** 鏡頭：從玩家的視角（或 lead，上一段過場的鏡頭）往 eye、aim 移 blend 這麼多；bars 是黑邊，shake 震多大 */
  #film({ eye, aim, blend, bars = blend, shake = 0, lead = null }) {
    const base = lead ?? this.#home, cam = this.#camera, real = performance.now();
    const at = mix(base.eye, eye, blend), to = mix(base.aim, aim, blend);
    const wobble = [0.071, 0.093, 0.057].map((f, i) => Math.sin(real * f + i * 1.7) * shake);   // 震動用真的時間：慢動作時也是很快的抖
    cam.fov = lead ? CINE_FOV : FOV + (CINE_FOV - FOV) * blend;
    cam.updateProjectionMatrix();
    cam.position.set(at[0] + wobble[0], at[1] + wobble[1], at[2] + wobble[2]);
    cam.lookAt(to[0] + wobble[0] * 0.5, to[1] + wobble[1] * 0.5, to[2] + wobble[2] * 0.5);
    cam.updateMatrixWorld();
    this.#setBars(bars);
  }

  /** 鏡頭現在在哪個方位（從 +z 往 +x 轉幾弧度）：頭上的符號要正對鏡頭 */
  #azimuth() {
    const d = this.#camera.getWorldDirection(new this.#T.Vector3());
    return Math.atan2(-d.x, -d.z);
  }

  #meshAt(sq) {
    return this.#meshes.find(m => m.userData.sq === sq);
  }

  /**
   * 整隻棋子的姿勢：x、y、z 從平常站的地方挪幾格，ry 多轉幾弧度，lean 往哪歪（[x, z, 弧度]，以腳底為中心），sx、sy 縮放，
   * shut 閉眼；faced：不管朝哪都畫臉（鏡頭會繞到前面看時）
   */
  #poseMesh(mesh, { x = 0, y = 0, z = 0, ry = 0, lean = [0, 0, 0], sx = 1, sy = 1, shut = false }, faced = true) {
    const T = this.#T, { id, turn, at, y: own } = mesh.userData;
    mesh.position.set(at[0] + x, own + y, at[1] + z);
    mesh.quaternion.setFromAxisAngle(new T.Vector3(lean[1], 0, -lean[0]), lean[2]).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), turn + ry));
    mesh.scale.set(sx, sy, sx);
    mesh.geometry = this.#geometry(id, { shut, away: faced ? false : undefined });
  }

  /** 擋到鏡頭的棋子（squares 這幾格）變透明；blend 是變了多少，不在裡面的變回來。重畫過棋子也沒關係，每一格都重新找 */
  #fade(squares, blend) {
    const want = new Set(blend > 0 ? this.#meshes.filter(m => squares.includes(m.userData.sq) && !this.#hops.has(m.userData.sq)) : []);
    for (const [mesh, own] of this.#faded) {
      if (want.has(mesh)) continue;
      mesh.material.dispose();
      mesh.material = own;
      this.#faded.delete(mesh);
    }
    for (const mesh of want) {
      if (!this.#faded.has(mesh)) {
        this.#faded.set(mesh, mesh.material);
        mesh.material = mesh.material.clone();
        mesh.material.transparent = true;
      }
      mesh.material.opacity = 1 - (1 - SEE_THROUGH) * blend;
    }
  }

  /** 把這一格要畫的方塊（一份一份的 { cubes, glass, light }，沒有的是 undefined）全部擺上去 */
  #drawEffects(parts) {
    const T = this.#T, { solid, glass, light } = this.#effect;
    const o = new T.Object3D(), color = new T.Color(), all = parts.filter(Boolean);
    for (const [mesh, key] of [[solid, 'cubes'], [glass, 'glass']]) {
      const list = all.flatMap(part => part[key]).slice(0, CUBES);
      list.forEach(({ p, s, r, color: hex }, i) => {
        o.position.set(...p);
        o.scale.set(...s);
        o.rotation.set(...r);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
        mesh.setColorAt(i, color.setHex(hex));
      });
      mesh.count = list.length;
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    }
    const glow = all.find(part => part.light)?.light;
    light.intensity = (glow?.power ?? 0) * SPELL_LIGHT;
    if (!glow) return;
    light.position.set(...glow.at);
    light.color.setHex(glow.color);
  }

  /** 中了咒語的貓：繞著身體中間翻轉、縮放，染上咒語的光或燒焦 */
  #poseVictim({ move, plan, ghost, victimId, turn, face, victim }, u, { x, y, z, rx, ry, rz, s, glow, dark }) {
    const turned = ease(span(u, plan.turn[0], plan.turn[0] + plan.turn[1]));
    ghost.geometry = this.#geometry(victimId, { away: turned ? false : undefined });   // 轉過來就看得到臉了
    ghost.rotation.set(rx, turn + face * turned + ry, rz);
    ghost.scale.setScalar(s);
    const waist = new this.#T.Vector3(0, WAIST * s, 0).applyEuler(ghost.rotation);
    ghost.position.set(victim[0] + x - waist.x, y + WAIST - waist.y, victim[1] + z - waist.z);
    ghost.material.color.setScalar(1 - dark);
    ghost.material.emissive.setHex(SPELLS[move].light);
    ghost.material.emissiveIntensity = glow * 0.8;
  }

  #setBars(u) {
    for (const bar of this.#bars) bar.style.transform = `scaleY(${u})`;
  }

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

  /** 'wq' 這樣的代號 → 牠在那一隊的造型、調色盤、招式。centre 是要往左右挪幾個像素才會在格子中間（只拿幾層來畫時也用整隻的，部位才對得齊） */
  #piece(id) {
    return this.#teams[id[0]].pieces[id[1]];
  }

  /** 每種棋子的模型做一次就留著：放大、水平置中、腳底在 y = 0，顏色換成線性的。only：只要哪幾層；away：背對玩家（預設看是不是我方） */
  #geometry(id, { shut = false, only = null, away = id[0] === this.#shown?.orientation } = {}) {
    const faceless = away && id[1] === 'b' && !this.#inFront();
    const cacheKey = `${id}:${away ? 'away' : ''}:${faceless ? 'faceless' : ''}:${shut ? 'shut' : ''}:${only ?? ''}`;
    let g = this.#geometries.get(cacheKey);
    if (g) return g;
    const T = this.#T, { solid, palette, centre } = this.#piece(id), layers = only ? only.map(i => solid[i]) : solid;
    const seen = faceless ? hideFace(layers) : layers;
    const m = voxelMesh(shut ? closedEyes(seen) : seen, palette, away);
    g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(m.positions, 3));
    g.setAttribute('normal', new T.BufferAttribute(m.normals, 3));
    g.setAttribute('color', new T.BufferAttribute(m.colors.map(linear), 3));
    g.setIndex(new T.BufferAttribute(m.index, 1));
    g.translate(centre, 0, 0);
    g.scale(VOXEL, VOXEL, VOXEL);
    g.computeBoundingSphere();
    this.#geometries.set(cacheKey, g);
    return g;
  }

  /**
   * 跟上一次的盤面比（readMove），排好跳過去的動畫；吃子、升變開始播過場。
   * 開新局、接回存檔或翻轉了棋盤就直接換，不跳
   */
  #animate(prev, { cells, orientation, hearts, ids }) {
    const drop = this.#drop && performance.now() - this.#drop.time < 1000 ? this.#drop : null;
    this.#drop = null;
    if (!prev || prev.orientation !== orientation) return;
    const at = new Map(cells.map(c => [c.sq, [c.col - 3.5, c.row - 3.5]]));
    const change = readMove(prev.ids, ids), { moves, captured, promo, jump } = change, now = this.#now();
    const check = cells.some(c => c.cls.includes('check')), hurt = !!hearts && ['w', 'b'].some(c => prev.hearts?.[c] > hearts[c]);
    if (reducedMotion() || document.hidden) {   // 沒有動畫（分頁在背景時也不會重畫）：聲音馬上播
      if (!jump && (moves.length || promo)) this.#sound.step(change, { check, hurt });
      if (reducedMotion()) return;
    }
    // 拿起來又放回去：從放開的地方落回原來那格（還選著的話停在選取的高度）
    if (drop && sameIds(prev.ids, ids) && ids.has(drop.from)) {
      const y = cells.find(c => c.sq === drop.from).cls.includes('selected') ? PICKED : 0;
      this.#hops.set(drop.from, { from: [drop.at[0], LIFT, drop.at[1]], to: at.get(drop.from), y, t0: now, ms: DROP_MS, height: 0 });
    }
    if (jump || (!moves.length && !promo)) return;
    const steps = promo ? [[promo.from, promo.to, promo.pawn]] : moves;
    const filming = this.#cineOn && this.#home && !document.hidden;
    let land;   // 走的那隻什麼時候落地
    let heard = change;   // 落地時要播走子聲音的；過場有自己的音效
    if (filming && steps.length === 1 && captured.length) {
      this.#begin(this.#duel(steps[0], captured[0], promo, at, drop, orientation, now));
      land = now + this.#scene.plan.skip;
      heard = {};
    } else {
      const times = steps.map(step => this.#hop(step, at, drop, promo && filming && !this.#brief ? now + MORPH_START : now));
      land = Math.max(...times);
      for (const [sq, id] of captured) this.#burst(id, at.get(sq), land, facing(id, orientation));
      if (promo) {
        this.#veil = { sq: promo.to, id: promo.pawn };
        this.#begin(filming ? { t0: now, ...this.#morph(promo, at.get(promo.to), land - now, orientation) } : this.#swap(promo, at.get(promo.to), now, land));
        land = now + this.#scene.plan.skip;
        if (filming) heard = {};
      }
    }
    for (const color of ['w', 'b']) if (hearts && prev.hearts?.[color] > hearts[color]) this.#cracks.set(color, { at: land, done: false });
    if (!document.hidden) this.#later.push(...stepCues(heard, { check: check && !hurt }).map(([set, cue, ms]) => ({ at: land + ms, set, cue })));   // 心碎的聲音見 #stepHearts
  }

  /** 排好一隻跳過去（拖曳放下的從手指放開的地方落下去）；回傳什麼時候落地 */
  #hop([from, to, id], at, drop, t0) {
    const [fx, fz] = at.get(from), [tx, tz] = at.get(to);
    if (drop?.from === from) {
      this.#hops.set(to, { from: [drop.at[0], LIFT, drop.at[1]], to: [tx, tz], t0, ms: DROP_MS, height: 0 });
      return t0 + DROP_MS;
    }
    const dist = Math.hypot(tx - fx, tz - fz);
    this.#hops.set(to, { from: [fx, 0, fz], to: [tx, tz], t0, ms: hopMs(dist), height: hopHeight(dist, id[1]) });
    return t0 + hopMs(dist);
  }

  /** 玩家的視角在哪個方位（從 +z 往 +x 轉幾弧度） */
  #homeAngle() {
    const { eye, aim } = this.#home;
    return Math.atan2(eye[0] - aim[0], eye[2] - aim[2]);
  }

  /**
   * 吃子過場：攻擊方在原地（拖曳放下的就在放開的地方）施法，雙方先轉成面對面，被吃的貓中招、消失之後才跳過去；
   * 魔法、被吃的貓、鏡頭照 cine3d.js 的時間表。promo：吃子同時升變，落地之後接著變身
   */
  #duel([from, to, id], [victimSq, victimId], promo, at, drop, orientation, t0) {
    const type = id[1], { move } = this.#piece(id), brief = this.#brief;
    const origin = drop?.from === from ? drop.at : at.get(from), land = at.get(to), victim = at.get(victimSq);
    const dist = Math.hypot(land[0] - origin[0], land[1] - origin[1]), aim = Math.hypot(victim[0] - origin[0], victim[1] - origin[1]);
    const plan = cinePlan({ windup: ATTACK_MS[type], fly: flyMs(move, aim), react: SPELLS[move].react, hop: hopMs(dist), clash: !brief && type === victimId[1], brief });
    if (promo) plan.back = Infinity;   // 鏡頭先不要飛回去，等變身演完
    // 施法：#show 接著做出 to 那格的貓時會接上（#startAct）
    this.#acts.set(to, { id, t0: t0 + plan.windup, ms: plan.act + plan.push - plan.cast, pose: (t, ms) => castPose(type, plan, plan.windup + ms), away: false });
    const home = facing(id, orientation), turn = facing(victimId, orientation), face = turnTo(victimId[1], turn, victim, origin);
    this.#hops.set(to, {
      from: [origin[0], 0, origin[1]], to: land, t0: t0 + plan.hop, ms: plan.land - plan.hop, height: hopHeight(dist, type),
      path: plan.clash && (now => clashAt(plan, now - t0, origin, victim).a),
      turn: { id, home, by: turnTo(type, home, origin, victim), t0: t0 + plan.turn[0], ms: plan.turn[1] },
    });
    // 碎片從牠最後的位置飛出來
    const end = victimPose(move, plan, plan.fall, origin, victim);
    const ghost = this.#burst(victimId, victim, t0 + plan.fall, turn + face, { shift: [end.x, end.y, end.z], size: end.s, ...SPELLS[move].shards });
    ghost.material = this.#material.clone();   // 要自己發光、變黑，不能跟別隻共用
    ghost.rotation.order = 'XZY';
    ghost.rotation.y = turn;   // 過場開始前還是原本的方向
    const others = this.#others(at, to);
    const { view, hide } = pickView(origin, victim, others, !!plan.clash);
    const cast = plan.clash ? [
      { at: plan.cast, set: move, cue: 'cast', ms: plan.clash[0] - plan.cast }, { at: plan.clash[0], set: 'clash', cue: 'meet' },
      { at: plan.clash[0], set: 'clash', cue: 'strain', ms: plan.push - plan.clash[0] }, { at: plan.push, set: 'clash', cue: 'push', ms: plan.impact - plan.push },
    ] : [{ at: plan.cast, set: move, cue: 'cast', ms: plan.impact - plan.cast }];
    const scene = {
      t0, plan, full: !brief,
      cues: [
        { at: plan.windup, set: move, cue: 'charge', ms: plan.cast - plan.windup }, ...cast,
        ...hitTimes(move, plan).map(t => ({ at: t, set: move, cue: 'hit' })),   // 連打的招式每一下都有聲音
        { at: plan.fall, set: move, cue: 'vanish' }, { at: plan.land, set: 'game', cue: 'land' },
      ],
      play: u => {
        this.#poseVictim({ move, plan, ghost, victimId, turn, face, victim }, u, victimPose(move, plan, u, origin, victim));
        return spellAt(move, plan, u, origin, victim);
      },
      film: u => ({ ...cineAt(plan, u), ...duelShot(plan, u, origin, victim, view) }),
      // 對轟時在空中，打中的時候才會被擋到
      hide: u => ({ squares: brief ? [] : hide, blend: cineAt(plan, u).blend * (plan.clash ? smooth(span(u, plan.push, plan.impact)) : 1) }),
    };
    if (!promo) return scene;

    this.#veil = { sq: to, id };
    const cut = plan.land + MORPH_PAUSE, next = this.#morph(promo, land, 0, orientation, duelShot(plan, plan.end, origin, victim, view));
    const pick = key => u => (u < cut ? scene[key](u) : next[key](u - cut));
    return {
      t0, full: !brief, plan: { ...plan, end: cut + next.plan.end, skip: cut + next.plan.skip },
      cues: [...scene.cues, ...next.cues.map(c => ({ ...c, at: c.at + cut }))],
      play: pick('play'), film: pick('film'), hide: pick('hide'), finish: next.finish,
    };
  }

  /** sq 以外的棋子站在哪：[{ sq, at: [x, z] }]，挑鏡頭用 */
  #others(at, sq) {
    return [...this.#shown.ids.keys()].filter(s => s !== sq).map(s => ({ sq: s, at: at.get(s) }));
  }

  /** 升變：to 那格的兵飄起來變成 id。hop：兵多久之後落在格子上；lead：接在吃子後面時，上一段的鏡頭 */
  #morph({ to, id }, place, hop, orientation, lead = null) {
    const brief = this.#brief, plan = morphPlan({ hop, brief }), turn = facing(id, orientation);
    const at = new Map(this.#cells.map(c => [c.sq, [c.col - 3.5, c.row - 3.5]]));
    const view = pickOrbit(place, { face: turn + (id[1] === 'b' ? Math.PI / 2 : 0), home: this.#homeAngle(), others: this.#others(at, to), shot: MORPH_SHOT });
    const glowing = this.#material.clone();
    glowing.emissive.setHex(0xfff0b8);
    const blend = u => (u < plan.back ? smooth(span(u, 0, CINE_IN)) : 1 - smooth(span(u, plan.back, plan.end)));
    return {
      plan, full: !brief,
      cues: [{ at: plan.rise, set: 'morph', cue: 'rise', ms: plan.swap - plan.rise }, { at: plan.swap, set: 'morph', cue: 'swap' }, { at: plan.down, set: 'game', cue: 'land' }],
      play: u => {
        const mesh = this.#meshAt(to), pose = morphPose(plan, u);
        if (mesh && u >= plan.rise) {
          if (pose.after && this.#veil) {
            this.#veil = null;
            Object.assign(mesh.userData, { id, turn });
          }
          this.#poseMesh(mesh, { y: pose.y, ry: pose.ry, sx: pose.s, sy: pose.s });
          glowing.emissiveIntensity = pose.glow * 1.1;
          mesh.material = glowing;
        }
        return morphAt(plan, u, place, SPELLS[this.#piece(id).move].colors);
      },
      film: u => ({
        ...orbit(place, view.angle + 0.35 * (span(u, 0, plan.end) - 0.5), { ...MORPH_SHOT, high: view.high }),
        blend: blend(u), bars: lead && u < plan.back ? 1 : blend(u), lead: u < plan.back ? lead : null,
      }),
      hide: u => ({ squares: brief ? [] : view.hide, blend: blend(u) }),
      finish: () => glowing.dispose(),
    };
  }

  /** 關掉過場時的升變：兵跳過去，落地的瞬間換成新的棋子 */
  #swap({ id }, place, now, land) {
    const plan = { end: land - now, skip: land - now };
    return { t0: now, plan, full: false, cues: [], play: () => null, finish: () => this.#puff([place[0], 0.4, place[1]], SPELLS[this.#piece(id).move].colors, 24, now + plan.end) };
  }

  /** 開始演結局：等最後一隻落地、最後一顆心碎完。過場關掉的話不演 */
  #startFinale(result) {
    if (!this.#cineOn) return;
    if (this.#scene) this.#endScene();
    if (this.#moods.size) {
      this.#moods.clear();
      this.#show(this.#shown);
    }
    const cats = this.#meshes.map(m => ({ ...m.userData }));
    if (cats.filter(c => c.id[1] === 'k').length !== 2) return;
    const script = stageFinale(result, cats, this.#homeAngle()), { plan, king } = script, now = this.#now();
    const t0 = FINALE_WAIT + Math.max(now, ...[...this.#hops.values()].map(h => h.t0 + h.ms), ...[...this.#cracks.values()].map(c => c.at + CRACK_MS));
    if (king) {
      this.#stopAct(king.sq);
      this.#meshAt(king.sq).material = this.#material;
      this.#startAct(king.sq, { id: king.id, t0, ms: Infinity, pose: (t, ms) => kingPose(script, within(ms, [0, plan.end])), away: false }, this.#meshAt(king.sq));
    }
    const crown = king && this.#looseCrown(king.id);
    this.#begin({
      t0, plan, full: true, stays: true, cues: finaleCues(script.kind).map(c => ({ ...c, set: script.kind })),
      play: u => {
        cats.forEach((cat, i) => {
          const mesh = this.#meshAt(cat.sq);
          if (mesh) this.#poseMesh(mesh, catPose(script, u, cat, i));
        });
        crown?.pose(crownAt(script, u));
        return finaleAt(script, u, this.#azimuth());
      },
      film: u => finaleShot(script, u),
      hide: u => ({ squares: script.hide, blend: finaleShot(script, u).blend * (plan.wide ? 1 - smooth(span(u, plan.wide, plan.wide + 600)) : 1) }),
      finish: () => {
        crown?.remove();
        if (king) this.#acts.delete(king.sq);
      },
    });
  }

  /** 離開國王頭上的皇冠：pose(crownAt 的結果，null 是還戴在頭上)、remove() */
  #looseCrown(id) {
    const T = this.#T, group = new T.Group(), part = new T.Mesh(this.#geometry(id, { only: this.#piece(id).parts.crown }), this.#material);
    part.position.set(-(0.5 + this.#piece(id).centre) * VOXEL, -CROWN_ON, 0);   // 繞著皇冠的中心轉
    part.castShadow = part.receiveShadow = true;
    group.add(part);
    this.#effects.add(group);
    const turn = (x, y, z, a) => new T.Quaternion().setFromAxisAngle(new T.Vector3(x, y, z), a);
    return {
      pose: c => {
        group.visible = !!c;
        if (!c) return;
        group.position.set(...c.p);
        group.quaternion.copy(turn(0, 1, 0, c.heading)).multiply(turn(1, 0, 0, c.tilt)).multiply(turn(0, 1, 0, c.roll));
      },
      remove: () => this.#effects.remove(group),
    };
  }

  /** 表情：那一方的貓一起做動作，國王頭上冒符號；回傳要畫的方塊，沒有在做是空的 */
  #stepMoods(now, face) {
    const effects = [];
    for (const [color, { emote, t0 }] of this.#moods) {
      const ms = now - t0;
      this.#meshes.forEach((mesh, i) => {
        const { sq, id } = mesh.userData;
        if (id[0] !== color) return;
        if (id[1] === 'k') effects.push(moodAt(emote, ms, [mesh.position.x, 1.28, mesh.position.z], face, this.#shown.hearts ? 0.42 : 0));
        if (this.#hops.has(sq) || this.#acts.has(sq)) return;
        const { x, y, ry, rz, sx, sy, shut } = moodPose(emote, ms, i), right = [Math.cos(face), -Math.sin(face)];
        this.#poseMesh(mesh, { x: right[0] * x, z: right[1] * x, y, ry, lean: [-right[0], -right[1], rz], sx, sy, shut }, false);
      });
    }
    return effects;
  }

  /** 三滴血：國王頭上的心；被將軍的那一步落地時碎一顆，國王痛得縮一下 */
  #stepHearts(now, face) {
    const hearts = this.#shown?.hearts, over = this.#scene?.stays && now >= this.#scene.t0;   // 結局開始就收起來
    if (!hearts || over) return {};
    const { cubes, glass, add } = bag(CUBES);
    for (const color of ['w', 'b']) {
      const king = [...this.#meshes, this.#dragMesh].find(m => m?.userData.id === `${color}k`), crack = this.#cracks.get(color);
      if (!king) continue;
      const since = crack ? now - crack.at : -1;
      if (crack && since >= 0 && !crack.done) {
        crack.done = true;
        this.#sound.play('heart', 'crack');
        const { sq, id } = king.userData;
        if (king !== this.#dragMesh && !this.#acts.has(sq)) this.#startAct(sq, { id, t0: now, ms: HURT_MS, pose: t => hurtPose('k', t) }, king);
      }
      if (since >= CRACK_MS) this.#cracks.delete(color);
      const { x, y, z } = king.position;
      heartsAt(add, [x, y + HEARTS_Y, z], hearts[color] + (crack && since < 0 ? 1 : 0), HEARTS, face, since >= 0 ? since : null);
    }
    return { moving: this.#cracks.size > 0, effect: { cubes, glass } };
  }

  /** 把跳到一半的棋子擺到現在的位置，落地後壓扁一下再彈回來；回傳還有沒有在動的 */
  #stepHops(now) {
    for (const [sq, h] of this.#hops) {
      const t = span(now, h.t0, h.t0 + h.ms), e = ease(t), m = h.mesh;
      const from = h.path ? h.path(Math.min(now, h.t0)) : h.from;
      m?.position.set(
        from[0] + (h.to[0] - from[0]) * e,
        from[1] * (1 - e) + (h.y ?? 0) * e + h.height * 4 * t * (1 - t),
        from[2] + (h.to[1] - from[2]) * e,
      );
      if (m && h.turn) {
        const turned = ease(span(now, h.turn.t0, h.turn.t0 + h.turn.ms)) * (1 - e);   // 跳過去的時候轉回來
        m.rotation.y = h.turn.home + h.turn.by * turned;
        m.geometry = this.#geometry(h.turn.id, { away: turned ? false : undefined });
      }
      const u = (now - h.t0 - h.ms) / SQUASH_MS;   // 落地之後過了多久（0 到 1）
      const squash = u > 0 && u < 1 ? Math.sin(Math.PI * u) * SQUASH : 0;
      m?.scale.set(1 + squash * 0.6, 1 - squash, 1 + squash * 0.6);
      if (u >= 1) this.#hops.delete(sq);
    }
    return this.#hops.size > 0;
  }

  /**
   * 被吃掉的貓：先照原樣站著，到 at 的時候碎成小方塊往外飛、掉到棋盤上彈一下、縮小不見。回傳站著的那隻。
   * 中了咒語的：shift 碎的時候挪了幾格、size 縮成多大、color 和 mix 碎片往哪個顏色偏多少
   */
  #burst(id, [x, z], at, turn, { shift = [0, 0, 0], size = 1, color = 0, mix = 0 } = {}) {
    const T = this.#T;
    const ghost = new T.Mesh(this.#geometry(id), this.#material);
    ghost.position.set(x, 0, z);
    ghost.rotation.y = turn;
    ghost.castShadow = true;
    this.#effects.add(ghost);
    const { solid, palette, centre: dx } = this.#piece(id), cos = Math.cos(turn), sin = Math.sin(turn);
    const pts = voxelPoints(solid, palette, SHARDS);
    const tint = [color >> 16, (color >> 8) & 255, color & 255].map(v => v / 255);
    const parts = pts.map(([px, py, pz, own]) => {
      const lx = (px + dx) * VOXEL * size, lz = pz * VOXEL * size;
      const out = [lx * cos + lz * sin, lz * cos - lx * sin];
      const p = [x + shift[0] + out[0], shift[1] + py * VOXEL * size + WAIST * (1 - size), z + shift[2] + out[1]];
      const rgb = own.map((v, i) => v + (tint[i] - v) * mix);
      const len = Math.hypot(...out) || 1;
      const speed = 1.2 + Math.random() * 1.8;
      return { rgb, p, v: [(out[0] / len) * speed + (Math.random() - 0.5), 2 + Math.random() * 3, (out[1] / len) * speed + (Math.random() - 0.5)], spin: Math.random() * 10 };
    });
    this.#scatter(parts, VOXEL * 2.2, at, ghost);
    return ghost;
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

  /** 噴一把 colors（0xrrggbb）顏色的小方塊 */
  #puff(p, colors, n, at) {
    this.#scatter(Array.from({ length: n }, (_, i) => {
      const a = Math.random() * Math.PI * 2, speed = 0.6 + Math.random(), c = colors[i % colors.length];
      return { rgb: [c >> 16, (c >> 8) & 255, c & 255].map(v => v / 255), p, v: [Math.cos(a) * speed, 2 + Math.random() * 1.5, Math.sin(a) * speed], spin: Math.random() * 10 };
    }), VOXEL * 1.6, at);
  }

  /** 收掉一把碎片（和牠碎掉之前站著的那隻） */
  #dropBurst({ ghost, shards }) {
    if (ghost) this.#effects.remove(ghost);
    if (ghost && ghost.material !== this.#material) ghost.material.dispose();
    this.#effects.remove(shards);
    shards.dispose();
    shards.geometry.dispose();
    shards.material.dispose();
  }

  /** 把棋子換成拆開的部位，記在 act 裡（act.id 要先有） */
  #split(act, mesh) {
    const T = this.#T, { parts, centre: dx } = this.#piece(act.id);
    const body = new T.Group();
    act.parts = Object.entries(ACT_PARTS[act.id[1]]).map(([name, { pivot: [px, py] }]) => {
      const geometry = [false, true].map(shut => this.#geometry(act.id, { shut, only: parts[name], away: act.away }));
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
    this.#poseAct(act, this.#now());
  }

  /** 動作做完（或不做了）：換回本尊 */
  #stopAct(sq) {
    const act = this.#acts.get(sq);
    if (!act) return;
    act.mesh?.remove(act.body);
    act.mesh?.layers.set(0);
    this.#acts.delete(sq);
  }

  /** 開始（或重畫之後接著）被拿著的動畫 */
  #hold(held, mesh) {
    const now = this.#now(), { x, z } = mesh.position;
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
    const ms = now - act.t0, t = within(ms / act.ms, [0, 1]);
    this.#applyPose(act, act.pose(t, ms));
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
      joint.visible = pose.parts[name].sx > 0;   // 皇冠掉了
      part.geometry = geometry[Number(pose.shut)];
    }
  }

  /** 動作往前走一格，時間到就撒碎片、做完換回本尊；回傳還有沒有在動的（結局的國王一直留著，由過場決定） */
  #stepActs(now) {
    for (const [sq, act] of this.#acts) {
      const t = this.#poseAct(act, now);
      while (act.bits?.length && act.bits[0].at <= t) this.#sprinkle(act, act.bits.shift(), now);
      if (t >= 1) this.#stopAct(sq);
    }
    return [...this.#acts.values()].some(act => act.ms !== Infinity);
  }

  #sprinkle({ id, mesh }, { from: [x, y], n, colors }, now) {
    const { palette, centre: dx } = this.#piece(id);
    mesh.updateMatrixWorld();
    const p = mesh.localToWorld(new this.#T.Vector3((x + dx) * VOXEL, y * VOXEL, 2 * VOXEL)).toArray();
    const parts = Array.from({ length: n }, (_, i) => {
      const a = Math.random() * Math.PI * 2, speed = 0.4 + Math.random() * 0.8;
      return {
        rgb: hexToRgb(palette[colors[i % colors.length]]),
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
        this.#dropBurst(b);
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
      if (!document.hidden && !reducedMotion() && idle.length && !this.#scene && !this.#moods.size) {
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
    cam.fov = FOV;   // 過場會改視角，算玩家的視角時換回來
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
    const target = [sx * tz + pan[0], 0, sz * tz + pan[1]];
    aim(this.#distance, target[0], target[2]);
    this.#home = { eye: cam.position.toArray(), aim: target };
  }

  #request() {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      const now = this.#now();
      this.#advance(now);                    // 可能換成下一段，棋子重新擺過，所以要最先
      const hopping = this.#stepHops(now);
      const holding = this.#stepHeld(now);
      const acting = this.#stepActs(now);    // 先做動作再算碎片：這一格剛撒的才畫得到
      const scene = this.#playScene(now);    // 過場的姿勢蓋過平常的
      const face = this.#azimuth(), moods = this.#stepMoods(now, face), hearts = this.#stepHearts(now, face);
      const moving = this.#stepBursts(now) || hopping || acting || holding || scene.moving || moods.length > 0 || hearts.moving || this.#later.length > 0;
      this.#drawEffects([scene.effect, hearts.effect, ...moods]);
      this.#renderer.render(this.#world, this.#camera);
      if (moving) this.#request();
    });
  }
}
