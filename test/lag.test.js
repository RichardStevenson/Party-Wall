// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Sound that reaches the ears late (a Bluetooth speaker): the ball's sounds are played that much early, so that
// they are heard as it touches; every touch sounds once and only once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, COLS, BUILD, PLAY, LAGS, lagSetting } from '../src/game.js';
import { lagLabel } from '../src/render.js';
import { stationList } from '../src/stations.js';

// a robot game with sound `lag` ms late; returns each touch, with when its sound was played
function play(lag, seed, seconds = 240, lead = 0) {
  const g = new Game({ menu: false, seed, robotOnly: true, height: 489 });
  g.stations = stationList({ live: false });
  g.tuned(0, 'NEXT DOOR');
  g.setLag(lag, lead);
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
      sounds.push({ key: e.key, at: g.clock, due: typeof e.early === 'number' ? g.clock + e.early : null });
    }
  }
  // each touch takes the latest unclaimed sound of its key played before it (and not long before)
  const used = new Set(), out = [];
  for (const tch of touches) {
    let best = -1;
    for (let i = 0; i < sounds.length; i++)
      if (!used.has(i) && sounds[i].key === tch.key && sounds[i].at <= tch.at && sounds[i].at >= tch.at - lag - 200) best = i;
    if (best >= 0) used.add(best);
    out.push({ ...tch, early: best >= 0 ? tch.at - sounds[best].at : null, due: best >= 0 ? sounds[best].due : null });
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

test('sent a little further ahead, each sound says when in its frame its touch will come', () => {
  let n = 0, exact = 0, unheard = 0, spare = 0, sounds = 0;
  for (const seed of [1, 2, 3]) {
    const r = play(250, seed, 120, 34);
    sounds += r.sounds; spare += r.spare;
    for (const t of r.touches) {
      n++;
      if (t.due === null) { unheard++; continue; }
      if (t.due > t.at - 16 && t.due <= t.at + 0.5) exact++; // the touch is seen at the end of the frame it falls in
    }
  }
  assert.ok(n > 300, `${n} touches`);
  assert.ok(exact / n > 0.97, `${exact} of ${n} touches foretold within their frame`);
  assert.ok(unheard / n < 0.01, `${unheard} unheard`);
  assert.ok(spare / sounds < 0.02, `${spare} of ${sounds} sounds for touches that never came`);
});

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
  assert.deepEqual(LAGS, ['auto', 'auto+30', 'auto+60', 'auto-30', 0, 100, 200, 300, 400]);
  assert.deepEqual(LAGS.map(lagSetting), [{ auto: true, ms: 0 }, { auto: true, ms: 30 }, { auto: true, ms: 60 },
    { auto: true, ms: -30 }, { auto: false, ms: 0 }, { auto: false, ms: 100 }, { auto: false, ms: 200 },
    { auto: false, ms: 300 }, { auto: false, ms: 400 }]);
  assert.deepEqual(LAGS.map(lagLabel), ['AUTO', 'AUTO+30MS', 'AUTO+60MS', 'AUTO-30MS', 'NONE', '0.1 S', '0.2 S', '0.3 S', '0.4 S']);
  // right-aligned in letters 12 px wide, clear of SOUND LAG (which ends at 16 + 9 * 12)
  for (const v of LAGS) assert.ok(238 - 12 * lagLabel(v).length > 16 + 9 * 12, lagLabel(v));
  assert.deepEqual(lagSetting('nonsense'), { auto: true, ms: 0 }, 'a setting from an older game is AUTO');
  g.setLag(5000);
  assert.equal(g.lag, 600, 'never more than 0.6 s ahead');
  g.setLag(-3);
  assert.equal(g.lag, 0);
});

import { LagFollower, SLEW, DEADBAND, AudioClock, FrameTime, KEEP } from '../src/lag.js';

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

// the audio clock, fed as a browser would: a context running since `start` (performance time), heard `lagMs` after it is
// made, currentTime moving in buffers of `buf` ms
function browser(lagMs, buf = 20, start = 1000) {
  return (now) => {
    const made = Math.floor((now - start) / buf) * buf + buf; // the end of the last buffer made
    const ctxS = made / 1000;
    const heardS = Math.max(0, (now - start - lagMs + buf) / 1000);
    return { ctxS, ts: { contextTime: heardS, performanceTime: now }, latencyMs: lagMs };
  };
}

test('the audio clock: from the browser\'s timestamps, any sample\'s moment is known to the millisecond', () => {
  const c = new AudioClock(), b = browser(250);
  for (let now = 2000; now < 3000; now += 16.7) { const s = b(now); c.see(s.ctxS, now, s.ts, s.latencyMs); }
  assert.ok(c.measured);
  // a sample at context time T is heard at start + T*1000 + lag - buf
  for (const T of [1.5, 2.0, 2.0123]) assert.ok(Math.abs(c.heardAt(T) - (1000 + T * 1000 + 250 - 20)) < 0.5, `${T}`);
  assert.ok(Math.abs(c.playAt(c.heardAt(2.0123)) - 2.0123) < 1e-9, 'playAt undoes heardAt');
  assert.ok(Math.abs(c.playAt(c.heardAt(2), 30) - (2 - 0.03)) < 1e-9, 'and plays earlier for a slower speaker');
  assert.ok(Math.abs(c.lag - 250) < 25, `lag ${c.lag.toFixed(1)}: within a buffer of the truth`);
});

test('the audio clock: a stray figure is never followed, a new speaker is within a few frames', () => {
  const c = new AudioClock();
  let b = browser(250), now = 2000;
  const feed = (n, f = (s) => s) => { for (let i = 0; i < n; i++, now += 16.7) { const s = f(b(now)); c.see(s.ctxS, now, s.ts, s.latencyMs); } };
  feed(30);
  const before = c.off;
  feed(1, (s) => ({ ...s, ts: { ...s.ts, performanceTime: s.ts.performanceTime + 90 } })); // one frame's nonsense
  assert.equal(c.off, before);
  feed(3, (s) => ({ ...s, ts: { contextTime: s.ts.contextTime / 10000, performanceTime: s.ts.performanceTime } })); // a broken browser
  assert.ok(Math.abs(c.off - before) < 1, 'not taken');
  b = browser(80); // to the phone's own speaker
  feed(KEEP);
  assert.ok(Math.abs(c.lag - 80) < 25, `lag ${c.lag.toFixed(1)} after ${KEEP} frames`);
});

test('the audio clock: with no timestamps, it is worked out from currentTime and the latency figure', () => {
  const c = new AudioClock(), b = browser(250);
  for (let now = 2000; now < 4000; now += 16.7) { const s = b(now); c.see(s.ctxS, now, null, s.latencyMs); }
  assert.ok(!c.measured);
  assert.ok(Math.abs(c.lag - 250) < 15, `lag ${c.lag.toFixed(1)}`);
});

test('a frame takes about a frame to be seen, within reason', () => {
  const f = new FrameTime();
  for (let i = 0; i < 200; i++) f.see(8.33);
  assert.ok(Math.abs(f.shown - 8.33) < 0.5, `120 Hz: ${f.shown}`);
  for (let i = 0; i < 200; i++) f.see(500); // a stall is not a frame rate
  assert.ok(f.shown < 9);
  for (let i = 0; i < 200; i++) f.see(50);
  assert.equal(f.shown, 34);
});

test('the audio clock: a clock standing still is not believed', () => {
  const c = new AudioClock();
  for (let now = 2000; now < 3000; now += 16.7) c.see(0.0232, now, { contextTime: 0.0198, performanceTime: 1853 }, 250);
  assert.ok(!c.measured && !c.ready);
  assert.equal(c.lag, 250, 'the latency figure stands in for it');
});

test('the audio clock: timestamps that run at twice the speed of time are not believed', () => {
  const c = new AudioClock(), b = browser(250);
  for (let now = 2000; now < 3000; now += 16.7) {
    const s = b(now);
    c.see(s.ctxS, now, { contextTime: s.ts.contextTime, performanceTime: 2 * now - 1000 }, s.latencyMs);
  }
  assert.ok(!c.measured);
  assert.ok(Math.abs(c.lag - 250) < 15, `lag ${c.lag.toFixed(1)}: from the latency figure`);
});
