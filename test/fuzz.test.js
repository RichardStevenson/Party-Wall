// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Fuzzing the rules: many seeds of random input, frame-time spikes, resizes, stations failing, sound stopping, the
// menu opening and closing, and long stretches of self-play. After every step: nothing has escaped the screen,
// nothing is NaN, the wall's counts are its bricks, and nothing is stuck.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, W, COLS, ROWS, EMPTY, BUILD, SERVE, PLAY, THROUGH, PAD_W, BALL_R, H_MIN, H_MAX, tapeLayout } from '../src/game.js';
import { stationList } from '../src/stations.js';
import { Renderer } from '../src/render.js';

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function check(g, where) {
  const say = (what) => `${where}: ${what} (state ${g.state}, H ${g.H}, ball ${g.ballX},${g.ballY} v ${g.ballVx},${g.ballVy})`;
  for (const v of [g.ballX, g.ballY, g.ballVx, g.ballVy, g.padX, g.padWant, g.needle, g.vel, g.hiss, g.whistle, g.warm])
    assert.ok(Number.isFinite(v), say('a NaN or infinity'));
  assert.ok([BUILD, SERVE, PLAY, THROUGH].includes(g.state), say('a state that is not one'));
  assert.ok(g.padX >= PAD_W / 2 - 1 && g.padX <= W - PAD_W / 2 + 1, say('the paddle off the screen'));
  if (g.state === PLAY) {
    assert.ok(g.ballX >= -BALL_R && g.ballX <= W + BALL_R, say('the ball through a side wall'));
    assert.ok(g.ballY >= g.WALL_Y - BALL_R - 1 && g.ballY <= g.LOSE_Y + 8, say('the ball out of the room'));
    assert.ok(Math.abs(g.ballVy) > 1, say('the ball with no way up or down'));
  }
  let n = 0;
  for (let c = 0; c < COLS; c++) {
    let k = 0;
    for (let r = 0; r < ROWS; r++) k += g.wall[r][c] !== EMPTY;
    assert.equal(g.count[c], k, say(`column ${c} miscounted`));
    n += k;
  }
  assert.equal(g.bricks, n, say('bricks miscounted'));
  if (g.stations.length) {
    const t = tapeLayout(g.stations);
    assert.ok(g.needle >= t.lo - 0.001 && g.needle <= t.hi + 0.001, say('the needle off the tape'));
  }
  assert.ok(g.bits.length <= 40, say('too many bits'));
  assert.ok(g.hiss >= 0 && g.hiss <= 1 && g.warm >= 0 && g.warm <= 1, say('a level out of range'));
}

function randomInput(rand, g) {
  const r = rand(), inp = {};
  if (r < 0.35) inp.dx = (rand() - 0.5) * 120;
  else if (r < 0.45) { inp.dial = (rand() - 0.5) * 80; inp.held = 'dial'; }
  else if (r < 0.5) inp.lift = { zone: rand() < 0.5 ? 'dial' : 'play', vx: (rand() - 0.5) * 6000 };
  else if (r < 0.56) inp.tap = { x: rand() * W, y: rand() * g.H };
  else if (r < 0.58) inp.hold = true;
  else if (r < 0.59) inp.home = true;
  else if (r < 0.61) inp.skip = rand() < 0.5 ? 1 : -1;
  else if (r < 0.63) inp.rows = rand() < 0.5 ? 1 : -1;
  else if (r < 0.64) inp.select = true;
  else if (r < 0.66) inp.wheel = (rand() - 0.5) * 200;
  if (rand() < 0.1) inp.held = rand() < 0.5 ? 'play' : 'dial';
  return inp;
}

test('fuzz: random hands, spikes, resizes, failing stations and stopped sound, over 60 seeds', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const rand = rng(seed * 7919);
    const g = new Game({ height: H_MIN + rand() * (H_MAX - H_MIN), seed, menu: rand() < 0.5, sound: 'on' });
    g.stations = stationList();
    g.tuned(Math.floor(rand() * g.stations.length), 'X');
    for (let i = 0; i < 4000; i++) {
      const roll = rand();
      let ms = 16;
      if (roll < 0.01) ms = 120 + rand() * 4000; // a stall in the page: clamped
      else if (roll < 0.05) ms = rand() * 60;
      else if (roll < 0.06) ms = 0;
      if (rand() < 0.003) g.resize(H_MIN - 50 + rand() * (H_MAX - H_MIN + 100), { top: rand() * 30, bottom: rand() * 30 });
      if (rand() < 0.005) g.stations[Math.floor(rand() * g.stations.length)].ok = rand() < 0.5;
      if (rand() < 0.002) g.lost();
      if (rand() < 0.004) g.setSound(['on', 'stopped', 'off'][Math.floor(rand() * 3)]);
      if (rand() < 0.003) g.setDry(rand() < 0.5);
      if (rand() < 0.002) g.gap();
      if (rand() < 0.02) {
        const show = Array.from({ length: COLS }, () => Math.floor(rand() * 32));
        g.hear({ show, level: show.map((v) => v * 3), loud: Math.floor(rand() * 65536), hot: Math.floor(rand() * 65536), dt: 0.02,
          lock: rand(), points: Array.from({ length: 100 }, () => (rand() < 0.1 ? NaN : rand() * 2 - 1)) });
      }
      if (rand() < 0.002) g.tuned(Math.floor(rand() * g.stations.length), 'Y');
      g.step(ms, randomInput(rand, g));
      for (const e of g.takeEffects()) assert.ok(typeof e.type === 'string');
      check(g, `seed ${seed} step ${i}`);
    }
  }
});

test('fuzz: the picture draws anything the rules get into, at any size', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const rand = rng(seed * 104729);
    const g = new Game({ height: H_MIN + rand() * (H_MAX - H_MIN), seed, menu: false });
    g.stations = stationList();
    const r = new Renderer(240 + Math.floor(rand() * 200), g.H + Math.floor(rand() * 100), g);
    for (let i = 0; i < 600; i++) {
      g.step(16 + rand() * 30, randomInput(rand, g));
      if (rand() < 0.02) g.setSound(['on', 'stopped', 'off'][Math.floor(rand() * 3)]);
      if (rand() < 0.01) { for (const row of g.wall) row.fill(EMPTY); g.recount(); }
      if (i % 10 === 0) r.draw(g);
    }
  }
});

test('soak: an hour of self-play on each of 8 seeds: walls clear, nothing sticks', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const g = new Game({ menu: false, seed: seed * 31, robotOnly: true, height: [300, 351, 427, 489, 533, 560][seed % 6] });
    g.stations = stationList({ live: false });
    g.tuned(0, 'NEXT DOOR');
    const rand = rng(seed);
    let inState = 0, last = g.state, longest = 0;
    for (let t = 0; t < 3600 * 1000; t += 20) {
      if (t % 100 === 0) {
        const show = Array.from({ length: COLS }, (_, c) => Math.floor(10 + 20 * Math.abs(Math.sin(t / 900 + c))));
        g.hear({ show, loud: 0xffff, hot: rand() < 0.2 ? 1 << Math.floor(rand() * COLS) : 0, dt: 0.1, lock: 0.6 });
      }
      g.step(20, {});
      g.takeEffects();
      if (g.state === last) inState += 20; else { longest = Math.max(longest, inState); inState = 0; last = g.state; }
      if (t % 1000 === 0) check(g, `soak ${seed} at ${t / 1000}s`);
    }
    longest = Math.max(longest, inState);
    assert.ok(g.stats.cleared >= 3, `seed ${seed}: only ${g.stats.cleared} walls cleared in an hour`);
    assert.ok(longest < 20 * 60 * 1000, `seed ${seed}: stuck in one state for ${(longest / 60000).toFixed(1)} minutes`);
  }
});
