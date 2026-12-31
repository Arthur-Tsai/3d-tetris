import { describe, expect, it } from 'vitest';
import { CLEAR_TIME, FLAT, Game, HEIGHT, LOCK_DELAY, SHAPES, SIZE, fallInterval, rotateCells, softInterval } from '../src/game';
import type { Axis, Dir, GameEvent, PieceType, Vec } from '../src/game';
import { screenAxis, screenToWorld } from '../src/view-math';

const TYPES = Object.keys(SHAPES) as PieceType[];
const AXES: Axis[] = ['x', 'y', 'z'];
const key = (cells: Vec[]) => cells.map((c) => c.join()).sort().join('|');
const normal = (cells: Vec[]) => {
  const min = [0, 1, 2].map((i) => Math.min(...cells.map((c) => c[i])));
  return key(cells.map((c): Vec => [c[0] - min[0], c[1] - min[1], c[2] - min[2]]));
};
function orientations(type: PieceType) {
  const seen = new Map<string, Vec[]>();
  const todo = [SHAPES[type].cells];
  while (todo.length) {
    const c = todo.pop()!;
    if (seen.has(normal(c))) continue;
    seen.set(normal(c), c);
    for (const a of AXES) todo.push(rotateCells(c, SHAPES[type].box, a, 1));
  }
  return seen;
}
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
function setPiece(g: Game, type: PieceType, pos: Vec, cells = SHAPES[type].cells) {
  g.piece = { type, cells, pos };
}
/** 填滿一層，只留下指定的格子 */
function fillExcept(g: Game, y: number, holes: [number, number][]) {
  g.grid[y] = g.grid[y].map((_, i) => !holes.some(([x, z]) => z * SIZE + x === i));
}

describe('方塊', () => {
  it('八種方塊互不相同，左右扭形不能互相轉成對方', () => {
    const all = TYPES.map((t) => new Set(orientations(t).keys()));
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++)
        expect([...all[i]].some((k) => all[j].has(k)), `${TYPES[i]} vs ${TYPES[j]}`).toBe(false);
  });
  it('任何軸轉四次回到原位，反轉可抵銷', () => {
    for (const t of TYPES) for (const a of AXES) {
      const { box, cells } = SHAPES[t];
      let c = cells;
      for (let i = 0; i < 4; i++) c = rotateCells(c, box, a, 1);
      expect(key(c)).toBe(key(cells));
      expect(key(rotateCells(rotateCells(cells, box, a, 1), box, a, -1))).toBe(key(cells));
    }
  });
});

describe('移動與落下', () => {
  it('不會穿牆', () => {
    const g = new Game();
    for (let i = 0; i < 10; i++) g.move(1, 0);
    expect(Math.max(...g.worldCells().map((c) => c[0]))).toBe(SIZE - 1);
    expect(g.move(1, 0)).toBe(false);
  });
  it('依等級間隔下落，加速下落比較快', () => {
    const g = new Game();
    const y = g.piece!.pos[1];
    g.update(1.4);
    expect(g.piece!.pos[1]).toBe(y);
    g.update(0.11);
    expect(g.piece!.pos[1]).toBe(y - 1);
  });
  it('按住 Fast 是一格一格加速，不會瞬間落底', () => {
    const g = new Game();
    const y = g.piece!.pos[1];
    g.update(1.45);
    g.softDrop = true;
    g.update(0.016);
    expect(g.piece!.pos[1]).toBe(y - 1);
    for (let t = 0; t < 0.9; t += 0.016) g.update(0.016);
    expect(y - g.piece!.pos[1]).toBeGreaterThanOrEqual(3);
    expect(y - g.piece!.pos[1]).toBeLessThanOrEqual(5);
    for (let level = 1; level < 30; level++) expect(softInterval(level)).toBeLessThan(fallInterval(level));
  });
  it('落地後過了緩衝時間才固定', () => {
    const g = new Game();
    setPiece(g, 'O', [0, 0, 0]);
    g.update(LOCK_DELAY - 0.01);
    expect(g.grid[0].some(Boolean)).toBe(false);
    g.update(0.02);
    expect(g.grid[0].filter(Boolean)).toHaveLength(4);
  });
  it('不能靠一直移動無限拖延', () => {
    const g = new Game();
    setPiece(g, 'O', [0, 0, 0]);
    let locked = false;
    for (let i = 0; i < 100 && !locked; i++) {
      g.update(0.3);
      locked = g.grid[0].some(Boolean);
      g.move(i % 2 ? -1 : 1, 0);
    }
    expect(locked).toBe(true);
  });
  it('貼牆的直立 I 旋轉時會自動挪開', () => {
    const g = new Game();
    const upright = rotateCells(SHAPES.I.cells, 4, 'z', 1);
    for (const wall of [-9, 9]) {
      setPiece(g, 'I', [0, 4, 0], upright);
      while (g.move(Math.sign(wall), 0));
      expect(g.rotate('z', 1)).toBe(true);
      expect(g.fits(g.piece!.cells, g.piece!.pos)).toBe(true);
    }
  });
  it('長條繞自己的軸轉時留在原地', () => {
    const g = new Game();
    setPiece(g, 'I', [0, 5, 0]);
    const before = key(g.worldCells());
    expect(g.rotate('x', 1)).toBe(true);
    expect(key(g.worldCells())).toBe(before);
  });
  it('貼地的每種方塊都能轉', () => {
    for (const t of TYPES) for (const a of AXES) for (const d of [1, -1] as Dir[]) {
      const g = new Game();
      setPiece(g, t, [1, 5, 1]);
      g.piece!.pos = [g.piece!.pos[0] > 1 ? 1 : 0, 5 - g.dropDistance(), 0];
      expect(g.rotate(a, d), `${t} ${a} ${d}`).toBe(true);
    }
  });
});

describe('消層與計分', () => {
  it('消一層得 100 分，上方往下移', () => {
    const g = new Game();
    fillExcept(g, 0, [[0, 0], [1, 0], [0, 1], [1, 1]]);
    g.grid[1][24] = true;
    setPiece(g, 'O', [0, 6, 0]);
    g.hardDrop();
    expect(g.clearing).toEqual([0]);
    expect(g.piece).toBeNull();
    g.update(CLEAR_TIME + 0.01);
    expect(g.score).toBe(100);
    expect(g.layers).toBe(1);
    expect(g.grid[0].filter(Boolean)).toHaveLength(1);
    expect(g.grid[0][24]).toBe(true);
    expect(g.piece).not.toBeNull();
  });
  it('一次消四層得 1000 分乘等級', () => {
    const g = new Game();
    g.level = 2;
    g.layers = 5;
    for (let y = 0; y < 4; y++) fillExcept(g, y, [[2, 2]]);
    const upright = rotateCells(SHAPES.I.cells, 4, 'z', 1);
    const at = upright[0];
    setPiece(g, 'I', [2 - at[0], 6, 2 - at[2]], upright);
    g.hardDrop();
    expect(g.score).toBe(2000);
    g.update(CLEAR_TIME + 0.01);
    expect(g.grid.flat().some(Boolean)).toBe(false);
  });
  it('不相鄰的兩層同時消除，中間那層保留', () => {
    const g = new Game();
    fillExcept(g, 0, [[2, 2]]);
    g.grid[1][0] = true;
    fillExcept(g, 2, [[2, 2]]);
    const upright = rotateCells(SHAPES.I.cells, 4, 'z', 1);
    setPiece(g, 'I', [2 - upright[0][0], 6, 2 - upright[0][2]], upright);
    g.hardDrop();
    expect(g.score).toBe(300);
    g.update(CLEAR_TIME + 0.01);
    expect(g.grid[0].filter(Boolean)).toHaveLength(2);
    expect(g.grid[1].filter(Boolean)).toHaveLength(1);
  });
  it('每五層升一級，速度最快 0.2 秒', () => {
    const events: GameEvent[] = [];
    const g = new Game((e) => events.push(e));
    g.layers = 4;
    fillExcept(g, 0, [[0, 0], [1, 0], [0, 1], [1, 1]]);
    setPiece(g, 'O', [0, 6, 0]);
    g.hardDrop();
    g.update(1);
    expect(g.level).toBe(2);
    expect(events.some((e) => e.kind === 'levelup')).toBe(true);
    expect(fallInterval(1)).toBe(1.5);
    expect(fallInterval(50)).toBe(0.2);
  });
});

describe('暫存與出現順序', () => {
  it('每次落下只能暫存一次，之後可換回', () => {
    const g = new Game();
    const first = g.piece!.type, second = g.next;
    expect(g.hold()).toBe(true);
    expect(g.held).toBe(first);
    expect(g.piece!.type).toBe(second);
    expect(g.hold()).toBe(false);
    g.hardDrop();
    expect(g.hold()).toBe(true);
    expect(g.piece!.type).toBe(first);
  });
  it('前兩級只有平面方塊，一輪各出一次', () => {
    const g = new Game();
    const seen: PieceType[] = [];
    for (let i = 0; i < 5; i++) {
      seen.push(g.piece!.type);
      g.grid = g.grid.map((l) => l.map(() => false));
      g.hardDrop();
    }
    expect([...seen].sort()).toEqual([...FLAT].sort());
  });
  it('第三級起八種都會出現', () => {
    const g = new Game();
    g.level = 3;
    const seen = new Set<PieceType>();
    for (let i = 0; i < 16; i++) {
      seen.add(g.piece!.type);
      g.grid = g.grid.map((l) => l.map(() => false));
      g.hardDrop();
    }
    expect(seen.size).toBe(8);
  });
});

describe('結束', () => {
  it('一直落在中間會堆滿而結束', () => {
    const g = new Game();
    for (let i = 0; i < 60 && !g.over; i++) { g.hardDrop(); g.update(1e-6); }
    expect(g.over).toBe(true);
    const before = JSON.stringify(g.grid);
    g.hardDrop(); g.move(1, 0); g.rotate('x', 1); g.update(5);
    expect(JSON.stringify(g.grid)).toBe(before);
  });
});

describe('隨機亂玩', () => {
  it('格數守恆，方塊永遠不重疊、不出界', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = seeded(seed);
      let locked = 0, cleared = 0;
      const g = new Game((e) => {
        if (e.kind === 'lock') locked += e.cells.length;
        if (e.kind === 'cleared') cleared += e.layers.length;
      }, r);
      g.level = 3;
      for (let i = 0; i < 1500 && !g.over; i++) {
        const k = Math.floor(r() * 12);
        const d: Dir = r() < 0.5 ? 1 : -1;
        if (k < 3) g.move(d, 0);
        else if (k < 6) g.move(0, d);
        else if (k < 9) g.rotate(AXES[k - 6], d);
        else if (k === 9) g.hold();
        else if (k === 10) g.hardDrop();
        g.update(r() * 0.4);
        if (g.piece && !g.over) {
          expect(g.fits(g.piece.cells, g.piece.pos)).toBe(true);
          expect(g.grid.flat().filter(Boolean)).toHaveLength(locked - cleared * SIZE * SIZE);
        }
      }
      expect(g.grid).toHaveLength(HEIGHT);
    }
  });
});

describe('視角', () => {
  it('按鍵方向與旋轉軸跟著視角轉', () => {
    expect(screenToWorld(1, 0, 0)).toEqual([1, 0]);
    expect(screenToWorld(1, 0, 1)).toEqual([0, -1]);
    expect(screenToWorld(0, 1, 1)).toEqual([1, 0]);
    expect(screenToWorld(1, 0, 2)).toEqual([-1, 0]);
    expect(screenToWorld(1, 0, -1)).toEqual([0, 1]);
    expect(screenAxis('pitch', 1, 0)).toEqual(['x', 1]);
    expect(screenAxis('pitch', 1, 1)).toEqual(['z', -1]);
    expect(screenAxis('roll', 1, 1)).toEqual(['x', 1]);
  });
});
