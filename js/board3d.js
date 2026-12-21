// 3D 棋盤：用 three.js 畫棋盤和方塊貓（模型由 voxel.js 從 pieces/cats.js 長出來）。
// 只負責「畫」和「點到哪一格」：選子、走子、拖曳、鍵盤、升變選單都還是 board.js 在管，
// 由 board.setView(這個物件) 掛上去，board.js 每次重畫時呼叫 draw()。
// 2D 的格子還在（透明、疊在畫布上面），滑鼠、觸控、鍵盤、報讀照舊；它說是哪一格時用 squareAt() 問這裡。
//
// 相機固定在下方那一方的後面，跟 2D 一樣：翻轉棋盤只是把棋子換位置，貓永遠面向右邊。
// 不是一直重畫：盤面、拖曳、大小變了才畫一張（requestAnimationFrame），手機比較省電。
// three.js 很大（gzip 約 190 KB），切到 3D 才用 loadThree() 下載。
import { PIECES, PALETTES } from '../pieces/cats.js';
import { voxelMesh } from './voxel.js';

/** 一個像素多大（一格是 1）：最寬的主教、騎士 26 個像素，比一格寬一點點（貓尾巴、貓抓柱會伸出去一點） */
const VOXEL = 1 / 24;
/** 拖曳中的棋子抬多高、選起來的棋子抬多高 */
const LIFT = 0.35;
const PICKED = 0.08;
/** 棋盤貼圖的大小（像素） */
const TEX = 1024;
/** 相機從水平往上幾度 */
const ELEVATION = 42;
const RIM = '#6f5fae';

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
  #cells = [];
  #frame = 0;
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

    this.#camera = new T.PerspectiveCamera(32, 1, 0.1, 100);
    this.#raycaster = new T.Raycaster();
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

    this.#grid?.addEventListener('focus', this.#onFocus);
    this.#grid?.addEventListener('blur', this.#onFocus);
    this.#observer = new ResizeObserver(() => this.#resize());
    this.#observer.observe(wrap);
    this.#resize();
  }

  /* ─── board.js 呼叫的 ─── */

  /** cells：每一格 { sq, row, col, piece, cls }（row 0 是畫面最上面那排，cls 跟 2D 格子的 class 一樣） */
  draw({ cells }) {
    this.#cells = cells;
    this.#paint(cells);
    this.#group.clear();
    this.#meshes = [];
    this.#dragMesh = null;
    for (const { sq, row, col, piece, cls } of cells) {
      if (!piece) continue;
      const material = cls.includes('check') ? this.#checkMaterial : this.#material;
      const mesh = new this.#T.Mesh(this.#geometry(piece.color + piece.type), material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.sq = sq;
      mesh.position.set(col - 3.5, cls.includes('selected') ? PICKED : 0, row - 3.5);
      if (cls.includes('ghost')) {
        this.#dragMesh = mesh;
        this.#place();
      } else {
        this.#meshes.push(mesh);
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
      this.#dragAt = null;
      return;
    }
    if (this.#pointer(x, y)) {
      const p = this.#raycaster.ray.intersectPlane(this.#floor, new this.#T.Vector3());
      if (p) this.#dragAt = [Math.max(-4.2, Math.min(4.2, p.x)), Math.max(-4.2, Math.min(4.2, p.z))];
    }
    this.#place();
    this.#request();
  }

  dispose() {
    cancelAnimationFrame(this.#frame);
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

  /** 每種棋子的模型做一次就留著：放大、水平置中、腳底在 y = 0，顏色換成線性的 */
  #geometry(id) {
    let g = this.#geometries.get(id);
    if (g) return g;
    const T = this.#T;
    const m = voxelMesh(PIECES[id[1]], PALETTES[id[0]]);
    g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(m.positions, 3));
    g.setAttribute('normal', new T.BufferAttribute(m.normals, 3));
    g.setAttribute('color', new T.BufferAttribute(m.colors.map(linear), 3));
    g.setIndex(new T.BufferAttribute(m.index, 1));
    g.translate(-Math.round((m.bounds.minX + m.bounds.maxX) / 2), 0, 0);
    g.scale(VOXEL, VOXEL, VOXEL);
    g.computeBoundingSphere();
    this.#geometries.set(id, g);
    return g;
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
   * 擺相機：從下方那一方後面、往上 ELEVATION 度看過去，
   * 找最近、又剛好看得到整個底座和最遠那排高高的國王的距離，上下置中
   */
  #fit() {
    const T = this.#T, cam = this.#camera;
    const a = (ELEVATION * Math.PI) / 180;
    const pts = [];
    for (const x of [-4.35, 4.35]) {
      for (const z of [-4.35, 4.35]) pts.push(new T.Vector3(x, 0, z), new T.Vector3(x, -0.41, z));
      pts.push(new T.Vector3(x * 0.9, 1.25, -3.5), new T.Vector3(x * 0.9, 1.25, 3.5));
    }
    const project = (d, tz) => {
      cam.position.set(0, Math.sin(a) * d, tz + Math.cos(a) * d);
      cam.lookAt(0, 0, tz);
      cam.updateMatrixWorld();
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
      let lo = 5, hi = 60;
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
    project(d, tz);
    cam.updateProjectionMatrix();
  }

  #request() {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#renderer.render(this.#scene, this.#camera);
    });
  }
}
