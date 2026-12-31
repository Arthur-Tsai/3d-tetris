// 遊戲規則：不依賴畫面，方便單獨測試。
// 座標：x 向右、z 朝向玩家（視角 0 時）、y 向上；y = 0 是井底。

export const SIZE = 5;
export const HEIGHT = 12;
export const LOCK_DELAY = 0.5;
export const MAX_LOCK_RESETS = 15;
export const CLEAR_TIME = 0.42;
export const LAYERS_PER_LEVEL = 5;
const LAYER_SCORE = [0, 100, 300, 600, 1000];
/** 對戰：一次消 n 層送出的垃圾層數 */
export const ATTACK = [0, 0, 1, 2, 4];
export const MAX_GARBAGE_PER_LOCK = 4;

export type Vec = readonly [number, number, number];
export type Axis = 'x' | 'y' | 'z';
export type Dir = 1 | -1;
export type PieceType = 'I' | 'O' | 'T' | 'L' | 'S' | 'TRI' | 'LEFT' | 'RIGHT';

interface Shape { box: number; cells: Vec[] }

// 每種方塊放在邊長 box 的立方體內，並繞它的中心旋轉，所以轉四次一定回到原位。
export const SHAPES: Record<PieceType, Shape> = {
  I: { box: 4, cells: [[0, 1, 1], [1, 1, 1], [2, 1, 1], [3, 1, 1]] },
  O: { box: 2, cells: [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1]] },
  T: { box: 3, cells: [[0, 1, 1], [1, 1, 1], [2, 1, 1], [1, 1, 0]] },
  L: { box: 3, cells: [[0, 1, 1], [1, 1, 1], [2, 1, 1], [2, 1, 0]] },
  S: { box: 3, cells: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [2, 1, 0]] },
  TRI: { box: 2, cells: [[0, 0, 0], [1, 0, 0], [0, 0, 1], [0, 1, 0]] },
  LEFT: { box: 2, cells: [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 1, 0]] },
  RIGHT: { box: 2, cells: [[0, 0, 0], [1, 0, 0], [0, 0, 1], [0, 1, 1]] },
};
export const FLAT: PieceType[] = ['I', 'O', 'T', 'L', 'S'];
export const SOLID: PieceType[] = ['TRI', 'LEFT', 'RIGHT'];

export interface Piece { type: PieceType; cells: Vec[]; pos: Vec }

export type GameEvent =
  | { kind: 'move' | 'rotate' | 'hold' | 'blocked' | 'spawn' | 'gameover' }
  | { kind: 'drop'; distance: number }
  | { kind: 'lock'; cells: Vec[] }
  | { kind: 'clear'; layers: number[]; gained: number; attack: number }
  | { kind: 'garbage'; count: number }
  | { kind: 'cleared'; layers: number[] }
  | { kind: 'levelup'; level: number };

export function rotateCells(cells: Vec[], box: number, axis: Axis, dir: Dir): Vec[] {
  const m = box - 1;
  return cells.map(([x, y, z]): Vec => {
    if (axis === 'x') return dir === 1 ? [x, m - z, y] : [x, z, m - y];
    if (axis === 'y') return dir === 1 ? [z, y, m - x] : [m - z, y, x];
    return dir === 1 ? [m - y, x, z] : [y, m - x, z];
  });
}

export function fallInterval(level: number): number {
  return Math.max(0.2, 1.5 * Math.pow(0.85, level - 1));
}

/** 按住 Fast 時的間隔：目前速度的 5 倍，但不會快到看不清楚 */
export function softInterval(level: number): number {
  return Math.max(0.06, fallInterval(level) / 5);
}

// 旋轉卡住時依序嘗試的位移：先水平，再往上（貼地時轉成直立需要往上）。
const KICKS: Vec[] = [
  [0, 0, 0],
  [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
  [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1],
  [0, 1, 0],
  [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1],
  [2, 0, 0], [-2, 0, 0], [0, 0, 2], [0, 0, -2], [0, 2, 0],
];

export class Game {
  /** grid[y][z * SIZE + x] */
  grid: boolean[][] = [];
  piece: Piece | null = null;
  next: PieceType = 'I';
  held: PieceType | null = null;
  holdUsed = false;
  score = 0;
  layers = 0;
  level = 1;
  over = false;
  clearing: number[] = [];
  clearTimer = 0;
  softDrop = false;
  /** 對戰模式：等級由外部依時間設定，方塊順序只由亂數種子決定 */
  versus = false;
  /** 即將從井底推上來的垃圾層數 */
  pending = 0;
  /** 每一層是不是垃圾層 */
  garbage: boolean[] = [];

  private bags = 0;
  private bag: PieceType[] = [];
  private fallTimer = 0;
  private lockTimer = 0;
  private lockResets = 0;
  private listener: (e: GameEvent) => void;
  private random!: () => number;

  constructor(listener: (e: GameEvent) => void = () => {}, random: () => number = Math.random) {
    this.listener = listener;
    this.reset(false, random);
  }

  reset(versus = false, random: () => number = Math.random) {
    this.versus = versus;
    this.random = random;
    this.pending = 0;
    this.garbage = new Array<boolean>(HEIGHT).fill(false);
    this.bags = 0;
    this.overflow = [];
    this.grid = Array.from({ length: HEIGHT }, emptyLayer);
    this.held = null;
    this.holdUsed = false;
    this.score = 0;
    this.layers = 0;
    this.level = 1;
    this.over = false;
    this.clearing = [];
    this.softDrop = false;
    this.bag = [];
    this.next = this.draw();
    this.spawn(this.takeNext());
  }

  private draw(): PieceType {
    if (this.bag.length === 0) {
      // 對戰時雙方抽到的順序必須相同，所以改看第幾輪，而不是當下的等級
      const all = this.versus ? this.bags >= 2 : this.level >= 3;
      this.bags++;
      this.bag = all ? [...FLAT, ...SOLID] : [...FLAT];
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    return this.bag.pop()!;
  }

  private takeNext(): PieceType {
    const type = this.next;
    this.next = this.draw();
    return type;
  }

  private spawn(type: PieceType) {
    const { box, cells } = SHAPES[type];
    const top = Math.max(...cells.map((c) => c[1]));
    const side = Math.floor((SIZE - box) / 2);
    this.piece = { type, cells, pos: [side, HEIGHT - 1 - top, side] };
    this.fallTimer = 0;
    this.lockTimer = 0;
    this.lockResets = 0;
    if (!this.fits(cells, this.piece.pos)) {
      this.endGame();
      return;
    }
    this.listener({ kind: 'spawn' });
  }

  private endGame() {
    this.over = true;
    this.softDrop = false;
    this.listener({ kind: 'gameover' });
  }

  /** 井口上方視為空的，讓方塊在最上層也能旋轉。 */
  fits(cells: Vec[], [px, py, pz]: Vec): boolean {
    return cells.every(([cx, cy, cz]) => {
      const x = cx + px, y = cy + py, z = cz + pz;
      if (x < 0 || x >= SIZE || z < 0 || z >= SIZE || y < 0) return false;
      return y >= HEIGHT || !this.grid[y][z * SIZE + x];
    });
  }

  get active(): boolean {
    return !this.over && this.piece !== null && this.clearing.length === 0;
  }

  worldCells(dy = 0): Vec[] {
    const p = this.piece;
    if (!p) return [];
    return p.cells.map(([x, y, z]): Vec => [x + p.pos[0], y + p.pos[1] + dy, z + p.pos[2]]);
  }

  dropDistance(): number {
    const p = this.piece;
    if (!p) return 0;
    let d = 0;
    while (this.fits(p.cells, [p.pos[0], p.pos[1] - d - 1, p.pos[2]])) d++;
    return d;
  }

  private touched() {
    if (this.lockTimer > 0 && this.lockResets < MAX_LOCK_RESETS) {
      this.lockTimer = 0;
      this.lockResets++;
    }
  }

  move(dx: number, dz: number): boolean {
    if (!this.active) return false;
    const p = this.piece!;
    const pos: Vec = [p.pos[0] + dx, p.pos[1], p.pos[2] + dz];
    if (!this.fits(p.cells, pos)) {
      this.listener({ kind: 'blocked' });
      return false;
    }
    p.pos = pos;
    this.touched();
    this.listener({ kind: 'move' });
    return true;
  }

  rotate(axis: Axis, dir: Dir): boolean {
    if (!this.active) return false;
    const p = this.piece!;
    const cells = rotateCells(p.cells, SHAPES[p.type].box, axis, dir);
    // 轉完形狀不變（例如長條繞自己的軸轉）就留在原地，不要平移
    if (shapeKey(cells) === shapeKey(p.cells)) {
      this.listener({ kind: 'rotate' });
      return true;
    }
    for (const [kx, ky, kz] of KICKS) {
      const pos: Vec = [p.pos[0] + kx, p.pos[1] + ky, p.pos[2] + kz];
      if (!this.fits(cells, pos)) continue;
      // 往上推的次數也有限制，避免靠旋轉無限拖延
      if (ky > 0) {
        if (this.lockResets >= MAX_LOCK_RESETS) continue;
        this.lockResets++;
      }
      p.cells = cells;
      p.pos = pos;
      this.touched();
      this.listener({ kind: 'rotate' });
      return true;
    }
    this.listener({ kind: 'blocked' });
    return false;
  }

  hold(): boolean {
    if (!this.active || this.holdUsed) return false;
    const current = this.piece!.type;
    const swap = this.held;
    this.held = current;
    this.holdUsed = true;
    this.listener({ kind: 'hold' });
    this.spawn(swap ?? this.takeNext());
    return true;
  }

  hardDrop() {
    if (!this.active) return;
    const d = this.dropDistance();
    const p = this.piece!;
    p.pos = [p.pos[0], p.pos[1] - d, p.pos[2]];
    this.listener({ kind: 'drop', distance: d });
    this.lock();
  }

  update(dt: number) {
    if (this.over) return;
    if (this.clearing.length > 0) {
      this.clearTimer -= dt;
      if (this.clearTimer <= 0) this.finishClear();
      return;
    }
    const p = this.piece!;
    const interval = this.softDrop ? softInterval(this.level) : fallInterval(this.level);
    // 剛按下 Fast 時，之前累積的等待時間最多只算一格，否則會瞬間掉好幾格
    this.fallTimer = Math.min(this.fallTimer, interval) + dt;
    while (this.dropDistance() > 0 && this.fallTimer >= interval) {
      this.fallTimer -= interval;
      p.pos = [p.pos[0], p.pos[1] - 1, p.pos[2]];
      this.lockTimer = 0;
    }
    if (this.dropDistance() === 0) {
      this.fallTimer = 0;
      this.lockTimer += dt;
      if (this.lockTimer >= LOCK_DELAY) this.lock();
    }
  }

  private lock() {
    const cells = this.worldCells();
    for (const [x, y, z] of cells) if (y < HEIGHT) this.grid[y][z * SIZE + x] = true;
    this.piece = null;
    this.holdUsed = false;
    this.listener({ kind: 'lock', cells });

    const full = this.grid.flatMap((layer, y) => (layer.every(Boolean) ? [y] : []));
    if (full.length > 0) {
      const gained = LAYER_SCORE[full.length] * this.level;
      this.score += gained;
      this.clearing = full;
      this.clearTimer = CLEAR_TIME;
      this.overflow = cells.filter((c) => c[1] >= HEIGHT);
      let attack = 0;
      if (this.versus) {
        const cancelled = Math.min(this.pending, full.length);
        this.pending -= cancelled;
        attack = Math.max(0, ATTACK[full.length] - cancelled);
      }
      this.listener({ kind: 'clear', layers: full, gained, attack });
    } else if (cells.some((c) => c[1] >= HEIGHT)) {
      this.endGame();
    } else if (this.raiseGarbage()) {
      this.spawn(this.takeNext());
    } else {
      this.endGame();
    }
  }

  /** 把等待中的垃圾層推上來；有方塊被擠出井口時回傳 false */
  private raiseGarbage(): boolean {
    const n = Math.min(this.pending, MAX_GARBAGE_PER_LOCK);
    if (n === 0) return true;
    this.pending -= n;
    const hole = Math.floor(Math.random() * SIZE * SIZE);
    const rows = Array.from({ length: n }, () => emptyLayer().map((_, i) => i !== hole));
    const safe = !this.grid.slice(HEIGHT - n).some((layer) => layer.some(Boolean));
    this.grid = [...rows, ...this.grid.slice(0, HEIGHT - n)];
    this.garbage = [...rows.map(() => true), ...this.garbage.slice(0, HEIGHT - n)];
    this.listener({ kind: 'garbage', count: n });
    return safe;
  }

  /** 鎖定時突出井口的格子；消層後會跟著落進井裡。 */
  private overflow: Vec[] = [];

  private finishClear() {
    const cleared = this.clearing;
    const extra: boolean[][] = [];
    for (const [x, y, z] of this.overflow) {
      while (extra.length <= y - HEIGHT) extra.push(emptyLayer());
      extra[y - HEIGHT][z * SIZE + x] = true;
    }
    this.overflow = [];
    const rest = [...this.grid, ...extra].filter((_, y) => !cleared.includes(y));
    const spills = rest.slice(HEIGHT).some((layer) => layer.some(Boolean));
    while (rest.length < HEIGHT) rest.push(emptyLayer());
    this.grid = rest.slice(0, HEIGHT);
    this.garbage = this.garbage.filter((_, y) => !cleared.includes(y));
    while (this.garbage.length < HEIGHT) this.garbage.push(false);
    this.clearing = [];
    this.layers += cleared.length;
    this.listener({ kind: 'cleared', layers: cleared });

    const level = 1 + Math.floor(this.layers / LAYERS_PER_LEVEL);
    if (!this.versus && level > this.level) {
      this.level = level;
      this.listener({ kind: 'levelup', level });
    }
    if (spills) this.endGame();
    else this.spawn(this.takeNext());
  }
}

function shapeKey(cells: Vec[]): string {
  const [x0, y0, z0] = [0, 1, 2].map((i) => Math.min(...cells.map((c) => c[i])));
  return cells.map(([x, y, z]) => `${x - x0},${y - y0},${z - z0}`).sort().join('|');
}

function emptyLayer(): boolean[] {
  return new Array<boolean>(SIZE * SIZE).fill(false);
}
