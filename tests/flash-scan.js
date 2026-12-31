// 開發用：掃描各種視角，找出畫面突然過亮的角度。回傳每個角度「接近全白像素」的比例統計。
export function flashScan(yaws = 60, pitches = 12) {
  const { game, view } = window.__t;
  const source = document.getElementById('view');
  const small = document.createElement('canvas');
  small.width = 160; small.height = 120;
  const g = small.getContext('2d', { willReadFrequently: true });
  // 固定盤面，前後才能比較
  game.grid = game.grid.map((l, y) => l.map((_, i) => (y === 0 ? i !== 12 : y < 4 && (i * 7 + y * 5) % 4 === 0)));
  const all = [];
  for (let p = 0; p < pitches; p++) for (let a = 0; a < yaws; a++) {
    view.topDown = false;
    view.yaw = view.yawGoal = (a / yaws) * Math.PI * 2 + 0.013;
    view.pitch = view.pitchGoal = 0.08 + (p / (pitches - 1)) * 1.489;
    view.render(game, 0);
    g.drawImage(source, 0, 0, 160, 120);
    const d = g.getImageData(0, 0, 160, 120).data;
    let white = 0, sum = 0;
    for (let i = 0; i < d.length; i += 4) { if (Math.min(d[i], d[i + 1], d[i + 2]) > 245) white++; sum += d[i] + d[i + 1] + d[i + 2]; }
    all.push({ yaw: +view.yaw.toFixed(3), pitch: +view.pitch.toFixed(3), white: white / 19200, mean: sum / 57600 });
  }
  const by = [...all].sort((x, y) => y.mean - x.mean);
  return { angles: all.length, medianMean: by[by.length >> 1].mean, maxMean: by[0].mean, maxWhite: Math.max(...all.map((x) => x.white)), over2pctWhite: all.filter((x) => x.white > 0.02).length, worst: by.slice(0, 3) };
}
