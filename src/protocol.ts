import { HEIGHT, SHAPES, SIZE } from './game';
import type { Game, Piece, PieceType, Vec } from './game';

// 對戰訊息。對方傳來的資料一律先檢查格式，不合的直接忽略。
export const VERSION = 1;
const CELLS = SIZE * SIZE;
const FULL_MASK = 2 ** CELLS - 1;

export interface BoardState {
  t: 'state';
  /** 每層一個整數，每個位元代表一格 */
  grid: number[];
  garbage: number;
  piece: Piece | null;
  clearing: number[];
  layers: number;
  pending: number;
}
export type Message =
  | { t: 'hello'; v: number }
  | { t: 'ready' }
  | { t: 'start'; seed: number }
  | { t: 'attack'; n: number }
  | { t: 'dead'; at: number }
  | { t: 'full' }
  | { t: 'ping' }
  | BoardState;

export function encodeState(g: Game): BoardState {
  return {
    t: 'state',
    grid: g.grid.map((layer) => layer.reduce((m, on, i) => (on ? m + 2 ** i : m), 0)),
    garbage: g.garbage.reduce((m, on, i) => (on ? m + 2 ** i : m), 0),
    piece: g.piece && { type: g.piece.type, cells: g.piece.cells, pos: g.piece.pos },
    clearing: g.clearing,
    layers: g.layers,
    pending: g.pending,
  };
}

/** 把對手的狀態套到一個只用來顯示的 Game 上 */
export function applyState(g: Game, s: BoardState) {
  g.grid = s.grid.map((m) => Array.from({ length: CELLS }, (_, i) => (m & (1 << i)) !== 0));
  g.garbage = Array.from({ length: HEIGHT }, (_, i) => (s.garbage & (1 << i)) !== 0);
  // 沿用同一個物件，畫面才能把它當成同一塊方塊平滑移動
  if (g.piece && s.piece && g.piece.type === s.piece.type && s.piece.pos[1] <= g.piece.pos[1] + 2) Object.assign(g.piece, s.piece);
  else g.piece = s.piece;
  g.clearing = s.clearing;
  g.layers = s.layers;
  g.pending = s.pending;
}

const int = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const list = (v: unknown, length: number, ok: (x: unknown) => boolean) => Array.isArray(v) && v.length === length && v.every(ok);
const vec = (v: unknown, min: number, max: number): v is Vec => list(v, 3, (x) => int(x, min, max));

function validPiece(p: unknown): p is Piece | null {
  if (p === null) return true;
  if (typeof p !== 'object') return false;
  const { type, cells, pos } = p as Record<string, unknown>;
  return typeof type === 'string' && Object.hasOwn(SHAPES, type as PieceType) && list(cells, 4, (c) => vec(c, 0, 3)) && vec(pos, -4, HEIGHT + 4);
}

export function parseMessage(data: unknown): Message | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  switch (d.t) {
    case 'ready': case 'full': case 'ping': return { t: d.t };
    case 'hello': return int(d.v, 0, 1e6) ? { t: 'hello', v: d.v } : null;
    case 'start': return int(d.seed, 0, 2 ** 32 - 1) ? { t: 'start', seed: d.seed } : null;
    case 'attack': return int(d.n, 1, 4) ? { t: 'attack', n: d.n } : null;
    case 'dead': return int(d.at, 0, 1e9) ? { t: 'dead', at: d.at } : null;
    case 'state': {
      const { grid, garbage, piece, clearing, layers, pending } = d;
      if (!list(grid, HEIGHT, (m) => int(m, 0, FULL_MASK)) || !int(garbage, 0, 2 ** HEIGHT - 1) || !validPiece(piece)) return null;
      if (!Array.isArray(clearing) || clearing.length > 4 || !clearing.every((y) => int(y, 0, HEIGHT - 1))) return null;
      if (!int(layers, 0, 1e6) || !int(pending, 0, 1e4)) return null;
      return { t: 'state', grid: grid as number[], garbage, piece, clearing, layers, pending };
    }
    default: return null;
  }
}

/** 雙方用同一個種子，抽到相同順序的方塊 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

// 房間代碼不用容易看錯的字元（0/O、1/I/L）
export const CODE_LENGTH = 5;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const makeCode = () => Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), (n) => LETTERS[n % LETTERS.length]).join('');
export const cleanCode = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
