import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CLEAR_TIME, HEIGHT, SHAPES, SIZE } from './game';
import type { Axis, Dir, Game, Vec } from './game';
import { ACTIVE_COLOR, LAYER_COLORS } from './palette';

const HALF = SIZE / 2;
const PARTICLES = 900;
const QUARTER = Math.PI / 2;
// 預設稍微偏一點角度，才看得到兩面井壁
const DEFAULT_YAW = 0.42;
const DEFAULT_PITCH = 0.62;
const TOP = QUARTER - 0.001;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** fill 是半透明時面相對於邊框的濃度 */
function cubeMaterial(alpha: number, extra: THREE.ShaderMaterialParameters = {}, fill = 0.22) {
  return new THREE.ShaderMaterial({
    uniforms: { alpha: { value: alpha }, fill: { value: fill } },
    vertexShader: `
      varying vec2 vUv; varying vec3 vColor; varying float vShade;
      void main() {
        vUv = uv;
        vColor = instanceColor;
        vShade = abs(normal.y) > .5 ? 1. : (abs(normal.x) > .5 ? .62 : .42);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform float alpha; uniform float fill; varying vec2 vUv; varying vec3 vColor; varying float vShade;
      void main() {
        // 面幾乎側對鏡頭時，反鋸齒會讓 vUv 超出 0~1；不夾住的話 halo 的 exp 會爆成極亮的閃光
        vec2 p = clamp(vUv, 0., 1.);
        vec2 d = min(p, 1. - p);
        float e = min(d.x, d.y);
        float w = clamp(fwidth(e), .0001, .5);
        float edge = 1. - smoothstep(.045 - w, .045 + w, e);
        float halo = exp(-e * 11.) * .35;
        vec3 body = vColor * vShade * (.5 + halo);
        vec3 rim = mix(vColor, vec3(1.), .18) * 1.15;
        float a = alpha >= 1. ? 1. : alpha * mix(fill, 1., edge);
        gl_FragColor = vec4(mix(body, rim, edge), a);
      }`,
    ...extra,
  });
}

function instanced(geometry: THREE.BufferGeometry, material: THREE.Material, max: number) {
  const mesh = new THREE.InstancedMesh(geometry, material, max);
  mesh.setColorAt(0, new THREE.Color());
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

interface Particle { p: THREE.Vector3; v: THREE.Vector3; life: number; color: THREE.Color }

export class View {
  topDown = false;
  /** 觸控版面中被面板與按鈕占用的邊界（像素）；null 表示桌面版面 */
  private insets: { top: number; right: number; bottom: number; left: number } | null = null;
  dragging = false;
  private yawGoal = DEFAULT_YAW;
  private pitchGoal = DEFAULT_PITCH;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
  private settled: THREE.InstancedMesh;
  private active: THREE.InstancedMesh;
  private ghost: THREE.InstancedMesh;
  private ghostFront: THREE.InstancedMesh;
  private shadows: THREE.InstancedMesh;
  private walls: { group: THREE.Group; nx: number; nz: number }[] = [];
  private flashes: THREE.InstancedMesh;
  private pointGeometry = new THREE.BufferGeometry();
  private particles: Particle[] = [];
  private colors = LAYER_COLORS.map((c) => new THREE.Color(c));
  private junk = new THREE.Color('#5d6880');
  private white = new THREE.Color(ACTIVE_COLOR);
  private yaw = DEFAULT_YAW;
  private pitch = DEFAULT_PITCH;
  // 移動與旋轉的補間：從舊姿勢平滑回到實際位置
  private slide = new THREE.Vector3();
  private spin = new THREE.Quaternion();
  private center = new THREE.Vector3();
  private lastPiece: unknown = null;
  private lockFlash = 0;
  private lockCells = new Set<string>();

  private canvas: HTMLCanvasElement;
  private mini: boolean;

  /** mini 用於對手的小畫面：依畫布大小繪製，並省略光暈 */
  constructor(canvas: HTMLCanvasElement, mini = false) {
    this.canvas = canvas;
    this.mini = mini;
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.scene.background = new THREE.Color('#04050d');
    this.scene.fog = new THREE.Fog('#04050d', 26, 62);
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.38, 0.45, 0.5);
    if (!mini) this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    const cube = new THREE.BoxGeometry(0.95, 0.95, 0.95);
    const total = SIZE * SIZE * HEIGHT;
    this.settled = instanced(cube, cubeMaterial(1), total);
    this.active = instanced(cube, cubeMaterial(1, { transparent: true }), 4);
    this.active.renderOrder = 5;
    const see = { transparent: true, depthWrite: false };
    this.ghost = instanced(cube, cubeMaterial(0.1, { ...see, depthTest: false }, 0.03), 4);
    this.ghostFront = instanced(cube, cubeMaterial(0.3, see, 0.03), 4);
    this.ghost.renderOrder = 2;
    this.ghostFront.renderOrder = 3;
    this.shadows = instanced(
      new THREE.PlaneGeometry(0.94, 0.94),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, fog: false }),
      24,
    );
    this.flashes = instanced(
      new THREE.BoxGeometry(SIZE, 1, SIZE),
      new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
      4,
    );
    this.flashes.renderOrder = 4;
    this.scene.add(this.settled, this.active, this.ghost, this.ghostFront, this.shadows, this.flashes);
    this.buildWell();

    this.pointGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3));
    this.pointGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3));
    const points = new THREE.Points(this.pointGeometry, new THREE.PointsMaterial({
      size: 0.16, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    points.frustumCulled = false;
    this.scene.add(points);

    if (mini) new ResizeObserver(() => this.resize()).observe(canvas);
    else addEventListener('resize', () => this.resize());
    this.resize();
  }

  private buildWell() {
    const lines = (points: number[], colors: number[], opacity: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity, fog: false }));
    };
    const base = new THREE.Color('#2b5fa8');
    const push = (p: number[], c: number[], a: number[], b: number[], color: THREE.Color) => {
      p.push(...a, ...b);
      c.push(color.r, color.g, color.b, color.r, color.g, color.b);
    };
    for (const [nx, nz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const p: number[] = [], c: number[] = [];
      const at = (s: number, y: number) => (nx ? [nx * HALF, y, s] : [s, y, nz * HALF]);
      for (let i = 0; i <= SIZE; i++) push(p, c, at(i - HALF, 0), at(i - HALF, HEIGHT), base);
      for (let y = 1; y <= HEIGHT; y++) push(p, c, at(-HALF, y), at(HALF, y), this.colors[y - 1]);
      const group = new THREE.Group();
      group.add(lines(p, c, 0.5));
      this.scene.add(group);
      this.walls.push({ group, nx, nz });
    }
    const p: number[] = [], c: number[] = [];
    for (let i = 0; i <= SIZE; i++) {
      push(p, c, [i - HALF, 0, -HALF], [i - HALF, 0, HALF], this.colors[0]);
      push(p, c, [-HALF, 0, i - HALF], [HALF, 0, i - HALF], this.colors[0]);
    }
    this.scene.add(lines(p, c, 0.8));
    // 井口外框，四面都看得到
    const r: number[] = [], rc: number[] = [];
    const corners = [[-HALF, -HALF], [HALF, -HALF], [HALF, HALF], [-HALF, HALF]];
    corners.forEach(([x, z], i) => {
      const [x2, z2] = corners[(i + 1) % 4];
      push(r, rc, [x, HEIGHT, z], [x2, HEIGHT, z2], this.colors[0]);
      push(r, rc, [x, 0, z], [x, HEIGHT, z], base);
    });
    this.scene.add(lines(r, rc, 0.55));
    const floor = new THREE.GridHelper(120, 60, '#3a1d6e', '#1c1746');
    floor.position.y = -2.5;
    this.scene.add(floor);
  }

  setInsets(insets: View['insets']) {
    this.insets = insets;
    this.resize();
  }

  resize() {
    const w = this.mini ? this.canvas.clientWidth : innerWidth;
    const h = this.mini ? this.canvas.clientHeight : innerHeight;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio, this.insets ? 1.5 : 2);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    // 把井移到沒被按鈕遮住的區域中央
    const i = this.insets;
    if (i) this.camera.setViewOffset(w, h, (i.right - i.left) / 2, (i.bottom - i.top) / 2, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /** 目前視角最接近第幾個 90°，方向鍵與翻轉以此為準 */
  get turn(): number {
    return Math.round(this.yawGoal / QUARTER);
  }

  quarterTurn(dir: 1 | -1) {
    this.yawGoal += dir * QUARTER;
  }

  /** 滑鼠拖曳（像素）；從俯視開始拖曳時，會從目前角度接續 */
  drag(dx: number, dy: number) {
    if (this.topDown) {
      this.yawGoal = this.turn * QUARTER;
      this.pitchGoal = TOP;
      this.topDown = false;
    }
    this.yawGoal -= dx * 0.007;
    this.pitchGoal = THREE.MathUtils.clamp(this.pitchGoal + dy * 0.006, 0.08, TOP);
  }

  resetView() {
    this.yawGoal = this.turn * QUARTER + DEFAULT_YAW;
    this.pitchGoal = DEFAULT_PITCH;
    this.topDown = false;
  }

  clearEffects() {
    this.particles = [];
  }

  private pieceCenter(game: Game) {
    const p = game.piece!;
    const half = SHAPES[p.type].box / 2;
    return new THREE.Vector3(p.pos[0] + half - HALF, p.pos[1] + half, p.pos[2] + half - HALF);
  }

  /** 旋轉成功後呼叫，讓畫面從旋轉前的姿勢轉過來 */
  spun(axis: Axis, dir: Dir) {
    const v = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
    this.spin.multiply(new THREE.Quaternion().setFromAxisAngle(v, (-dir * Math.PI) / 2));
  }

  locked(cells: Vec[]) {
    this.lockFlash = 1;
    this.lockCells = new Set(cells.map((c) => c.join()));
  }

  burst(layers: number[]) {
    const each = Math.min(calm ? 2 : 9, Math.floor(PARTICLES / (layers.length * SIZE * SIZE)));
    for (const y of layers) for (let x = 0; x < SIZE; x++) for (let z = 0; z < SIZE; z++) for (let i = 0; i < each; i++) {
      const p = new THREE.Vector3(x + Math.random() - HALF, y + Math.random(), z + Math.random() - HALF);
      const v = new THREE.Vector3(p.x, 0, p.z).multiplyScalar(1.6 + Math.random() * 2);
      v.y = 1 + Math.random() * 5;
      this.particles.push({ p, v, life: 0.6 + Math.random() * 0.7, color: this.colors[y] });
    }
    this.particles.splice(0, Math.max(0, this.particles.length - PARTICLES));
  }

  render(game: Game, dt: number) {
    const m = new THREE.Matrix4();
    const ease = 1 - Math.exp(-dt * 24);
    this.drawSettled(game, m, dt);
    this.drawPiece(game, m, ease);

    // 粒子
    const pos = this.pointGeometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.pointGeometry.getAttribute('color') as THREE.BufferAttribute;
    this.particles = this.particles.filter((q) => (q.life -= dt) > 0);
    this.particles.forEach((q, i) => {
      q.v.y -= 9 * dt;
      q.p.addScaledVector(q.v, dt);
      const k = Math.min(1, q.life * 2);
      pos.setXYZ(i, q.p.x, q.p.y, q.p.z);
      col.setXYZ(i, q.color.r * k, q.color.g * k, q.color.b * k);
    });
    this.pointGeometry.setDrawRange(0, this.particles.length);
    pos.needsUpdate = col.needsUpdate = true;

    this.moveCamera(dt);
    this.composer.render(dt);
  }

  private drawSettled(game: Game, m: THREE.Matrix4, dt: number) {
    this.lockFlash = Math.max(0, this.lockFlash - dt * 5);
    const t = game.clearing.length ? 1 - Math.max(0, game.clearTimer) / CLEAR_TIME : 0;
    const color = new THREE.Color();
    let n = 0;
    for (let y = 0; y < HEIGHT; y++) {
      const going = game.clearing.includes(y);
      for (let i = 0; i < SIZE * SIZE; i++) {
        if (!game.grid[y][i]) continue;
        const x = i % SIZE, z = Math.floor(i / SIZE);
        const s = going ? Math.max(0.001, 1 - t * t) : 1;
        m.makeScale(s, s, s).setPosition(x + 0.5 - HALF, y + 0.5, z + 0.5 - HALF);
        color.copy(game.garbage[y] ? this.junk : this.colors[y]);
        if (going) color.lerp(this.white, 1 - t);
        else if (this.lockFlash > 0 && this.lockCells.has(`${x},${y},${z}`)) color.lerp(this.white, this.lockFlash);
        this.settled.setMatrixAt(n, m);
        this.settled.setColorAt(n++, color);
      }
    }
    commit(this.settled, n);

    game.clearing.slice(0, 4).forEach((y, i) => {
      m.makeScale(1 + t * 0.5, Math.max(0.01, 1 - t), 1 + t * 0.5).setPosition(0, y + 0.5, 0);
      this.flashes.setMatrixAt(i, m);
      this.flashes.setColorAt(i, color.copy(this.colors[y]).multiplyScalar((1 - t) * (calm ? 0.15 : 0.5)));
    });
    commit(this.flashes, Math.min(4, game.clearing.length));
  }

  private drawPiece(game: Game, m: THREE.Matrix4, ease: number) {
    const piece = game.piece;
    if (!piece) {
      for (const mesh of [this.active, this.ghost, this.ghostFront, this.shadows]) mesh.count = 0;
      this.lastPiece = null;
      return;
    }
    const center = this.pieceCenter(game);
    if (piece !== this.lastPiece) {
      this.lastPiece = piece;
      this.slide.set(0, 0, 0);
      this.spin.identity();
    } else {
      this.slide.add(this.center).sub(center);
    }
    this.center.copy(center);
    this.slide.multiplyScalar(1 - ease);
    this.spin.slerp(new THREE.Quaternion(), ease);

    const cells = game.worldCells();
    const drop = game.dropDistance();
    const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    cells.forEach(([x, y, z], i) => {
      v.set(x + 0.5 - HALF, y + 0.5, z + 0.5 - HALF);
      const visual = v.clone().sub(center).applyQuaternion(this.spin).add(center).add(this.slide);
      this.active.setMatrixAt(i, m.compose(visual, this.spin, one));
      this.active.setColorAt(i, this.white);
      m.makeTranslation(v.x, v.y - drop, v.z);
      const color = this.colors[Math.min(HEIGHT - 1, y - drop)].clone().lerp(this.white, 0.7);
      for (const g of [this.ghost, this.ghostFront]) {
        g.setMatrixAt(i, m);
        g.setColorAt(i, color);
      }
    });
    commit(this.active, 4);
    commit(this.ghost, drop > 0 ? 4 : 0);
    commit(this.ghostFront, drop > 0 ? 4 : 0);

    // 投影在看得見的井壁上
    let n = 0;
    const seen = new Set<string>();
    const e = 0.02;
    for (const { group, nx, nz } of this.walls) {
      if (!group.visible || this.pitch > 1.3) continue;
      for (const [x, y, z] of cells) {
        const id = `${nx},${nz},${y},${nx ? z : x}`;
        if (y >= HEIGHT || seen.has(id)) continue;
        seen.add(id);
        if (nx) m.makeRotationY(Math.PI / 2).setPosition(nx * (HALF - e), y + 0.5, z + 0.5 - HALF);
        else m.makeTranslation(x + 0.5 - HALF, y + 0.5, nz * (HALF - e));
        this.shadows.setMatrixAt(n, m);
        this.shadows.setColorAt(n++, this.colors[y]);
      }
    }
    commit(this.shadows, n);
  }

  private moveCamera(dt: number) {
    const k = 1 - Math.exp(-dt * (this.dragging ? 30 : 9));
    this.yaw += ((this.topDown ? this.turn * QUARTER : this.yawGoal) - this.yaw) * k;
    this.pitch += ((this.topDown ? TOP : this.pitchGoal) - this.pitch) * k;
    const { yaw, pitch } = this;
    // 越接近俯視 t 越接近 1：鏡頭拉近，手上的方塊變透明才不會擋住落點
    const t = THREE.MathUtils.smoothstep(pitch, 1.05, 1.5);
    (this.active.material as THREE.ShaderMaterial).uniforms.alpha.value = 1 - t * 0.45;
    const narrow = this.insets
      ? Math.max(innerHeight / Math.max(80, innerHeight - this.insets.top - this.insets.bottom), (0.68 * innerHeight) / Math.max(80, innerWidth - this.insets.left - this.insets.right))
      : Math.max(1, (this.mini ? 0.6 : 1.25) / this.camera.aspect);
    const distance = THREE.MathUtils.lerp(27.5, 19.5, t) * narrow;
    const target = new THREE.Vector3(0, THREE.MathUtils.lerp(5.3, 6, t), 0);
    this.camera.position.set(
      Math.sin(yaw) * Math.cos(pitch) * distance,
      target.y + Math.sin(pitch) * distance,
      Math.cos(yaw) * Math.cos(pitch) * distance,
    );
    this.camera.lookAt(target);
    for (const w of this.walls) {
      w.group.visible = t > 0.5 || w.nx * Math.sin(yaw) + w.nz * Math.cos(yaw) < 0;
    }
  }
}

function commit(mesh: THREE.InstancedMesh, count: number) {
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
