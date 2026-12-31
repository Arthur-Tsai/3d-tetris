import type { Axis, Dir } from './game';

/** 把畫面上的方向（右、朝玩家）換成場地座標。turn 是視角轉了幾個 90°。 */
export function screenToWorld(right: number, near: number, turn: number): [number, number] {
  let x = right, z = near;
  for (let i = 0; i < ((turn % 4) + 4) % 4; i++) [x, z] = [z, -x];
  return [x === 0 ? 0 : x, z === 0 ? 0 : z];
}

/** 畫面上的旋轉軸（橫軸或朝玩家的軸）換成場地的軸與方向。 */
export function screenAxis(kind: 'pitch' | 'roll', dir: Dir, turn: number): [Axis, Dir] {
  const [x, z] = kind === 'pitch' ? screenToWorld(1, 0, turn) : screenToWorld(0, 1, turn);
  return x !== 0 ? ['x', (dir * x) as Dir] : ['z', (dir * z) as Dir];
}
