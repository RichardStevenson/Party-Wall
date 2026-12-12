// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, W, COLS, ROWS, EMPTY, BRICK, CRACKED, STATIC, BUILD, SERVE, PLAY, THROUGH, M_PLAY, M_STAYS,
  M_BALL, M_MISS, M_ALONE, M_AWAY, M_LAG, M_COUNT, LAGS, M_ROWS, MENU_LINE, MENU_GAP, BALL_R, PAD_W, NEEDLE_X, PITCH, GLASS_H, H_MIN, H_MAX,
  tapeLayout, hissAt, whistleAt } from '../src/game.js';
import { stationList } from '../src/stations.js';
import { WallFilter } from '../src/dsp.js';
import { Machine } from '../src/machine.js';

const quiet = { show: new Array(COLS).fill(0), hot: 0, loud: 0, dt: 0.02 };
const allLoud = (hot = 0) => ({ show: new Array(COLS).fill(20), hot, loud: 0xffff, dt: 0.02 });

function built(opts = {}) {
  const g = new Game({ menu: false, seed: 99, ...opts });
  for (let i = 0; i < 80 && g.state === BUILD; i++) g.step(20, {});
  return g;
}
const statics = (g) => g.wall.reduce((n, row) => n + Array.from(row).filter((v) => v === STATIC).length, 0);
const types = (g) => g.takeEffects().map((e) => e.type);

test('the wall goes up a brick at a time, then a ball is served', () => {
  const g = new Game({ menu: false, seed: 1 });
  assert.equal(g.state, BUILD);
  assert.equal(g.bricks, 0);
  g.step(100, {});
  assert.ok(g.bricks > 0 && g.bricks < ROWS * COLS);
  // the bottom row first
  assert.ok(g.wall[ROWS - 1].some((v) => v) && g.wall[0].every((v) => !v));
  for (let i = 0; i < 60; i++) g.step(20, {});
  assert.equal(g.bricks, ROWS * COLS);
  assert.ok(g.state === SERVE || g.state === PLAY);
  for (let i = 0; i < 60; i++) g.step(20, {});
  assert.equal(g.state, PLAY, 'nobody at the wheel: the game serves itself');
});

test('a tap serves the ball; a drag moves the paddle, kept inside the room', () => {
  const g = built();
  g.step(10, { tap: { x: 100, y: 200 } }); // the player takes over
  assert.equal(g.state, PLAY);
  const g2 = built();
  g2.robot = false; g2.idleMs = 0;
  const x0 = g2.padWant;
  g2.step(16, { dx: 30 });
  assert.equal(g2.padWant, x0 + 30);
  g2.step(16, { dx: -1000 });
  assert.equal(g2.padWant, PAD_W / 2, 'not past the left wall');
  for (let i = 0; i < 20; i++) g2.step(16, {});
  assert.equal(g2.padX, PAD_W / 2);
  g2.step(16, { dx: 5000 });
  assert.equal(g2.padWant, W - PAD_W / 2);
});

test('stone cracks at the first hit and breaks at the second; a loose brick lets the ball straight through', () => {
  const g = built();
  const r = ROWS - 1, c = 4;
  assert.equal(g.meet(r, c), true, 'stone turns the ball back');
  assert.equal(g.wall[r][c], CRACKED);
  assert.deepEqual(types(g).filter((t) => t === 'strike').length, 1, 'stone knocks');
  assert.equal(g.meet(r, c), true);
  assert.equal(g.wall[r][c], EMPTY);
  assert.ok(g.takeEffects().some((e) => e.type === 'burst' && e.cols[0] === c && e.amount === 1), 'a broken brick lets its band through');
  g.loose[r][5] = 800;
  assert.equal(g.meet(r, 5), false, 'loose: straight through');
  assert.equal(g.wall[r][5], EMPTY);
  assert.equal(g.stats.pierced, 1);
  g.wall[r][6] = STATIC;
  assert.equal(g.meet(r, 6), false, 'static crumbles at a touch');
  assert.equal(g.stats.staticHit, 1);
  assert.equal(g.bricks, ROWS * COLS - 3);
});

test('an onset loosens the lowest standing brick of its column, once, then the column rests', () => {
  const g = built();
  g.hear(allLoud(1 << 3));
  g.step(16, {});
  assert.ok(g.loose[ROWS - 1][3] > 0, 'the exposed brick comes loose');
  assert.equal(g.loose[ROWS - 2][3], 0);
  assert.equal(g.stats.loosened, 1);
  g.hear(allLoud(1 << 3)); // still hot: not a new onset
  g.step(16, {});
  assert.equal(g.stats.loosened, 1);
  for (let t = 0; t < 1700; t += 20) { g.hear(allLoud(0)); g.step(20, {}); }
  assert.equal(g.loose[ROWS - 1][3], 0, 'loose for 1.6 s');
  g.hear(allLoud(1 << 3));
  g.step(16, {});
  assert.equal(g.loose[ROWS - 1][3], 0, 'the column rests a moment');
  for (let t = 0; t < 1000; t += 20) { g.hear(allLoud(0)); g.step(20, {}); }
  g.hear(allLoud(1 << 3));
  g.step(16, {});
  assert.ok(g.loose[ROWS - 1][3] > 0, 'and then it can come loose again');
  // the exposed brick of a column with holes in it is the lowest one left
  for (let r = 3; r < ROWS; r++) g.wall[r][9] = EMPTY;
  g.recount();
  g.hear(allLoud(1 << 9));
  g.step(16, {});
  assert.ok(g.loose[2][9] > 0);
  // static does not come loose
  g.wall[ROWS - 1][11] = STATIC;
  g.hear(allLoud(1 << 11));
  g.step(16, {});
  assert.equal(g.loose[ROWS - 1][11], 0);
});

test('a band left silent for eight seconds grows a brick back, but only one the station has used', () => {
  const g = built();
  for (const c of [2, 7]) { g.wall[ROWS - 1][c] = EMPTY; g.wall[ROWS - 2][c] = EMPTY; }
  g.recount();
  g.state = PLAY; g.ballY = g.PAD_Y - 50; g.ballVx = 0; g.ballVy = 1; // a ball in play that hits nothing
  g.hear({ ...allLoud(), loud: 1 << 2 });
  g.step(20, {});
  const before = g.bricks;
  for (let t = 0; t < 7800; t += 20) { g.hear(quiet); g.ballY = g.PAD_Y - 50; g.step(20, {}); }
  assert.equal(g.bricks, before, 'not before eight seconds');
  for (let t = 0; t < 400; t += 20) { g.hear(quiet); g.ballY = g.PAD_Y - 50; g.step(20, {}); }
  assert.equal(g.count[2], ROWS - 1, 'band 2 was heard and went quiet: a brick back');
  assert.equal(g.count[7], ROWS - 2, 'band 7 was never heard: nothing grows');
  for (let t = 0; t < 4100; t += 20) { g.hear(quiet); g.ballY = g.PAD_Y - 50; g.step(20, {}); }
  assert.equal(g.count[2], ROWS, 'and another four seconds after');
});

test('nothing regrows while a retune is under way or the signal is gone', () => {
  const g = built();
  g.wall[ROWS - 1][2] = EMPTY; g.recount();
  g.state = PLAY; g.ballVx = 0; g.ballVy = 1;
  g.hear({ ...allLoud(), loud: 1 << 2 }); g.step(20, {});
  g.setDry(true);
  for (let t = 0; t < 9000; t += 20) { g.hear(quiet); g.ballY = g.PAD_Y - 50; g.step(20, {}); }
  assert.equal(g.count[2], ROWS - 1, 'dry: nothing grows');
  g.setDry(false);
  g.retune(1);
  g.hear(quiet); g.ballY = g.PAD_Y - 50; g.step(20, {});
  assert.equal(g.count[2], ROWS - 1, 'retuning: nothing grows');
});

test('no signal at all: the wall turns to static, a brick a second, and it can be walked through', () => {
  const g = built();
  g.state = PLAY; g.ballVx = 0; g.ballVy = 1;
  g.setDry(true);
  for (let t = 0; t < 1400; t += 20) { g.ballY = g.PAD_Y - 50; g.step(20, {}); }
  assert.equal(statics(g), 0, 'a moment first');
  for (let t = 0; t < 4000; t += 20) { g.ballY = g.PAD_Y - 50; g.step(20, {}); }
  assert.ok(statics(g) >= 3 && statics(g) <= 5, `a brick a second: ${statics(g)}`);
  g.setDry(false);
  const n = statics(g);
  for (let t = 0; t < 3000; t += 20) { g.ballY = g.PAD_Y - 50; g.step(20, {}); }
  assert.equal(statics(g), n, 'the signal back: it stops');
});

test('a break in reception shakes one brick to static, unless next door is retuning', () => {
  const g = built();
  g.gap();
  assert.equal(statics(g), 1);
  g.retune(1);
  g.gap();
  assert.equal(statics(g), 1);
});

test('a lost ball costs as many bricks as the menu says', () => {
  for (const miss of [0, 1, 3]) {
    const g = built({ settings: { miss } });
    for (let c = 0; c < COLS; c++) g.wall[0][c] = EMPTY;
    g.recount();
    const before = g.bricks;
    g.state = PLAY; g.robot = false; g.idleMs = 0; g.padX = g.padWant = 30;
    g.ballX = 200; g.ballY = g.PAD_Y; g.ballVx = 0; g.ballVy = 300;
    for (let i = 0; i < 20 && g.state === PLAY; i++) g.step(20, {});
    assert.equal(g.state, SERVE);
    assert.equal(g.stats.missed, 1);
    assert.equal(g.bricks, before + miss, `a miss costs ${miss}`);
    assert.ok(g.takeEffects().some((e) => e.type === 'strike' && e.hz === 62), 'a thud');
  }
});

test('the ball comes off the paddle by where it lands, and never faster than the wall allows', () => {
  const g = built();
  g.state = PLAY; g.robot = false; g.idleMs = 0;
  for (const off of [-20, 0, 20]) {
    g.padX = g.padWant = 120;
    g.ballX = 120 + off; g.ballY = g.PAD_Y - 6; g.ballVx = 0; g.ballVy = 200;
    g.step(20, {});
    assert.ok(g.ballVy < 0, 'back up');
    assert.equal(Math.sign(Math.round(g.ballVx)), Math.sign(off), `off ${off}: vx ${g.ballVx}`);
    assert.ok(Math.abs(Math.hypot(g.ballVx, g.ballVy) - g.speed()) < 1e-6);
  }
  assert.ok(g.takeEffects().some((e) => e.type === 'burst' && e.cols.join() === '0,1,2'), 'the bass next door answers');
  // faster as the wall comes down, and by the menu's setting
  const full = g.speed();
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) g.wall[r][c] = EMPTY;
  g.wall[0][0] = BRICK; g.recount();
  assert.ok(g.speed() > full * 1.4);
  g.settings.ball = 0; const slow = g.speed();
  g.settings.ball = 2; assert.ok(g.speed() > slow * 1.5);
});

test('the wall down is a radio: a drag anywhere turns the dial, a tap puts the wall back', () => {
  const g = built();
  g.stations = stationList({ live: false });
  g.tuned(0, 'NEXT DOOR');
  for (let r = 0; r < ROWS; r++) g.wall[r].fill(EMPTY);
  g.wall[0][0] = BRICK; g.recount();
  g.state = PLAY; g.robot = false; g.idleMs = 0;
  g.ballX = 5; g.ballY = g.WALL_Y + g.RH + 4; g.ballVx = 0; g.ballVy = -200;
  g.loose[0][0] = 1000;
  g.step(20, {});
  assert.equal(g.state, THROUGH);
  assert.equal(g.through, true);
  const fx = g.takeEffects();
  assert.ok(fx.some((e) => e.type === 'wall' && e.through === true), 'the station plays whole');
  const n0 = g.needle;
  for (let i = 0; i < 10; i++) g.step(16, { dx: -5, held: 'play' }); // dragging the tape left reads on
  assert.equal(g.needle, n0 + 50);
  assert.equal(g.padWant, W / 2, 'the paddle is not steered');
  g.step(16, { lift: { zone: 'play', vx: 0 } });
  for (let i = 0; i < 100; i++) g.step(16, {});
  assert.equal(g.needle, tapeLayout(g.stations).pos[1], 'it settles on the nearest station');
  assert.ok(g.takeEffects().some((e) => e.type === 'choose' && e.index === 1), 'and asks for it');
  g.step(16, { tap: { x: 100, y: 200 } });
  assert.equal(g.state, BUILD);
  assert.equal(g.through, false);
});

test('left alone, the cleared wall comes back after a while', () => {
  const g = built({ settings: { wanders: true } });
  for (let r = 0; r < ROWS; r++) g.wall[r].fill(EMPTY);
  g.recount();
  g.state = PLAY;
  g.step(20, {});
  assert.equal(g.state, THROUGH);
  for (let t = 0; t < 16500 && g.state === THROUGH; t += 100) g.step(100, {});
  assert.equal(g.state, BUILD, 'the robot leaves it 16 s');
  assert.ok(g.takeEffects().some((e) => e.type === 'retune'), 'and next door finds something else');
});

test('skip retunes: the dial asks for the next station at once, while it slides there; a retune names it', () => {
  const g = built();
  g.stations = stationList({ live: false });
  g.tuned(0, 'NEXT DOOR');
  const { pos } = tapeLayout(g.stations);
  g.step(16, { skip: 1 });
  const fx = g.takeEffects();
  assert.ok(fx.some((e) => e.type === 'retune' && e.step === 1));
  assert.equal(g.target, 1);
  let chosen = fx.filter((e) => e.type === 'choose');
  for (let i = 0; i < 120; i++) { g.step(16, {}); chosen = chosen.concat(g.takeEffects().filter((e) => e.type === 'choose')); }
  assert.equal(g.needle, pos[1]);
  assert.deepEqual(chosen.map((e) => e.index), [1], 'asked for once, straight away');
  g.tuned(1, 'UPSTAIRS');
  g.step(16, { skip: -1 });
  assert.equal(g.target, 0);
  g.sounded.fill(1);
  g.tuned(3, 'Fip groove');
  assert.equal(g.label, 'FIP GROOVE');
  assert.equal(g.now, 3);
  assert.ok(g.labelMs > 2000);
  assert.ok(g.sounded.every((v) => !v), 'a new station has not been heard yet');
  g.tuned(0, 'A NAME LONGER THAN SIXTEEN');
  assert.equal(g.label.length, 16);
});

test('the menu: tap a row to change it; it starts the game, and the settings come out', () => {
  const g = new Game({ height: 420, seed: 3 });
  assert.equal(g.menuOn, true);
  const tap = (row) => ({ tap: { x: 150, y: g.MENU_Y + g.MENU_GAP * MENU_LINE[row] + 6 } });
  assert.equal(g.settings.away, false, 'out of sight, quiet: the default');
  for (const [row, key, want] of [[M_STAYS, 'wanders', true], [M_BALL, 'ball', 2], [M_MISS, 'miss', 3], [M_ALONE, 'waits', true], [M_AWAY, 'away', true], [M_LAG, 'lag', 'auto+30']]) {
    g.step(16, tap(row));
    assert.equal(g.settings[key], want, `row ${row}`);
    const s = g.takeEffects().find((e) => e.type === 'settings');
    assert.equal(s.settings[key], want);
  }
  g.step(16, tap(M_BALL));
  assert.equal(g.settings.ball, 0, 'round again');
  assert.equal(g.menuRowAt(10, g.MENU_Y - 30), -1);
  assert.equal(g.menuRowAt(10, g.MENU_Y + g.MENU_GAP * M_ROWS + 10), -1);
  assert.ok(g.MENU_Y > g.WALL_END && g.MENU_Y + g.MENU_GAP * (M_ROWS - 1) + 14 < g.PAD_Y, 'the menu fits the room');
  g.step(16, tap(M_PLAY));
  assert.equal(g.menuOn, false);
});

test('the menu by keys; Home opens it in play, and the game waits', () => {
  const g = built({ menu: true });
  assert.equal(g.menuOn, true);
  g.step(16, { rows: 2 });
  assert.equal(g.menuRow, 2);
  g.step(16, { rows: 10 });
  assert.equal(g.menuRow, M_ROWS - 1);
  g.step(16, { rows: -20 });
  assert.equal(g.menuRow, M_PLAY);
  g.step(16, { select: true });
  assert.equal(g.menuOn, false);
  for (let i = 0; i < 100 && g.state !== PLAY; i++) g.step(20, {});
  g.step(16, { home: true });
  assert.equal(g.menuOn, true);
  const [x, y] = [g.ballX, g.ballY];
  for (let i = 0; i < 20; i++) g.step(20, {});
  assert.deepEqual([g.ballX, g.ballY], [x, y], 'the ball waits');
  g.step(16, { rows: 1 }); g.step(16, { select: true }); // NEXT DOOR: wanders
  assert.equal(g.settings.wanders, true);
  // the dial still turns with the menu open
  g.stations = stationList({ live: false });
  g.tuned(0, 'NEXT DOOR');
  g.step(16, { tap: { x: 200, y: g.GLASS_Y + 10 } });
  assert.equal(g.target, 1);
});

test('the menu gives way to the game after 30 s, unless it was told to wait', () => {
  const g = new Game({ seed: 4 });
  for (let t = 0; t < 31000; t += 100) g.step(100, {});
  assert.equal(g.menuOn, false);
  const h = new Game({ seed: 4, settings: { waits: true } });
  for (let t = 0; t < 31000; t += 100) h.step(100, {});
  assert.equal(h.menuOn, true);
});

test('a touch takes the game from the robot; 20 s alone gives it back', () => {
  const g = built();
  assert.equal(g.robot, true);
  g.step(16, { dx: 1 });
  assert.equal(g.robot, false);
  for (let t = 0; t < 19000; t += 100) g.step(100, {});
  assert.equal(g.robot, false);
  for (let t = 0; t < 1500; t += 100) g.step(100, {});
  assert.equal(g.robot, true);
});

// the phones: an SE with its bars, an iPhone, a Pixel, a Pixel installed; and the ends of the range
const HEIGHTS = [300, 330, 351, 409, 489, 533, 560];

test('every screen: the room is the same, the zones add up, and the set has room for the dial', () => {
  for (const h of [100, ...HEIGHTS, 900]) {
    const g = new Game({ height: h, menu: false });
    assert.ok(g.H >= H_MIN && g.H <= H_MAX);
    const air = g.WALL_Y, wall = g.WALL_END - g.WALL_Y, room = g.PAD_Y - g.WALL_END, set = g.H - g.SET_Y;
    assert.equal(air + wall + room + 16 + set, g.H, `zones add up at ${g.H}`);
    assert.ok(room === 150 || (g.H < 330 && room === 132), `the room is fixed (${room} at ${g.H})`);
    assert.equal(wall, ROWS * g.RH);
    assert.ok(air >= 26, `air ${air} at ${g.H}`);
    assert.ok(set >= 56, `set ${set} at ${g.H}`);
    assert.ok(g.GLASS_Y > g.SET_Y && g.GRILLE_Y >= g.GLASS_Y + GLASS_H && g.GRILLE_Y + 8 <= g.H, `the glass and the grille fit at ${g.H}`);
    assert.ok(g.H - (g.GLASS_Y + GLASS_H) >= 11, `the thumb has room under the dial at ${g.H}`);
    assert.ok(g.H - g.GRIP_Y <= 48, 'no dead grip');
    assert.ok(g.MENU_Y > g.WALL_END && g.MENU_Y + g.MENU_GAP * (M_ROWS - 1) + 14 < g.PAD_Y);
  }
  // the phone's own bars come out of the air and the grip, not the room
  const a = new Game({ height: 489, menu: false }), b = new Game({ height: 489, menu: false, inset: { top: 20, bottom: 14 } });
  assert.equal(b.PAD_Y - b.WALL_END, a.PAD_Y - a.WALL_END);
  assert.ok(b.WALL_Y >= 46 && b.H - b.GRIP_Y >= 24 + 14);
  const g = built({ height: 533 });
  g.ballY = g.PAD_Y - 20;
  g.resize(351);
  assert.ok(g.ballY < g.PAD_Y && g.ballY > g.WALL_END, 'a ball in the room stays in the room');
});

// The feel: the ball takes the same time from the wall to the paddle on every phone, and it is quick enough.
function descent(h, bricksGone = 0, ball = 1) {
  const g = new Game({ height: h, menu: false, settings: { ball } });
  for (let i = 0; i < 80 && g.state === BUILD; i++) g.step(20, {});
  for (let i = 0; i < bricksGone; i++) g.wall[Math.floor(i / COLS)][i % COLS] = EMPTY;
  g.recount();
  const v = g.speed(), vy = Math.sqrt(v * v - (0.45 * v) ** 2);
  return (g.PAD_Y - g.WALL_END) / vy; // seconds, at the serve's angle
}
test('the ball falls from the wall to the paddle in about a second on every phone, quicker as the wall goes', () => {
  const full = [351, 409, 489, 533].map((h) => descent(h));
  for (const t of full) assert.ok(t >= 0.85 && t <= 1.05, `a whole wall: ${t.toFixed(3)} s`);
  assert.ok(Math.max(...full) / Math.min(...full) < 1.05, 'the same on every phone');
  for (const h of [351, 409, 489, 533]) {
    const t = descent(h, ROWS * COLS - 1);
    assert.ok(t >= 0.58 && t <= 0.70, `nearly clear: ${t.toFixed(3)} s`);
    assert.ok(descent(h, ROWS * COLS - 1, 2) >= 0.45, 'QUICK is still playable');
    assert.ok(descent(h, 0, 0) <= 1.3, 'SLOW is not dull');
  }
});

test('a missed ball is gone soon after it passes the paddle, into the grille', () => {
  const g = built({ height: 489 });
  g.state = PLAY; g.robot = false; g.idleMs = 0; g.robotOnly = false;
  g.padX = g.padWant = 30;
  g.ballX = 200; g.ballY = g.PAD_Y + 1; g.ballVx = 0; g.ballVy = g.speed();
  let ms = 0;
  while (g.state === PLAY && ms < 1000) { g.step(10, {}); ms += 10; }
  assert.equal(g.state, SERVE);
  assert.ok(ms <= 150, `lost after ${ms} ms`);
});

test('the serve leaves the way the paddle last went', () => {
  for (const dir of [1, -1]) {
    const g = built();
    g.step(16, { dx: dir * 3 });
    g.step(16, { tap: { x: 120, y: 200 } });
    assert.equal(g.state, PLAY);
    assert.equal(Math.sign(g.ballVx), dir);
  }
});

test('the same seed plays the same game', () => {
  const play = () => {
    const g = new Game({ menu: false, seed: 1234, robotOnly: true });
    let s = 5;
    for (let i = 0; i < 3000; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      g.hear({ show: new Array(COLS).fill(s % 32), hot: (s >>> 7) & 0xffff & (s >>> 13), loud: s >>> 16, dt: 0.02 });
      g.step(20, {});
    }
    return JSON.stringify([g.wall, g.ballX, g.ballY, g.stats]);
  };
  assert.equal(play(), play());
});

// the whole thing, as it runs: the machine next door, through the filter, into the game, nobody at the wheel
test('five minutes of self-play with the machine next door', () => {
  const sr = 24000, g = new Game({ menu: false, seed: 77, robotOnly: true, height: 360 });
  const reps = [];
  const f = new WallFilter(sr, { onPair: (w) => reps.push({ show: Array.from(w.show), level: Array.from(w.level), hot: w.hot, loud: w.loud, dt: w.dt, points: Array.from(w.points), lock: w.lock }) });
  const m = new Machine(sr, 0), buf = new Float64Array(480), out = new Float64Array(480);
  let lowest = Infinity, highest = -Infinity, clears = 0, wasThrough = false;
  for (let t = 0; t < 300000; t += 20) {
    m.render(buf);
    f.process(buf, null, out, null);
    for (const r of reps.splice(0)) g.hear(r);
    g.step(20, {});
    for (const e of g.takeEffects()) {
      if (e.type === 'wall') f.setWall(e.counts, e.through);
      if (e.type === 'burst') e.cols.forEach((c) => f.burst(c, e.amount));
      if (e.type === 'strike') f.strike(e.hz, e.amp, e.fall);
      if (e.type === 'retune') { m.select(Math.floor(Math.random() * 3)); g.tuned(0, 'NEXT DOOR'); }
    }
    for (const v of [g.ballX, g.ballY, g.padX]) assert.ok(Number.isFinite(v));
    if (g.state === PLAY) {
      assert.ok(g.ballX >= -BALL_R && g.ballX <= W + BALL_R, `ball x ${g.ballX}`);
      lowest = Math.min(lowest, g.ballY); highest = Math.max(highest, g.ballY);
    }
    if (g.through && !wasThrough) clears++;
    wasThrough = g.through;
  }
  const s = g.stats;
  assert.ok(lowest >= g.WALL_Y - 1, `the ball stays under the air (${lowest})`);
  assert.ok(s.loosened > 200, `onsets loosen bricks: ${s.loosened}`);
  assert.ok(s.broken > 60, `bricks broken: ${s.broken}`);
  assert.ok(s.pierced > 10, `some straight through: ${s.pierced}`);
  assert.ok(s.paddle > 50, `the robot returns the ball: ${s.paddle}`);
  assert.ok(s.missed < s.paddle / 5, `and rarely misses: ${s.missed} of ${s.paddle}`);
  console.log(`  five minutes: ${s.broken} broken (${s.pierced} straight through), ${s.loosened} loosened, ${s.paddle} returns, ${s.missed} lost, ${clears} walls cleared, ${s.regrown} regrown`);
});

test('a finger held still opens the menu only with no ball in flight; a key opens it any time', () => {
  const g = built();
  g.robot = false;
  g.launch();
  assert.equal(g.state, PLAY);
  g.step(16, { hold: true });
  assert.equal(g.menuOn, false, 'mid-rally a thumb rests: no menu');
  g.step(16, { home: true });
  assert.equal(g.menuOn, true, 'escape still works');
  g.menuOn = false;
  g.state = SERVE;
  g.step(16, { hold: true });
  assert.equal(g.menuOn, true, 'waiting to serve: a hold is the menu');
});

test('PLAY knocks twice, past the wall: something to set the volume by', () => {
  const g = new Game({ seed: 3 });
  g.step(16, { tap: { x: 60, y: g.MENU_Y + 6 } });
  const knocks = g.takeEffects().filter((e) => e.type === 'strike' && e.hz === 330);
  assert.equal(knocks.length, 1);
  assert.equal(knocks[0].again, 180, 'twice: the second a beat after the first is heard');
  assert.equal(knocks[0].sure, true, 'held until the sound is ready');
});

test('the browser stopped the sound in sight: the ball waits until it is back', () => {
  const g = built();
  g.robot = false; g.idleMs = 0;
  g.launch();
  g.setSound('stopped');
  const at = [g.ballX, g.ballY];
  for (let i = 0; i < 30; i++) g.step(16, {});
  assert.deepEqual([g.ballX, g.ballY], at);
  assert.equal(g.state, PLAY);
  g.setSound('on');
  g.step(16, {});
  assert.notDeepEqual([g.ballX, g.ballY], at);
  // nor is a ball served into silence
  const h = built();
  h.state = SERVE; h.robot = false; h.setSound('stopped');
  for (let i = 0; i < 300; i++) h.step(16, {});
  assert.equal(h.state, SERVE);
});

test('the line in the air: on the first screen, gone with the first brick or after a while, back with the menu', () => {
  const g = new Game({ seed: 3, sound: 'off' });
  assert.equal(g.hinting, true);
  assert.equal(g.warm, 0, 'the set starts off');
  g.setSound('on');
  for (let i = 0; i < 30; i++) g.step(16, {});
  assert.equal(g.warm, 1, 'and warms up');
  g.menuOn = false;
  assert.equal(g.hinting, true);
  g.stats.broken = 1;
  assert.equal(g.hinting, false);
  g.menuOn = true;
  assert.equal(g.hinting, true);
  const h = built();
  h.state = PLAY; h.robot = false;
  h.hintMs = 100;
  for (let i = 0; i < 10; i++) { h.step(16, {}); if (h.state !== PLAY) { h.state = PLAY; } }
  assert.equal(h.hintMs, 0);
  assert.equal(h.hinting, false);
});

test('the way to what is counted: on the grip with the menu and on the first screen, and a tap on it opens the page', () => {
  for (const h of [300, 340, 400, 489, 560]) {
    const g = new Game({ height: h });
    assert.ok(g.LINK_Y === null || (g.LINK_Y >= g.GRIP_Y && g.LINK_Y + 7 <= g.H - g.insetBottom), `on the grip at ${h}`);
    let seen = false;
    for (let t = 0; t < 9000 && !seen; t += 100) { g.step(100, {}); seen = g.linkY() !== null; }
    assert.ok(seen || g.LINK_Y === null, `shown at ${h}`);
    if (!seen) continue;
    g.takeEffects();
    g.step(16, { tap: { x: 120, y: g.linkY() + 3 } });
    assert.ok(g.takeEffects().some((e) => e.type === 'privacy'), `opens the page at ${h}`);
    assert.ok(g.menuOn, 'and nothing else happens');
  }
});

test('VISITS: tapped, it stops counting; a browser that asks not to be tracked is never counted, whatever is tapped', () => {
  const g = new Game({});
  assert.equal(g.settings.counted, true);
  g.menuSelect(M_COUNT);
  assert.equal(g.settings.counted, false);
  g.menuSelect(M_COUNT);
  assert.equal(g.settings.counted, true);
  g.notTracked = true;
  g.menuSelect(M_COUNT);
  assert.equal(g.settings.counted, true, 'the browser\'s no stands; the row says NOT COUNTED');
});
