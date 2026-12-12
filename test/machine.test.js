// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Machine, MACHINE_NAMES } from '../src/machine.js';
import { WallFilter } from '../src/dsp.js';
import { LIVE, stationList, nextStation } from '../src/stations.js';
import { glyph } from '../src/font.js';

const render = (sr, which, secs) => { const x = new Float64Array(Math.round(sr * secs)); new Machine(sr, which).render(x); return x; };
const rms = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);

test('three machines, each its own tune, never past full scale', () => {
  assert.equal(MACHINE_NAMES.length, 3);
  const t = [0, 1, 2].map((w) => render(48000, w, 4));
  for (const x of t) {
    assert.ok(x.every((v) => v >= -1 && v <= 1 && Number.isFinite(v)));
    assert.ok(rms(x) > 0.05 && rms(x) < 0.5, `level ${rms(x)}`);
  }
  for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) {
    let d = 0;
    for (let i = 0; i < t[a].length; i++) d += Math.abs(t[a][i] - t[b][i]);
    assert.ok(d / t[a].length > 0.02, `tunes ${a} and ${b} differ`);
  }
});

test('the same tune at any rate: as loud, as long a bar', () => {
  for (const w of [0, 1, 2]) {
    const a = rms(render(24000, w, 4)), b = rms(render(44100, w, 4)), c = rms(render(48000, w, 4));
    assert.ok(Math.abs(20 * Math.log10(b / a)) < 1.5 && Math.abs(20 * Math.log10(c / a)) < 1.5, `tune ${w}: ${a} ${b} ${c}`);
  }
  const m = new Machine(48000, 1);
  assert.equal(m.len, 5280, 'a step of 110 ms');
});

test('it plays the same every time, and select starts a tune from the top', () => {
  const a = render(48000, 2, 1), b = render(48000, 2, 1);
  assert.deepEqual(a, b);
  const m = new Machine(48000, 0), x = new Float64Array(48000), y = new Float64Array(48000);
  m.render(x); m.select(2); m.render(y);
  const fresh = render(48000, 2, 1);
  let d = 0;
  for (let i = 0; i < 2000; i++) d += Math.abs(y[i] - fresh[i]);
  assert.ok(d < 5, 'selected afresh (the noise runs on)');
  m.select(-1);
  assert.equal(m.v, 2, 'negative steps wrap');
});

test('the constellation holds two lines for a held tone, scatters for noise', () => {
  const lockOf = (x, sr = 48000) => { let L = 0, n = 0; const f = new WallFilter(sr, { onPair: (w) => { L += w.lock; n++; } }); f.process(x, null, new Float64Array(x.length), null); return L / n; };
  const n = 48000 * 2;
  const tone = Float64Array.from({ length: n }, (_, i) => 0.3 * Math.sin(2 * Math.PI * 440 * i / 48000));
  let s = 1;
  const noise = Float64Array.from({ length: n }, () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return 0.2 * (s / 2 ** 32 - 0.5); });
  assert.ok(lockOf(tone) > 0.9, `tone ${lockOf(tone)}`);
  assert.ok(lockOf(noise) < 0.25, `noise ${lockOf(noise)}`);
  assert.equal(lockOf(new Float64Array(n)), 0, 'silence: nothing to lock to');
  const m = lockOf(render(48000, 0, 2));
  assert.ok(m > lockOf(noise) && m < lockOf(tone), `the machine sits between: ${m}`);
  const f = new WallFilter(48000);
  f.process(tone, null, new Float64Array(n), null);
  const drawn = Array.from(f.points).filter((v) => !Number.isNaN(v));
  assert.ok(drawn.length > 0 && drawn.every((v) => Math.abs(Math.abs(v) - Math.SQRT1_2) < 0.05), 'on the two lines');
});

test('stations: live streams first, then the machines; names fit the wall and its letters', () => {
  const list = stationList();
  assert.equal(list.length, LIVE.length + 3);
  assert.deepEqual(list.slice(-3).map((s) => s.machine), [0, 1, 2]);
  assert.equal(stationList({ live: false }).length, 3);
  const names = new Set();
  for (const s of list) {
    assert.ok(s.name.length <= 16, s.name);
    assert.ok(!names.has(s.name), `${s.name} once`);
    names.add(s.name);
    for (const ch of s.name) if (ch !== ' ') assert.ok(glyph(ch).some((v) => v), `${ch} of ${s.name}`);
    if (s.machine === undefined) assert.match(s.url, /^https:\/\//);
  }
});

test('next and previous pass over stations that would not play, and wrap', () => {
  const l = [{ ok: true }, { ok: false }, { ok: true }, { ok: true }];
  assert.equal(nextStation(l, 0, 1), 2);
  assert.equal(nextStation(l, 2, -1), 0);
  assert.equal(nextStation(l, 3, 1), 0);
  assert.equal(nextStation(l, 0, -1), 3);
  assert.equal(nextStation(l, -1, 1), 0);
  assert.equal(nextStation(l, -1, -1), 3);
  assert.equal(nextStation([{ ok: false }], 0, 1), -1);
  assert.equal(nextStation([], 0, 1), -1);
});
