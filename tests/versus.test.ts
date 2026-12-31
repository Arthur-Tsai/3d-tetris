import { describe, expect, it } from 'vitest';
import { ATTACK, CLEAR_TIME, Game, HEIGHT, SHAPES, SIZE, rotateCells } from '../src/game';
import type { GameEvent } from '../src/game';
import { applyState, cleanCode, encodeState, makeCode, parseMessage, seededRandom } from '../src/protocol';

const upright = rotateCells(SHAPES.I.cells, 4, 'z', 1);
/** 準備好用直立長條一次消 n 層的盤面 */
function ready(n: number) {
  const events: GameEvent[] = [];
  const g = new Game((e) => events.push(e));
  g.reset(true, seededRandom(1));
  for (let y = 0; y < n; y++) g.grid[y] = g.grid[y].map((_, i) => i !== 12);
  g.piece = { type: 'I', cells: upright, pos: [2 - upright[0][0], 6, 2 - upright[0][2]] };
  const attack = () => { const e = events.find((x) => x.kind === 'clear'); return e?.kind === 'clear' ? e.attack : -1; };
  return { g, attack };
}

describe('對戰規則', () => {
  it('消 1 到 4 層送出 0、1、2、4 層', () => {
    for (let n = 1; n <= 4; n++) {
      const { g, attack } = ready(n);
      g.hardDrop();
      expect(attack()).toBe(ATTACK[n]);
    }
  });
  it('消層先抵銷即將到來的垃圾，剩下的才送出', () => {
    const a = ready(4);
    a.g.pending = 1;
    a.g.hardDrop();
    expect([a.g.pending, a.attack()]).toEqual([0, 3]);
    const b = ready(2);
    b.g.pending = 5;
    b.g.hardDrop();
    expect([b.g.pending, b.attack()]).toEqual([3, 0]);
  });
  it('單人模式不會送出攻擊', () => {
    const { g, attack } = ready(4);
    g.versus = false;
    g.hardDrop();
    expect(attack()).toBe(0);
  });
  it('沒有消層時垃圾從井底推上來，每層一個洞，一次最多 4 層', () => {
    const g = new Game();
    g.reset(true);
    g.pending = 6;
    g.piece = { type: 'O', cells: SHAPES.O.cells, pos: [0, 3, 0] };
    g.hardDrop();
    expect(g.pending).toBe(2);
    for (let y = 0; y < 4; y++) expect(g.grid[y].filter(Boolean)).toHaveLength(24);
    expect(new Set(g.grid.slice(0, 4).map((l) => l.indexOf(false))).size).toBe(1);
    expect(g.grid[4].filter(Boolean)).toHaveLength(4);
    expect(g.garbage.slice(0, 5)).toEqual([true, true, true, true, false]);
    expect(g.grid).toHaveLength(HEIGHT);
    expect(g.over).toBe(false);
  });
  it('填滿垃圾層的洞就能消除，標記跟著移動', () => {
    const g = new Game();
    g.reset(true);
    g.grid[0] = g.grid[0].map((_, i) => i !== 12);
    g.grid[1] = g.grid[1].map((_, i) => i !== 0);
    g.garbage[0] = g.garbage[1] = true;
    g.grid[1][12] = false;
    g.piece = { type: 'I', cells: upright, pos: [2 - upright[0][0], 6, 2 - upright[0][2]] };
    g.hardDrop();
    g.update(CLEAR_TIME + 0.01);
    expect(g.garbage.filter(Boolean)).toHaveLength(1);
    expect(g.garbage[0]).toBe(true);
  });
  it('垃圾把方塊擠出井口就輸', () => {
    const g = new Game();
    g.reset(true);
    g.grid[HEIGHT - 1][24] = true;
    g.pending = 1;
    g.piece = { type: 'O', cells: SHAPES.O.cells, pos: [0, 3, 0] };
    g.hardDrop();
    expect(g.over).toBe(true);
  });
  it('同一個種子的方塊順序相同，不受等級與垃圾影響', () => {
    const run = (tweak: boolean) => {
      const g = new Game();
      g.reset(true, seededRandom(77));
      const seen: string[] = [];
      for (let i = 0; i < 40; i++) {
        seen.push(g.piece!.type);
        if (tweak) { g.level = 1 + i; g.pending = i % 3; }
        g.grid = g.grid.map((l) => l.map(() => false));
        g.hardDrop();
      }
      return seen;
    };
    expect(run(true)).toEqual(run(false));
    expect(new Set(run(false)).size).toBe(8);
  });
});

describe('連線訊息', () => {
  it('盤面傳送後還原成一樣的內容', () => {
    const g = new Game();
    g.reset(true, seededRandom(5));
    g.pending = 3;
    for (let i = 0; i < 6; i++) { g.hardDrop(); g.update(0.01); }
    const m = parseMessage(JSON.parse(JSON.stringify(encodeState(g))));
    const copy = new Game();
    if (m?.t !== 'state') throw new Error('state expected');
    applyState(copy, m);
    expect(copy.grid).toEqual(g.grid);
    expect(copy.garbage).toEqual(g.garbage);
    expect(copy.worldCells()).toEqual(g.worldCells());
    expect(copy.dropDistance()).toBe(g.dropDistance());
  });
  it('忽略不合格式的資料', () => {
    const good = encodeState(new Game());
    const bad: unknown[] = [
      null, 5, 'x', {}, { t: 'nope' }, { t: 'attack', n: 999 }, { t: 'attack', n: '4' }, { t: 'start', seed: -1 }, { t: 'dead', at: NaN },
      { ...good, grid: [1] }, { ...good, grid: good.grid.map(() => 2 ** 30) }, { ...good, clearing: [99] },
      { ...good, piece: { type: 'constructor', cells: SHAPES.I.cells, pos: [0, 0, 0] } },
      { ...good, piece: { type: 'I', cells: [[0, 0, 0]], pos: [0, 0, 0] } },
      { ...good, piece: { type: 'I', cells: SHAPES.I.cells, pos: [0, 1e9, 0] } },
    ];
    for (const b of bad) expect(parseMessage(b), JSON.stringify(b)).toBeNull();
    expect(parseMessage(good)).not.toBeNull();
    expect(SIZE).toBe(5);
  });
  it('房間代碼格式', () => {
    expect(makeCode()).toMatch(/^[A-HJKMNP-Z2-9]{5}$/);
    expect(cleanCode(' ab-c 2z9 ')).toBe('ABC2Z');
  });
});
