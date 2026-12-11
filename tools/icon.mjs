// Draws the app's icons from the game itself: a wall half broken, light coming through.
//   node tools/icon.mjs [OUT_DIR]
import { writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import { Game, THROUGH, COLS, ROWS } from '../src/game.js';
import { Renderer } from '../src/render.js';

export function iconScene() {
  const g = new Game({ height: 240, seed: 7, menu: false });
  for (let i = 0; i < 200; i++) g.step(20, {});
  // holes where the broadcast came through, a few bricks loose and glowing, one cracked
  const holes = [[6, 3], [6, 4], [5, 4], [6, 5], [6, 9], [5, 9], [4, 9], [6, 10], [6, 12], [5, 12], [6, 13]];
  for (const [r, c] of holes) g.wall[r][c] = 0;
  g.loose[4][4] = 1600; g.loose[3][9] = 900; g.loose[5][13] = 1600;
  g.wall[6][7] = 2;
  g.recount();
  for (let c = 0; c < COLS; c++) { g.show[c] = 18 + ((c * 7) % 13); g.level[c] = 40 + ((c * 11) % 30); }
  g.label = 'PARTY WALL';
  g.labelMs = 0;
  g.padX = 120; g.ballX = 132; g.ballY = 150; g.state = 2;
  for (const t of g.trail) { t[0] = 132; t[1] = 150; }
  return g;
}

function png(size, g) {
  const r = new Renderer(240, 240, g);
  r.draw(g);
  const out = new PNG({ width: size, height: size });
  // the square from the air to below the paddle, scaled by nearest pixel
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const sx = Math.floor((x * 240) / size), sy = Math.floor((y * 240) / size);
      const v = r.buf[sy * 240 + sx];
      const o = (y * size + x) * 4;
      out.data[o] = v & 255; out.data[o + 1] = (v >> 8) & 255; out.data[o + 2] = (v >> 16) & 255; out.data[o + 3] = 255;
    }
  return PNG.sync.write(out);
}

const dir = process.argv[2] || 'static';
mkdirSync(dir, { recursive: true });
const g = iconScene();
for (const size of [192, 512]) writeFileSync(`${dir}/icon-${size}.png`, png(size, g));
console.log(`icons written to ${dir}`);
void THROUGH; void ROWS;
