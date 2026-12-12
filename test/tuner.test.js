// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Tuner } from '../src/tuner.js';
import { WallFilter, COLS, ROWS } from '../src/dsp.js';
import { Game, hissAt, whistleAt, tapeLayout, PITCH, BUILD } from '../src/game.js';
import { stationList } from '../src/stations.js';

const sr = 48000;
const tone = (n, hz = 440, a = 0.5) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * hz * i) / sr));
const rms = (b) => Math.sqrt(b.reduce((s, v) => s + v * v, 0) / b.length);

test('static and whistle by distance off station: none on it, all of it halfway, more the further', () => {
  assert.equal(hissAt(0), 0);
  assert.equal(hissAt(6), 0);
  assert.equal(hissAt(PITCH / 2), 1);
  assert.equal(whistleAt(0), 0);
  for (let d = 0; d < PITCH / 2; d += 0.5) {
    assert.ok(hissAt(d + 0.5) >= hissAt(d));
    assert.ok(whistleAt(d + 0.5) >= whistleAt(d));
  }
});

test('on a station the tuner leaves the programme exactly as it was', () => {
  const t = new Tuner(sr);
  t.set(0, 0);
  const a = tone(4800), b = Float32Array.from(a);
  t.process(b, null, b.length);
  assert.deepEqual(b, a);
  assert.ok(t.quiet);
});

test('between stations: the programme goes and static and a whistle come, eased in', () => {
  const t = new Tuner(sr);
  t.set(1, 600);
  const a = tone(9600), b = Float32Array.from(a);
  t.process(b, null, b.length);
  const late = b.subarray(4800);
  let left = 0; // how much of the programme is still in it
  for (let i = 4800; i < 9600; i++) left += late[i - 4800] * a[i];
  assert.ok(Math.abs(left / 4800) < 0.01, 'the programme has gone');
  assert.ok(rms(late) > 0.03, `something in its place: ${rms(late)}`);
  assert.ok(Math.abs(b[0] - a[0]) < 0.05, 'not all at once');
  // back on station, it fades out and then touches nothing
  t.set(0, 0);
  const c = tone(48000), d = Float32Array.from(c);
  t.process(d, null, d.length);
  assert.ok(Math.abs(d[47999] - c[47999]) < 1e-4);
  const e = tone(4800), f = Float32Array.from(e);
  t.process(f, null, f.length);
  assert.deepEqual(f, e);
});

test('the wall muffles the static too', () => {
  const heard = (bricks) => {
    const t = new Tuner(sr), w = new WallFilter(sr);
    w.setWall(new Array(COLS).fill(bricks), false);
    t.set(1, 0);
    const out = new Float64Array(48000), inp = new Float32Array(48000);
    for (let k = 0; k < 4; k++) { inp.fill(0); t.process(inp, null, inp.length); w.process(inp, null, out, null); }
    return rms(out);
  };
  assert.ok(heard(ROWS) < heard(0) / 8, `whole wall ${heard(ROWS)} against none ${heard(0)}`);
});

test('nothing comes loose while the needle is between stations', () => {
  const g = new Game({ menu: false, seed: 5 });
  for (let i = 0; i < 80 && g.state === BUILD; i++) g.step(20, {});
  g.stations = stationList({ live: false });
  g.tuned(0, 'NEXT DOOR');
  g.needle = tapeLayout(g.stations).pos[0] + PITCH / 2; g.dialHeld = true;
  const before = g.stats.loosened;
  for (let i = 0; i < 50; i++) {
    g.hear({ show: new Array(COLS).fill(20), hot: i & 1 ? 0xffff : 0, loud: 0xffff, dt: 0.02 });
    g.step(20, { held: 'dial' });
  }
  assert.equal(g.stats.loosened, before);
});

test('a sweep past stations asks for none of them; resting on one asks for it once', () => {
  const g = new Game({ menu: false, seed: 6 });
  g.stations = stationList();
  g.tuned(0, g.stations[0].name);
  const { pos } = tapeLayout(g.stations);
  let chosen = [];
  for (let i = 0; i < 30; i++) { g.step(16, { dial: -12, held: 'dial' }); chosen.push(...g.takeEffects().filter((e) => e.type === 'choose')); }
  assert.equal(chosen.length, 0, 'a fast sweep loads nothing');
  assert.ok(g.stats.ticks >= 5, `but every station knocks as it passes: ${g.stats.ticks}`);
  const near = pos.findIndex((p) => p > g.needle);
  g.needle = pos[near] + 3;
  for (let i = 0; i < 20; i++) { g.step(16, { held: 'dial' }); chosen.push(...g.takeEffects().filter((e) => e.type === 'choose')); }
  assert.deepEqual(chosen.map((e) => e.index), [near]);
});

test('a flick coasts, slows and settles exactly on a station; the ends of the tape stop it', () => {
  const g = new Game({ menu: false, seed: 6 });
  g.stations = stationList();
  g.tuned(0, g.stations[0].name);
  const t = tapeLayout(g.stations);
  g.step(16, { dial: -6, held: 'dial' });
  g.takeEffects();
  g.step(16, { lift: { zone: 'dial', vx: -1500 } });
  const asked = g.takeEffects().filter((e) => e.type === 'choose').map((e) => e.index);
  for (let i = 0; i < 400; i++) g.step(16, {});
  assert.ok(t.pos.includes(g.needle), `settled on a station: ${g.needle}`);
  assert.ok(g.needle > t.pos[3], 'a good flick goes a long way');
  assert.equal(asked[0], t.pos.indexOf(g.needle), 'and the station it settles on was asked for as it let go');
  g.step(16, { dial: 100000, held: 'dial' });
  assert.equal(g.needle, t.lo, 'the left stop');
  g.step(16, { dial: -100000, held: 'dial' });
  assert.equal(g.needle, t.hi, 'the right stop');
});

test('a station that would not play keeps its mark but is passed over', () => {
  const g = new Game({ menu: false, seed: 6 });
  g.stations = stationList();
  g.tuned(0, g.stations[0].name);
  g.stations[1].ok = false;
  g.step(16, { skip: 1 });
  assert.equal(g.target, 2);
});

test('after a station would not play, the dial can go back to the one before it, and asks for it', () => {
  const g = new Game({ menu: false, seed: 6 });
  g.stations = stationList();
  g.tuned(0, g.stations[0].name);
  g.dialTo(1); // asked for; it never plays
  g.takeEffects();
  g.stations[1].ok = false;
  g.lost();
  g.dialTo(0); // back to the first, which the door had let go of
  assert.ok(g.takeEffects().some((e) => e.type === 'choose' && e.index === 0), 'asked for again');
});
