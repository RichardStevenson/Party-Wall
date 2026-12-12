// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Sound that reaches the ears late (a Bluetooth speaker): the ball's sounds are played that much early, so that
// they are heard as it touches; every touch sounds once and only once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, COLS, BUILD, PLAY, LAGS } from '../src/game.js';
import { stationList } from '../src/stations.js';

// a robot game with sound `lag` ms late; returns each touch, with when its sound was played
function play(lag, seed, seconds = 240) {
  const g = new Game({ menu: false, seed, robotOnly: true, height: 489 });
  g.stations = stationList({ live: false });
  g.tuned(0, 'NEXT DOOR');
  g.setLag(lag);
  const touches = [], sounds = [];
  const meet = g.meet.bind(g);
  g.meet = (r, c) => { touches.push({ key: `b${r},${c}`, at: g.clock }); return meet(r, c); };
  let paddles = 0;
  for (let t = 0; t < seconds * 1000; t += 16) {
    if (t % 96 === 0) {
      const show = Array.from({ length: COLS }, (_, c) => 12 + ((c * 5 + t / 96) % 18));
      g.hear({ show, loud: 0xffff, hot: (t / 96) % 7 === 0 ? 1 << ((t / 96) % COLS) : 0, dt: 0.096, lock: 0.6 });
    }
    g.step(16, {});
    if (g.stats.paddle > paddles) { paddles = g.stats.paddle; touches.push({ key: 'pad', at: g.clock }); }
    for (const e of g.takeEffects()) {
      if ((e.type !== 'strike' && e.type !== 'burst') || !e.key) continue;
      const last = sounds[sounds.length - 1];
      if (last && last.key === e.key && last.at === g.clock) continue; // a knock and a burst together: one sound
      sounds.push({ key: e.key, at: g.clock });
    }
  }
  // each touch takes the latest unclaimed sound of its key played before it (and not long before)
  const used = new Set(), out = [];
  for (const tch of touches) {
    let best = -1;
    for (let i = 0; i < sounds.length; i++)
      if (!used.has(i) && sounds[i].key === tch.key && sounds[i].at <= tch.at && sounds[i].at >= tch.at - lag - 200) best = i;
    if (best >= 0) used.add(best);
    out.push({ ...tch, early: best >= 0 ? tch.at - sounds[best].at : null });
  }
  return { touches: out, sounds: sounds.length, spare: sounds.length - used.size };
}

test('no lag: every touch sounds as it happens, as before', () => {
  const r = play(0, 11, 60);
  assert.ok(r.touches.length > 50);
  for (const t of r.touches) assert.equal(t.early, 0, `${t.key} at ${t.at}`);
  assert.equal(r.spare, 0);
});

for (const lag of [150, 250, 400]) {
  test(`${lag} ms late (Bluetooth): touches are heard as they happen, and none twice`, () => {
    let all = 0, onTime = 0, unheard = 0, spare = 0, sounds = 0;
    for (const seed of [1, 2, 3, 4]) {
      const r = play(lag, seed);
      sounds += r.sounds; spare += r.spare;
      for (const t of r.touches) {
        all++;
        if (t.early === null) unheard++;
        else if (Math.abs(t.early - lag) <= 32) onTime++; // within two frames of when it will be heard
      }
    }
    assert.ok(all > 400, `enough touches: ${all}`);
    assert.equal(unheard, 0, 'every touch makes a sound');
    assert.ok(onTime / all > 0.9, `on time: ${onTime} of ${all}`);
    assert.ok(spare / sounds < 0.03, `sounds for touches that never came: ${spare} of ${sounds}`);
  });
}

test('the ghost sees what the ball will do: a forecast matches the flight that follows', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const g = new Game({ menu: false, seed, robotOnly: true, height: 427 });
    for (let i = 0; i < 400 && g.state !== PLAY; i++) g.step(16, {});
    for (let i = 0; i < seed * 7; i++) g.step(16, {});
    if (g.state !== PLAY) continue;
    const said = g.forecast(500).filter((e) => e.key !== 'pad').map((e) => e.key);
    const seen = [];
    const meet = g.meet.bind(g);
    g.meet = (r, c) => { seen.push(`b${r},${c}`); return meet(r, c); };
    const padX = g.padX;
    for (let t = 0; t < 500; t += 16) { g.padX = g.padWant = padX; g.robot = false; g.robotOnly = false; g.step(16, {}); }
    assert.deepEqual(seen.slice(0, said.length), said, `seed ${seed}`);
  }
});

test('the menu sets the lag; AUTO is the default', () => {
  const g = new Game({ menu: false });
  assert.equal(g.settings.lag, 'auto');
  assert.deepEqual(LAGS, ['auto', 0, 100, 200, 300, 400]);
  g.setLag(5000);
  assert.equal(g.lag, 600, 'never more than 0.6 s ahead');
  g.setLag(-3);
  assert.equal(g.lag, 0);
});

import { LagFollower, SLEW, DEADBAND } from '../src/lag.js';

const run = (f, seen, seconds, chosen = null) => {
  const out = [];
  for (let t = 0; t < seconds * 60; t++) out.push(f.step(typeof seen === 'function' ? seen(t / 60) : seen, 1 / 60, chosen));
  return out;
};

test('the lag follows a move to Bluetooth smoothly: no lurch, settled in about two seconds', () => {
  const f = new LagFollower(20);
  const xs = [20, ...run(f, 270, 4)];
  for (let i = 1; i < xs.length; i++) assert.ok(Math.abs(xs[i] - xs[i - 1]) <= SLEW / 60 + 1e-9, `a step of ${xs[i] - xs[i - 1]} ms`);
  const settled = xs.findIndex((x) => Math.abs(x - 270) < DEADBAND + 1);
  assert.ok(settled > 0 && settled / 60 < 3, `settled after ${(settled / 60).toFixed(2)} s`);
  assert.ok(Math.abs(xs[xs.length - 1] - 270) < 3);
  // and back to the speaker
  const ys = run(f, 20, 4);
  assert.ok(Math.abs(ys[ys.length - 1] - 20) < 3);
});

test('jitter of a few milliseconds is let be; drift is followed', () => {
  const f = new LagFollower(250);
  const xs = run(f, (t) => 250 + 6 * Math.sin(t * 40) + (t * 997 % 5), 5);
  assert.ok(Math.max(...xs) - Math.min(...xs) < 1, 'jitter: the lag in use does not move');
  const g = new LagFollower(200);
  const ys = run(g, (t) => 200 + 15 * t, 6); // drifting up 15 ms a second, to 290
  assert.ok(ys[ys.length - 1] > 250, `followed the drift: ${ys[ys.length - 1].toFixed(0)}`);
});

test('a lag chosen in the menu is used at once, and AUTO picks up from the browser again', () => {
  const f = new LagFollower(30);
  assert.equal(f.step(30, 1 / 60, 300), 300);
  const xs = run(f, 30, 3); // back to AUTO: glides down, does not snap
  assert.ok(xs[0] > 290, 'no snap');
  assert.ok(Math.abs(xs[xs.length - 1] - 30) < 3);
});

test('when the sound first comes on, the browser\'s figure is taken at once (nothing is in play to lurch)', () => {
  const f = new LagFollower(0);
  f.begin(260);
  assert.equal(f.step(260, 1 / 60), 260);
});
