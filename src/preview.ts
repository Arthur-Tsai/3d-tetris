import { SHAPES } from './game';
import type { PieceType } from './game';

/** 用等角投影畫出小方塊預覽 */
export function drawPreview(canvas: HTMLCanvasElement, type: PieceType | null) {
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, canvas.width, canvas.height);
  if (!type) return;
  const s = 34;
  const iso = (x: number, y: number, z: number) => [(x - z) * s * 0.87, (x + z) * s * 0.5 - y * s];
  const cells = [...SHAPES[type].cells].sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const corners = cells.flatMap(([x, y, z]) => [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => iso(x + i, y + j, z + k)))));
  const mid = (i: number) => (Math.min(...corners.map((c) => c[i])) + Math.max(...corners.map((c) => c[i]))) / 2;
  const ox = canvas.width / 2 - mid(0), oy = canvas.height / 2 - mid(1);
  g.lineWidth = 2.5;
  g.lineJoin = 'round';
  g.strokeStyle = '#8df0ff';
  for (const [x, y, z] of cells) {
    const faces: [string, number[][]][] = [
      ['#2f86a8', [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]]],
      ['#123f5c', [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]],
      ['#1c5f80', [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]],
    ];
    for (const [fill, quad] of faces) {
      g.beginPath();
      for (const [a, b, c] of quad) {
        const [px, py] = iso(x + a, y + b, z + c);
        g.lineTo(px + ox, py + oy);
      }
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      g.stroke();
    }
  }
}
