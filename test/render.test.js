// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Game, W, COLS, ROWS, EMPTY, STATIC, CRACKED, BUILD, PLAY, THROUGH, NEEDLE_X, PITCH, HINT, tapeLayout } from '../src/game.js';
import { Renderer, INK, STATIC_INK, rgb } from '../src/render.js';
import { stationList, LIVE } from '../src/stations.js';
import { glyph, FONT } from '../src/font.js';

function scene(height = 360, opts = {}) {
  const g = new Game({ height, seed: 21, menu: false, ...opts });
  for (let i = 0; i < 80 && g.state === BUILD; i++) g.step(20, {});
  return g;
}
const at = (r, g, x, y) => r.buf[(y + r.oy) * r.vw + x + r.ox];
const count = (r, ink) => r.buf.reduce((n, v) => n + (v === ink), 0);

test('colours go through 5-6-5 and come out opaque', () => {
  assert.equal(rgb(255, 255, 255), 0xffffffff);
  assert.equal(rgb(0, 0, 0), 0xff000000);
  assert.equal(rgb(8, 0, 0) & 0xff, 8 | (8 >> 5)); // red keeps 5 bits
  assert.equal(rgb(300, -5, 0), rgb(255, 0, 0));
});

test('every letter the stations and the menu need is in the font', () => {
  const words = ['PLAY', 'NEXT DOOR', 'BALL', 'A MISS COSTS', 'LEFT ALONE', 'WANDERS', 'STAYS', 'SLOW', 'STEADY',
    'QUICK', 'WAITS', 'PLAYS', 'AWAY', 'STOPS', 'SOUND LAG', 'AUTO', 'NONE', '0.1 S', '0.4 S', 'DRAG  TAP  TURN  HOLD', ...stationList().map((st) => st.name)];
  for (const w of words) for (const ch of w) if (ch !== ' ') assert.ok(glyph(ch).some((v) => v), `${ch} in ${w}`);
  assert.equal(glyph('a')[0], glyph('A')[0]);
  assert.equal(glyph('~'), null);
  assert.equal(FONT.length, 64 * 7);
});

test('the whole buffer is painted, inside the window and out', () => {
  for (const [vw, vh, h] of [[240, 300, 300], [240, 533, 533], [260, 600, 560], [533, 300, 300]]) {
    const g = scene(h), r = new Renderer(vw, vh, g);
    r.draw(g);
    for (let i = 0; i < r.buf.length; i++) assert.ok(r.buf[i] >>> 24 === 0xff, `pixel ${i} of ${vw}x${vh} is painted`);
    assert.ok(r.ox >= 0 && r.oy >= 0);
  }
});

test('the wall: bricks, mortar, a crack, a loose brick glowing, static, and light through a hole', () => {
  const g = scene(300);
  g.show.fill(31);
  g.wall[ROWS - 1][3] = EMPTY;
  g.wall[ROWS - 1][5] = CRACKED;
  g.wall[ROWS - 1][7] = STATIC;
  g.loose[ROWS - 1][9] = 1600;
  g.recount();
  const r = new Renderer(240, 300, g);
  r.draw(g);
  const y = (row) => g.WALL_Y + row * g.RH + 4;
  assert.equal(at(r, g, 3 * 15 + 7, y(0)), INK.brick[31], 'a brick, lit by its band');
  assert.equal(at(r, g, 3 * 15, y(0)), INK.mortar, 'mortar between columns');
  for (let row = 0; row < ROWS - 1; row++) for (let c = 1; c < COLS; c++) // the bottom course has holes
    assert.equal(at(r, g, c * 15, y(row)), INK.mortar, 'every course lines up: one band to a column, top to bottom');
  assert.equal(at(r, g, 9 * 15 + 7, y(ROWS - 1)), INK.hot[31], 'loose: glowing');
  assert.equal(at(r, g, 3 * 15 + 7, y(ROWS - 1)), INK.light[23], 'a hole, lit');
  const cracked = [];
  for (let x = 75; x < 90; x++) for (let yy = 0; yy < 9; yy++) cracked.push(at(r, g, x, g.WALL_Y + 6 * 9 + yy));
  assert.ok(cracked.filter((v) => v === INK.mortar).length > 15, 'a crack runs across');
  const noise = new Set();
  for (let x = 106; x < 120; x++) for (let yy = 1; yy < 9; yy++) noise.add(at(r, g, x, g.WALL_Y + 6 * 9 + yy));
  assert.ok(noise.size > 6, 'static is noise');
  // the room under the hole is brighter than under the whole wall
  const room = (x) => at(r, g, x, g.WALL_END + 10) & 0xff;
  assert.ok(room(3 * 15 + 7) > room(12 * 15 + 7));
});

test("the station's name shows through the bricks just after tuning, and through holes always", () => {
  const g = scene(300);
  g.tuned(0, 'FIP');
  const r = new Renderer(240, 300, g);
  r.draw(g);
  const ink = rgb(150 + g.labelMs / 25, 110 + g.labelMs / 30, 70 + g.labelMs / 40);
  assert.ok(count(r, ink) > 30, 'letters in the bricks');
  // no joint in the mortar cuts a letter: every lit pixel of the glyphs is drawn
  const nameTop = g.WALL_Y + Math.floor((ROWS * g.RH - 14) / 2);
  const first = Math.floor((COLS - 3) / 2);
  let want = 0, got = 0;
  for (let li = 0; li < 3; li++) {
    const rows = glyph('FIP'[li]);
    for (let gy = 0; gy < 14; gy++) for (let xin = 3; xin < 13; xin++)
      if ((rows[gy >> 1] >> (4 - ((xin - 3) >> 1))) & 1) { want++; got += at(r, g, (first + li) * 15 + xin, nameTop + gy) === ink; }
  }
  assert.equal(got, want, 'whole letters, over the mortar too');
  g.labelMs = 0;
  for (let r0 = 0; r0 < ROWS; r0++) for (let c = 0; c < COLS; c++) g.wall[r0][c] = EMPTY;
  g.recount();
  r.draw(g);
  assert.ok(count(r, INK.cream) > 40, 'cream letters on the light');
});

test('the menu draws its rows and the legend, and hides the paddle', () => {
  const g = scene(420, { menu: true });
  g.menuOn = true;
  g.stations = [{ name: 'RESONANCE FM', ok: true }];
  g.now = 0;
  const r = new Renderer(240, 420, g);
  r.draw(g);
  assert.ok(count(r, INK.menuOn) > 100, 'the chosen row');
  assert.ok(count(r, INK.menuOff) > 300, 'the others');
  assert.ok(count(r, INK.legend) > 50, 'the legend');
  assert.equal(count(r, INK.padTop), 0, 'no paddle');
});

test('the constellation: two lines when the sound holds, a cloud when nothing comes through', () => {
  const g = scene(300);
  g.state = PLAY; g.ballY = 200;
  g.points = Float32Array.from({ length: 100 }, (_, k) => (k & 1 ? 0.7071 : -0.7071));
  const r = new Renderer(240, 300, g);
  r.draw(g);
  const rowsWithDots = () => {
    const ys = new Set();
    for (let y = 0; y < g.WALL_Y; y++) for (let x = 0; x < W; x++) if (at(r, g, x, y) === INK.white) ys.add(y);
    return ys;
  };
  assert.equal(rowsWithDots().size, 2, 'locked: two lines');
  g.setDry(true);
  r.draw(g);
  assert.ok(rowsWithDots().size > 8, 'no signal: a cloud');
  g.setDry(false);
  g.points = new Float32Array(100).fill(NaN);
  r.draw(g);
  assert.ok(rowsWithDots().size > 8, 'nothing strong enough: a cloud');
});

test('the set: a grille lit by what gets through, the dial with every name, and a needle that never moves', () => {
  const g = scene(489);
  g.stations = stationList();
  g.tuned(3, g.stations[3].name);
  g.lock = 1; g.show.fill(31);
  const r = new Renderer(240, 489, g);
  r.draw(g);
  const slat = (c) => at(r, g, c * 15 + 7, g.GRILLE_Y + 1);
  assert.equal(slat(4), INK.light[0], 'the wall whole: the grille is dark');
  for (let row = 0; row < ROWS; row++) g.wall[row][4] = EMPTY;
  g.recount();
  r.draw(g);
  assert.ok((slat(4) & 0xff) > (slat(9) & 0xff), 'a hole lights its slat');
  const needle = () => { const ys = []; for (let y = g.GLASS_Y + 29; y < g.GLASS_Y + 43; y++) ys.push(at(r, g, NEEDLE_X, y)); return ys; };
  const n0 = needle();
  assert.ok(n0.every((v) => v === n0[0]), 'one line down the scale');
  assert.ok(INK.amber.includes(n0[0]));
  assert.ok(count(r, INK.cream) > 20, 'the tuned station in cream');
  // the tape's names do not run into each other on their row
  const t = tapeLayout(g.stations);
  for (let i = 3; i < t.pos.length; i++) {
    const a = g.stations[i - 3].name.length * 6, b = g.stations[i].name.length * 6;
    assert.ok(t.pos[i] - t.pos[i - 3] > (a + b) / 2 + 4, `${g.stations[i - 3].name} and ${g.stations[i].name}`);
  }
  // between stations: static on the glass, the needle still in its place
  g.needle += PITCH / 2; g.dialHeld = true; g.target = -1;
  g.turn(16, { held: true });
  assert.equal(g.hiss, 1);
  r.draw(g);
  let grey = 0;
  for (let y = g.GLASS_Y; y < g.GLASS_Y + 44; y++) for (let x = 0; x < W; x++) if (STATIC_INK.includes(at(r, g, x, y))) grey++;
  assert.ok(grey > 60, `static on the glass: ${grey}`);
});

test('the radio next door is only seen with the wall down, and turns away between stations', () => {
  const g = scene(489);
  g.stations = stationList({ live: false });
  g.tuned(0, 'NEXT DOOR');
  g.lock = 1;
  const r = new Renderer(240, 489, g);
  // the radio's pixels: those that differ from the same picture drawn without it
  const radioPixels = () => {
    r.seed = 5; r.draw(g);
    const withIt = Uint32Array.from(r.buf);
    const keep = g.state; g.state = 0; r.seed = 5; r.draw(g); g.state = keep;
    let n = 0;
    for (let y = g.WALL_END - 32; y < g.WALL_END; y++) for (let x = 100; x < 140; x++) {
      const i = (y + r.oy) * r.vw + x + r.ox;
      if (withIt[i] !== r.buf[i]) n++;
    }
    return n;
  };
  assert.equal(radioPixels(), 0, 'not while the wall stands');
  for (const row of g.wall) row.fill(EMPTY);
  g.recount(); g.state = PLAY; g.ballY = g.WALL_END + 30;
  g.step(16, {});
  assert.equal(g.state, THROUGH);
  const facing = radioPixels();
  assert.ok(facing > 200, `facing: ${facing}`);
  g.needle += PITCH / 2; g.target = -1; g.dialHeld = true; g.turn(16, { held: true });
  const edge = radioPixels();
  assert.ok(edge > 0 && edge < facing / 4, `edge on between stations: ${edge} of ${facing}`);
});

test('nothing of the ball shows past the paddle: it is lost into the grille', () => {
  const g = scene(489);
  g.state = PLAY; g.ballX = 120; g.ballY = g.SET_Y + 1;
  for (const t of g.trail) { t[0] = 120; t[1] = g.SET_Y + 2; }
  const r = new Renderer(240, 489, g);
  r.draw(g);
  for (let y = g.SET_Y; y < g.H; y++) for (let x = 0; x < W; x++) assert.notEqual(at(r, g, x, y), INK.white);
});

test('every station has a stream address and a name that fits', () => {
  for (const st of LIVE) {
    assert.ok(/^https:\/\//.test(st.url), `${st.name}: https`);
    assert.ok(st.name.length <= 16 && st.name === st.name.toUpperCase());
  }
  const list = stationList();
  assert.equal(list.filter((st) => st.where === 'london').length, 10);
  assert.equal(new Set(LIVE.map((st) => st.url)).size, LIVE.length, 'no station twice');
});

test('the picture is as it was (golden)', () => {
  const g = scene(489);
  g.stations = stationList();
  g.tuned(4, g.stations[4].name);
  let s = 9;
  for (let i = 0; i < 400; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    g.hear({ show: Array.from({ length: COLS }, (_, c) => (s >>> c) & 31), level: new Array(COLS).fill(45), hot: s & 0xffff, loud: 0xffff, dt: 0.02,
      points: Array.from({ length: 100 }, (_, k) => Math.sin(k + i)) });
    g.step(20, {});
  }
  const r = new Renderer(260, 520, g);
  r.seed = 1;
  r.draw(g);
  const hash = createHash('sha256').update(Buffer.from(r.buf.buffer)).digest('hex').slice(0, 16);
  const file = new URL('./fixtures/golden.json', import.meta.url);
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) writeFileSync(file, JSON.stringify({ picture: hash }) + '\n');
  assert.equal(hash, JSON.parse(readFileSync(file)).picture, 'run with UPDATE_GOLDEN=1 after a change to the picture you meant');
});

test('before the first touch the set is off: dark glass and grille, an empty sky, and the line', () => {
  const g = new Game({ height: 489, sound: 'off', seed: 4 });
  g.stations = stationList();
  g.show.fill(31); g.lock = 1;
  for (const row of g.wall) row.fill(EMPTY);
  g.recount();
  const r = new Renderer(240, 489, g);
  r.draw(g);
  assert.equal(at(r, g, 4 * 15 + 7, g.GRILLE_Y + 1), INK.light[0], 'the grille is dark');
  assert.equal(at(r, g, 30, g.GLASS_Y + 20), INK.lamp[0], 'the lamp is out');
  let white = 0, line = 0;
  for (let y = 0; y < g.WALL_Y; y++) for (let x = 0; x < W; x++) {
    const v = at(r, g, x, y);
    if (v === INK.white) white++;
    if (v === INK.menuOff) line++;
  }
  assert.equal(white, 0, 'no stars yet');
  assert.ok(line > 60 && HINT.length * 6 < W, `the line is written: ${line}`);
  g.setSound('on');
  for (let i = 0; i < 30; i++) g.step(16, {});
  g.menuOn = false; g.stats.broken = 3;
  r.draw(g);
  assert.ok((at(r, g, 4 * 15 + 7, g.GRILLE_Y + 1) & 0xff) > 0, 'on: the grille lights');
  let still = 0;
  for (let y = 0; y < g.WALL_Y; y++) for (let x = 0; x < W; x++) still += at(r, g, x, y) === INK.menuOff;
  assert.equal(still, 0, 'and the line has gone');
});

test('stopped in sight: TAP in the air, in the menu amber and nothing else new', () => {
  const g = new Game({ height: 489, seed: 4, menu: false });
  g.setSound('stopped');
  const r = new Renderer(240, 489, g);
  const now = performance.now;
  performance.now = () => 0; // the blink's lit half
  try { r.draw(g); } finally { performance.now = now; }
  let hot = 0;
  for (let y = 0; y < g.WALL_Y; y++) for (let x = 0; x < W; x++) hot += at(r, g, x, y) === INK.menuHot;
  assert.ok(hot > 40, `TAP: ${hot}`);
});

test('PRIVACY is a plate centred in the paddle\'s band, alone there, with the menu up; gone in play', () => {
  for (const h of [300, 351, 430, 533]) {
    const g = new Game({ height: h, seed: 21 });
    assert.ok(g.menuOn);
    const r = new Renderer(240, h, g);
    r.draw(g);
    let left = W, right = -1, others = 0;
    for (let y = g.PAD_Y; y < g.PAD_Y + 16; y++)
      for (let x = 0; x < W; x++) {
        const v = at(r, g, x, y);
        if (v === INK.legend) { left = Math.min(left, x); right = Math.max(right, x); } else if (v !== at(r, g, 0, y) && v !== at(r, g, W - 1, y)) others++;
      }
    assert.ok(right > left, `drawn at ${h}`);
    assert.equal(left + right, W - 1, `centred at ${h}: ${left} to ${right}`);
    assert.equal(others, 0, `nothing else in the band at ${h}`);
    g.menuOn = false;
    r.draw(g);
    let still = 0;
    for (let y = g.PAD_Y + 4; y < g.PAD_Y + 11; y++) for (let x = 99; x < 140; x++) still += at(r, g, x, y) === INK.legend;
    assert.equal(still, 0, 'gone in play');
  }
});
