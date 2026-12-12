// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Draws the app's icons from the game itself: a hole knocked in the wall, and something glimpsed through it.
//   node tools/icon.mjs [OUT_DIR]
import { writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import { Game, COLS, ROWS } from '../src/game.js';
import { Renderer } from '../src/render.js';
import { stationList } from '../src/stations.js';

const CROP = 84; // the square of the game that becomes the icon

export function iconScene() {
  const g = new Game({ height: 300, seed: 7, menu: false });
  for (let i = 0; i < 200; i++) g.step(20, {});
  g.stations = stationList({ live: false });
  g.tuned(0, 'NEXT DOOR');
  g.labelMs = 0; g.label = '';
  g.turn(16, {});
  // a hole in the middle of the wall, ragged at its edges, a brick loose and glowing at its rim
  const hole = [[2, 7], [2, 8], [3, 6], [3, 7], [3, 8], [3, 9], [4, 6], [4, 7], [4, 8], [4, 9], [5, 6], [5, 7], [5, 8], [5, 9],
    [6, 5], [6, 6], [6, 7], [6, 8], [6, 9], [6, 10], [5, 10]];
  for (const [r, c] of hole) g.wall[r][c] = 0;
  g.loose[4][10] = 420; g.wall[2][6] = 2;
  g.recount();
  for (let c = 0; c < COLS; c++) { g.show[c] = 16 + ((c * 7) % 15); g.level[c] = 40 + ((c * 11) % 30); }
  g.lock = 1; g.hiss = 0; g.hotNow = 0;
  g.state = 2; g.ballY = g.SET_Y + 40; g.padX = -100;
  return g;
}

function png(size, g) {
  const r = new Renderer(240, g.H, g);
  r.draw(g);
  r.drawRadio(g); // next door's radio, behind the hole
  // the wall knocked through, the radio a little left of centre in the hole's light
  const x0 = 120 - CROP / 2, y0 = g.WALL_END - CROP + 14;
  const out = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const sx = x0 + Math.floor((x * CROP) / size), sy = y0 + Math.floor((y * CROP) / size);
      const v = r.buf[(sy + r.oy) * r.vw + sx + r.ox];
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
void ROWS;
