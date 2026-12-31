// 開發用：在瀏覽器主控台 import('/tests/autoplay.js') 後呼叫 autoplay(n)，會送出真實鍵盤事件來玩。
import { HEIGHT, SIZE } from '/src/game.ts';
import { screenAxis } from '/src/view-math.ts';
const press = (code) => { dispatchEvent(new KeyboardEvent('keydown', { code })); dispatchEvent(new KeyboardEvent('keyup', { code })); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const TURNS = { KeyQ: () => ['y', 1], KeyA: () => ['y', -1], KeyW: (t) => screenAxis('pitch', -1, t), KeyS: (t) => screenAxis('pitch', 1, t), KeyE: (t) => screenAxis('roll', 1, t), KeyD: (t) => screenAxis('roll', -1, t) };
function rate(game, cells) {
  const g = game.grid.map((l) => [...l]);
  for (const [x, y, z] of cells) { if (y >= HEIGHT) return -1e9; g[y][z * SIZE + x] = true; }
  const rest = g.filter((l) => !l.every(Boolean));
  let s = (HEIGHT - rest.length) * 40;
  for (let i = 0; i < SIZE * SIZE; i++) {
    let covered = false;
    for (let y = rest.length - 1; y >= 0; y--) { if (rest[y][i]) { covered = true; s -= y * 1.2; } else if (covered) s -= 14; }
  }
  return s;
}
function plan(game, turn) {
  let best = { score: -Infinity, keys: [] };
  const seen = new Set();
  let todo = [[]];
  for (let depth = 0; depth <= 3; depth++) {
    const nextRound = [];
    for (const keys of todo) {
      const sim = Object.assign(Object.create(Object.getPrototypeOf(game)), game, { listener() {}, piece: { ...game.piece } });
      for (const k of keys) sim.rotate(...TURNS[k](turn));
      const id = sim.worldCells().map(String).sort().join();
      if (seen.has(id)) continue;
      seen.add(id);
      const from = sim.piece.pos;
      for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
        sim.piece.pos = from;
        let ok = true;
        for (let i = 0; i < Math.abs(dx) && ok; i++) ok = sim.move(Math.sign(dx), 0);
        for (let i = 0; i < Math.abs(dz) && ok; i++) ok = sim.move(0, Math.sign(dz));
        if (!ok) continue;
        const score = rate(game, sim.worldCells(-sim.dropDistance()));
        if (score > best.score) best = { score, keys: [...keys, ...Array(Math.abs(dx)).fill(dx > 0 ? 'ArrowRight' : 'ArrowLeft'), ...Array(Math.abs(dz)).fill(dz > 0 ? 'ArrowDown' : 'ArrowUp')] };
      }
      for (const k in TURNS) nextRound.push([...keys, k]);
    }
    todo = nextRound;
  }
  return best;
}
/** 視角需在 0 度（未按 Z/X）。 */
export async function autoplay(pieces, limitMs = 20000) {
  const { game, mode } = window.__t;
  const end = performance.now() + limitMs;
  let n = 0;
  while (n < pieces && mode() === 'playing' && performance.now() < end) {
    if (!game.active) { await wait(15); continue; }
    for (const k of plan(game, 0).keys) press(k);
    press('Space');
    n++;
    await wait(0);
  }
  return { n, mode: mode(), score: game.score, level: game.level, layers: game.layers };
}
