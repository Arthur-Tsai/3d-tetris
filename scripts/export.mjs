// 把打包好的單一 HTML 複製到上層資料夾，點兩下就能玩
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
copyFileSync(at('../dist/index.html'), at('../../3D Tetris.html'));
console.log('Exported: 3D Tetris.html');
