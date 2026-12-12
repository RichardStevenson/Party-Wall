// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FFT, WallFilter, COLS, ROWS, EDGE_HZ, wallGain, lossHalfDb, FLOOR } from '../src/dsp.js';
import { Machine } from '../src/machine.js';

const RATES = [24000, 44100, 48000];
const sine = (n, sr, hz, amp = 0.25, ph = 0) => Float64Array.from({ length: n }, (_, i) => amp * Math.sin(2 * Math.PI * hz * i / sr + ph));
const rms = (x, from = 0, to = x.length) => { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / (to - from)); };
const db = (v) => 20 * Math.log10(v);

function run(f, inL, inR = null) {
  const outL = new Float64Array(inL.length), outR = new Float64Array(inL.length);
  // in pieces of 128, as the audio thread hands them over
  for (let i = 0; i < inL.length; i += 128) {
    const n = Math.min(128, inL.length - i);
    f.process(inL.subarray(i, i + n), inR ? inR.subarray(i, i + n) : null, outL.subarray(i, i + n), outR.subarray(i, i + n), n);
  }
  return [outL, outR];
}

// the gain one band lets through, for a tone in it, with the wall set to counts
function bandGain(sr, hz, counts, through = false) {
  const f = new WallFilter(sr);
  f.setWall(counts, through);
  const n = Math.round(sr * 1.5), x = sine(n, sr, hz);
  const [y] = run(f, x);
  const lat = 2 * f.hop, from = Math.round(sr * 0.75);
  return rms(y, from + lat, n) / rms(x, from, n - lat) / (7 / 8);
}

test('the transform finds a tone in its bin and comes back whole', () => {
  const fft = new FFT(256), re = new Float64Array(256), im = new Float64Array(256);
  for (let i = 0; i < 256; i++) re[i] = Math.cos(2 * Math.PI * 10 * i / 256);
  const orig = Float64Array.from(re);
  fft.transform(re, im);
  assert.ok(Math.abs(re[10] - 128) < 1e-9 && Math.abs(re[246] - 128) < 1e-9);
  for (let k = 0; k < 256; k++) if (k !== 10 && k !== 246) assert.ok(Math.hypot(re[k], im[k]) < 1e-9);
  fft.transform(re, im, true);
  for (let i = 0; i < 256; i++) assert.ok(Math.abs(re[i] / 256 - orig[i]) < 1e-12 && Math.abs(im[i] / 256) < 1e-12);
  assert.throws(() => new FFT(100));
});

test('the bands run from the bass to the top, each a whole number of bins, at every rate', () => {
  assert.equal(EDGE_HZ.length, COLS + 1);
  for (const sr of RATES) {
    const f = new WallFilter(sr);
    assert.equal(f.lo[0], 0);
    assert.equal(f.hi[COLS - 1], f.n / 2 + 1, 'the top band reaches Nyquist');
    for (let c = 0; c < COLS; c++) {
      assert.ok(f.hi[c] > f.lo[c], `band ${c} at ${sr} has a bin`);
      if (c) assert.equal(f.lo[c], f.hi[c - 1], 'no gaps, no overlaps');
    }
  }
});

test('each brick costs 3.5 dB in the bass to 7 dB at the top, 40 dB at most', () => {
  assert.equal(lossHalfDb(1, 0), 7);
  assert.equal(lossHalfDb(1, 15), 14);
  assert.equal(lossHalfDb(ROWS, 15), 80);
  assert.ok(Math.abs(db(wallGain(ROWS, 15)) + 40) < 1e-9);
  assert.ok(Math.abs(db(wallGain(1, 0)) + 3.5) < 1e-9);
  assert.equal(wallGain(0, 7), 1);
  for (let c = 0; c < COLS; c++)
    for (let k = 1; k <= ROWS; k++) assert.ok(wallGain(k, c) <= wallGain(k - 1, c), 'every brick out is heard');
});

for (const sr of RATES) {
  test(`with the wall down what comes out is what went in, two hops late (${sr} Hz, stereo)`, () => {
    const f = new WallFilter(sr);
    f.setWall(new Array(COLS).fill(0), true);
    for (let c = 0; c < COLS; c++) f.gain[c] = 1;
    const n = sr * 2;
    let s = 7;
    const L = Float64Array.from({ length: n }, (_, i) => 0.3 * Math.sin(2 * Math.PI * (80 + 2500 * i / sr) * i / sr) + 0.1 * Math.sin(2 * Math.PI * 9000 * i / sr));
    const R = Float64Array.from({ length: n }, () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return 0.2 * (s / 2 ** 32 - 0.5); });
    const [yL, yR] = run(f, L, R);
    const lat = 2 * f.hop;
    for (const [x, y, name] of [[L, yL, 'left'], [R, yR, 'right']]) {
      let err = 0, sig = 0;
      for (let i = lat + f.n; i < n; i++) { const e = y[i] - x[i - lat] * 7 / 8; err += e * e; sig += x[i - lat] ** 2; }
      const snr = 10 * Math.log10(sig / err);
      assert.ok(snr > 100, `${name} channel comes back whole (${snr.toFixed(1)} dB)`);
    }
  });

  test(`a column of bricks takes its band down by the wall's loss (${sr} Hz)`, () => {
    // the whole wall up: every band, at its centre, is down by its own column's loss
    for (const c of [0, 2, 5, 7, 11, 14]) {
      const hz = (EDGE_HZ[c] + EDGE_HZ[c + 1]) / 2;
      const got = db(bandGain(sr, hz, new Array(COLS).fill(ROWS))), want = db(wallGain(ROWS, c));
      assert.ok(Math.abs(got - want) < 1.5, `band ${c}, ${hz} Hz: ${got.toFixed(1)} dB, want ${want.toFixed(1)}`);
      const open = db(bandGain(sr, hz, new Array(COLS).fill(0)));
      assert.ok(Math.abs(open) < 0.3, `band ${c} open: ${open.toFixed(2)} dB`);
    }
    // one wide column shut alone, the rest open
    for (const c of [9, 12, 14]) {
      const hz = (EDGE_HZ[c] + EDGE_HZ[c + 1]) / 2, counts = new Array(COLS).fill(0);
      counts[c] = ROWS;
      const got = db(bandGain(sr, hz, counts));
      // its neighbours open: what leaks past the window's side lobes sets the floor
      assert.ok(got < -30 && got > -41, `band ${c} alone: ${got.toFixed(1)} dB`);
    }
  });
}

test('the top half bricked in: the open tone stays, the shut one is 40 dB down', () => {
  const sr = 48000, f = new WallFilter(sr);
  const counts = Array.from({ length: COLS }, (_, c) => (c >= 8 ? ROWS : 0));
  f.setWall(counts, false);
  const n = sr * 2, open = sine(n, sr, 440, 0.25), shut = sine(n, sr, 6000, 0.25);
  const x = open.map((v, i) => v + shut[i]);
  const [y] = run(f, x);
  const lat = 2 * f.hop, from = sr;
  let err = 0, sig = 0;
  for (let i = from; i < n; i++) { const e = y[i] - open[i - lat] * 7 / 8; err += e * e; sig += (open[i - lat] * 7 / 8) ** 2; }
  const left = 10 * Math.log10(err / sig);
  assert.ok(left < -38, `what is left of the shut tone: ${left.toFixed(1)} dB`);
});

test('every brick taken out of a column lets more of its band through', () => {
  for (const c of [10, 12]) {
    const hz = (EDGE_HZ[c] + EDGE_HZ[c + 1]) / 2;
    let prev = -Infinity;
    for (let k = ROWS; k >= 0; k--) {
      const counts = new Array(COLS).fill(ROWS);
      counts[c] = k;
      const g = db(bandGain(48000, hz, counts));
      if (k < ROWS) {
        const want = db(wallGain(k, c)) - db(wallGain(k + 1, c));
        assert.ok(g - prev > 0.8, `band ${c}, ${k} bricks: ${g.toFixed(1)} dB after ${prev.toFixed(1)}`);
        assert.ok(Math.abs(g - prev - want) < 1.2, `band ${c}, ${k} bricks: a brick out is ${(g - prev).toFixed(1)} dB, want ${want.toFixed(1)}`);
      }
      prev = g;
    }
  }
});

test('a broken brick lets its band through whole, then the wall closes again', () => {
  const sr = 48000, f = new WallFilter(sr), c = 5, hz = 750;
  f.setWall(new Array(COLS).fill(ROWS), false);
  const x = sine(sr * 3, sr, hz);
  run(f, x.subarray(0, sr)); // settle with the wall whole
  f.burst(c, 1);
  const [y] = run(f, x.subarray(sr, 3 * sr));
  const at = (t) => db(rms(y, Math.round(t * sr), Math.round((t + 0.03) * sr)) / 0.25 / Math.SQRT1_2 / (7 / 8));
  assert.ok(at(0.02) > -3, `just after the hit, whole: ${at(0.02).toFixed(1)} dB`);
  assert.ok(at(0.4) < -5 && at(0.4) > -25, `0.4 s on, falling: ${at(0.4).toFixed(1)} dB`);
  assert.ok(Math.abs(at(1.8) - db(wallGain(ROWS, c))) < 2, `closed again: ${at(1.8).toFixed(1)} dB`);
  f.burst(-1); f.burst(99); // out of range: nothing
});

test('a knock is a tone that dies away, added to what comes through', () => {
  const sr = 48000, f = new WallFilter(sr);
  f.setWall(new Array(COLS).fill(ROWS), false);
  f.strike(150, 1300, 7);
  const [y] = run(f, new Float64Array(48000 / 4));
  let top = 0, at = 0;
  y.forEach((v, i) => { if (Math.abs(v) > top) { top = Math.abs(v); at = i; } });
  assert.ok(top > 0.02 && top < 0.045, `the knock peaks at ${top.toFixed(3)} (1300 of 32768)`);
  assert.ok(rms(y, at + 4800, at + 5040) < top / 100, 'gone in a tenth of a second');
  for (const v of y) assert.ok(Math.abs(v) <= 1);
});

test('a knock asked for at a sample starts on that sample; one already due starts at once', () => {
  const sr = 48000, f = new WallFilter(sr);
  f.setWall(new Array(COLS).fill(ROWS), false);
  f.t = 1000000; // the context's sample count
  for (const ask of [1000000 + 3001, 1000000 + 77]) {
    const g = new WallFilter(sr);
    g.setWall(new Array(COLS).fill(ROWS), false);
    g.t = 1000000;
    g.strike(150, 1300, 7, ask);
    const [y] = run(g, new Float64Array(6000));
    const first = y.findIndex((v) => v !== 0);
    assert.equal(first + 1000000, ask, `asked for ${ask - 1000000}, began at ${first}`);
  }
  f.strike(150, 1300, 7, 5); // long gone by
  const [y] = run(f, new Float64Array(100));
  assert.equal(y.findIndex((v) => v !== 0), 0);
});

test('a burst asked for at a sample comes out within half a frame of it', () => {
  const sr = 48000, c = 5, hz = 750, x = sine(sr * 2, sr, hz);
  const onset = (at) => {
    const f = new WallFilter(sr);
    f.setWall(new Array(COLS).fill(ROWS), false);
    run(f, x.subarray(0, sr / 2)); // settled, wall whole
    const t0 = f.t;
    f.burst(c, 1, at === null ? null : t0 + at);
    const [y] = run(f, x.subarray(sr / 2, sr));
    const quiet = rms(y, 0, 200);
    for (let i = 0; i + 64 < y.length; i += 16) if (rms(y, i, i + 64) > quiet * 3) return i;
    return -1;
  };
  assert.ok(onset(null) <= 256 + 16, 'one asked for now: with the next frame');
  for (const at of [2400, 4800, 10000, 10100]) {
    const got = onset(at);
    assert.ok(Math.abs(got - at) <= 128 + 16, `asked for ${at} samples on, came ${got} on`);
  }
});

test('the sample clock: what is analysed is stamped with when it comes out', () => {
  const sr = 48000, stamps = [];
  const f = new WallFilter(sr, { onPair: (w) => stamps.push(w.heardAt()) });
  f.t = 5000;
  run(f, new Float64Array(sr / 10));
  assert.ok(stamps.length > 5);
  for (let i = 1; i < stamps.length; i++) assert.equal(stamps[i] - stamps[i - 1], 2 * f.hop, 'one a pair of frames');
  assert.equal(stamps[0], 5000 + 2 * f.hop + f.hop / 2, 'half a frame after the second frame is made');
});

test('loud input is held to full scale', () => {
  const f = new WallFilter(48000);
  f.setWall(new Array(COLS).fill(0), true);
  for (let c = 0; c < COLS; c++) f.gain[c] = 1;
  f.strike(100, 30000, 11);
  const x = sine(48000, 48000, 200, 1);
  const [y] = run(f, x);
  for (const v of y) assert.ok(v <= 1 && v >= -1 && Number.isFinite(v));
});

function analyse(sr, x) {
  const rows = [];
  const f = new WallFilter(sr, { onPair: (w) => rows.push({ lev: Array.from(w.level), hot: w.hot, loud: w.loud, show: Array.from(w.show) }) });
  run(f, x);
  return { rows, f };
}
const bits = (m) => { let n = 0; for (; m; m >>>= 1) n += m & 1; return n; };

test('a steady tone is heard, but it is not an onset after it starts', () => {
  const sr = 48000, { rows } = analyse(sr, sine(sr * 4, sr, 1000));
  const band = EDGE_HZ.findIndex((e, i) => 1000 >= e && 1000 < EDGE_HZ[i + 1]);
  assert.ok(rows.slice(0, 10).some((r) => r.hot >> band & 1), 'the start is an onset');
  assert.equal(rows.slice(30).filter((r) => r.hot).length, 0, 'the rest is not');
  assert.ok(rows.slice(30).every((r) => r.loud >> band & 1), 'and it is loud all along');
  assert.ok(rows.slice(30).every((r) => r.show[band] > 20), 'and the room is lit by it');
});

test('silence is quiet, and nothing in it is an onset', () => {
  const { rows } = analyse(48000, new Float64Array(48000));
  assert.ok(rows.every((r) => !r.hot && !r.loud));
  assert.ok(rows.every((r) => r.lev.every((v) => v < FLOOR)));
});

test('a kick drum opens the bass, a hi-hat the top', () => {
  const sr = 48000, n = sr * 4, kick = new Float64Array(n), hat = new Float64Array(n);
  let s = 3, last = 0;
  for (let i = 0; i < n; i++) {
    const t = (i % (sr / 2)) / sr; // twice a second
    kick[i] = 0.6 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * (55 + 120 * Math.exp(-t * 30)) * t);
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const tt = ((i + sr / 4) % (sr / 2)) / sr;
    const w = s / 2 ** 32 - 0.5;
    hat[i] = 0.3 * Math.exp(-tt * 60) * (w - last); // white noise, differenced: a hat has no bass
    last = w;
  }
  const k = analyse(sr, kick).rows, h = analyse(sr, hat).rows;
  const onsets = (rows, c) => { let n = 0, was = 0; for (const r of rows) { const on = r.hot >> c & 1; if (on && !was) n++; was = on; } return n; };
  assert.ok(onsets(k, 0) >= 7, `kick in the bass: ${onsets(k, 0)}`);
  const mean = (rows, c) => Math.max(...rows.map((r) => r.lev[c]));
  assert.ok(mean(k, 0) > mean(k, 15) + 20, 'the kick is bass');
  assert.ok(mean(h, 15) > mean(h, 0) + 20, 'the hat is treble');
  assert.ok(onsets(h, 15) >= 7, `hat at the top: ${onsets(h, 15)}`);
  assert.ok(onsets(h, 0) <= 1, 'little of the hat in the bass');
});

test('the analysis is the same at 24 and 48 kHz', () => {
  for (const which of [0, 1, 2]) {
    const a24 = new Float64Array(24000 * 6), a48 = new Float64Array(48000 * 6);
    new Machine(24000, which).render(a24);
    new Machine(48000, which).render(a48);
    const r24 = analyse(24000, a24).rows, r48 = analyse(48000, a48).rows;
    const n = Math.min(r24.length, r48.length);
    let d = 0, h24 = 0, h48 = 0;
    for (let i = 20; i < n; i++) {
      for (let c = 0; c < COLS - 1; c++) d += Math.abs(r24[i].lev[c] - r48[i].lev[c]);
      h24 += bits(r24[i].hot); h48 += bits(r48[i].hot);
    }
    const mean = d / ((n - 20) * (COLS - 1));
    assert.ok(mean < 3, `tune ${which}: levels differ by ${mean.toFixed(2)} dB on average`);
    assert.ok(Math.abs(h24 - h48) / h24 < 0.25, `tune ${which}: onsets ${h24} against ${h48}`);
  }
});

test('the analysis matches a known-good analysis', () => {
  const ref = JSON.parse(readFileSync(new URL('./fixtures/known-analysis.json', import.meta.url)));
  const sigs = {
    machine0: () => { const x = new Float64Array(24000 * 6); new Machine(24000, 0).render(x); return x; },
    machine1: () => { const x = new Float64Array(24000 * 6); new Machine(24000, 1).render(x); return x; },
    machine2: () => { const x = new Float64Array(24000 * 6); new Machine(24000, 2).render(x); return x; },
    sine1k: () => sine(24000 * 6, 24000, 1000),
  };
  for (const [name, make] of Object.entries(sigs)) {
    const want = ref.signals[name], { rows } = analyse(24000, make());
    const n = Math.min(rows.length, want.lev.length);
    let d = 0, agree = 0, all = 0, k = 0;
    for (let i = 20; i < n; i++) {
      // the band that holds a pure tone is compared; elsewhere only bands with real content
      for (let c = 0; c < COLS; c++) {
        if (want.lev[i][c] < FLOOR) continue;
        d += Math.abs(rows[i].lev[c] - want.lev[i][c]); k++;
      }
      agree += bits(rows[i].hot & want.hot[i]);
      all += bits(rows[i].hot | want.hot[i]);
    }
    const mean = d / k;
    assert.ok(mean < 2, `${name}: levels within ${mean.toFixed(2)} dB of the known analysis`);
    if (name !== 'sine1k') assert.ok(agree / all > 0.8, `${name}: onsets agree ${(100 * agree / all).toFixed(0)} %`);
  }
});
