// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// A slow speaker (Bluetooth): the browser says how late its sound is heard, and the game plays the ball's sounds
// that much early and shows what the music does to the wall that much late. Simulated here by the browser's own
// figure, AudioContext.outputLatency, set to what a Bluetooth headset reports.
import { test, expect } from '@playwright/test';
import { pressPlay } from './at.js';

const RADIO = 'http://localhost:4180';
const game = (page, f, arg) => page.evaluate(f, arg);

test.skip(({ browserName }) => browserName === 'webkit' && !process.env.WEBKIT_AUDIO, 'WebKit here decodes MP3 only with a sound server running (WEBKIT_AUDIO=1)');

async function start(page, latency) {
  await page.addInitScript((s) => {
    if (s === null) return;
    window.fakeLatency = s; // a test may change it, as a phone does when the sound moves to another speaker
    Object.defineProperty(AudioContext.prototype, 'outputLatency', { get: () => window.fakeLatency, configurable: true });
  }, latency);
  await page.goto('/?live=0');
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
  await page.evaluate((url) => { const g = window.partyWall.game; g.stations = [{ name: 'TEST', url, ok: true, where: 'london' }, ...g.stations]; }, RADIO + '/ok');
  await pressPlay(page);
  await page.waitForFunction(() => window.partyWall.door.ready);
  await game(page, () => window.partyWall.game.dialTo(0));
  await page.waitForFunction(() => window.partyWall.door.playing && window.partyWall.door.index === 0, null, { timeout: 10000 });
}

test('AUTO takes the browser\'s word for how late the sound is', async ({ page }) => {
  await start(page, 0.28);
  const lag = await game(page, () => window.partyWall.lagMs());
  expect(lag).toBeGreaterThanOrEqual(280);
  expect(lag).toBeLessThan(330); // and the little the browser adds itself
  await expect.poll(() => game(page, () => window.partyWall.game.lag)).toBe(lag);
});

test('the menu overrides it, for a speaker the browser misjudges', async ({ page }) => {
  await start(page, 0.02);
  await game(page, () => { window.partyWall.game.settings.lag = 300; });
  await expect.poll(() => game(page, () => window.partyWall.game.lag)).toBe(300);
  await game(page, () => { window.partyWall.game.settings.lag = 0; });
  await expect.poll(() => game(page, () => window.partyWall.game.lag)).toBe(0);
});

test('what the music does to the wall is shown as late as the music is heard', async ({ page }) => {
  await start(page, 0.25);
  // stamp each report as the worklet makes it, and see how late the game is given it
  await page.evaluate(() => {
    window.delays = [];
    const d = window.partyWall.door, on = d.onHear, g = window.partyWall.game, hear = g.hear.bind(g);
    d.onHear = (m) => { m.madeAt = performance.now(); on(m); };
    g.hear = (m) => { if (m.madeAt) window.delays.push(performance.now() - m.madeAt); hear(m); };
  });
  await page.waitForTimeout(3000);
  const delays = await game(page, () => window.delays.slice().sort((a, b) => a - b));
  expect(delays.length).toBeGreaterThan(20);
  const lag = await game(page, () => window.partyWall.game.lag);
  const median = delays[delays.length >> 1];
  expect(median).toBeGreaterThanOrEqual(lag - 5);
  expect(median).toBeLessThan(lag + 60); // within a few frames
});

test('the ball\'s sounds go out ahead of its touches by the lag', async ({ page }) => {
  await start(page, 0.25);
  await page.evaluate(() => {
    window.early = [];
    const d = window.partyWall.door, send = d.send.bind(d);
    d.send = (m) => { if ((m.type === 'strike' || m.type === 'burst') && m.early !== undefined) window.early.push(m.early); return send(m); };
    const g = window.partyWall.game;
    g.menuOn = false; g.robot = true; g.idleMs = 1e9;
  });
  await expect.poll(() => game(page, () => window.early.length), { timeout: 20000 }).toBeGreaterThan(5);
  const lag = await game(page, () => window.partyWall.game.lag);
  const e = await game(page, () => window.early);
  for (const v of e) expect(v).toBeLessThanOrEqual(lag + 1);
  expect(Math.max(...e)).toBeGreaterThan(lag - 40); // sent a lag's worth ahead, give or take a frame or two
});

test('with no lag reported, nothing is held back or played early', async ({ page, browserName }) => {
  await start(page, browserName === 'webkit' ? null : 0); // WebKit here has no outputLatency at all
  const lag = await game(page, () => window.partyWall.lagMs());
  expect(lag).toBeLessThan(40); // only the browser's own small buffer
  expect(await game(page, () => window.partyWall.heard.length)).toBeLessThan(6);
});

test('the speaker changes mid-game (to Bluetooth and back): the lag glides, and the wall neither stalls nor floods', async ({ page }) => {
  test.setTimeout(60000);
  await start(page, 0.02);
  await page.evaluate(() => {
    const p = window.partyWall, g = p.game;
    g.menuOn = false; g.robot = true; g.idleMs = 1e9;
    window.frames = []; // per frame: the lag in use, and how many reports reached the wall
    let given = 0;
    const hear = g.hear.bind(g);
    g.hear = (m) => { given++; hear(m); };
    const look = (t) => { window.frames.push([p.lagMs(), given, window.fakeLatency, t]); given = 0; requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.fakeLatency = 0.3; }); // headphones on
  await page.waitForTimeout(3500);
  const up = await game(page, () => window.partyWall.lagMs());
  await page.evaluate(() => { window.fakeLatency = 0.02; }); // and off
  await page.waitForTimeout(3500);
  const frames = await game(page, () => window.frames);
  const lags = frames.map((f) => f[0]), given = frames.map((f) => f[1]);
  expect(up).toBeGreaterThan(290); // got there
  expect(lags[lags.length - 1]).toBeLessThan(40); // and back
  // never faster than it is allowed to glide (150 ms a second), however slow the frames come
  let worst = 0;
  for (let i = 1; i < frames.length; i++) {
    const dt = Math.min(250, frames[i][3] - frames[i - 1][3]);
    worst = Math.max(worst, Math.abs(lags[i] - lags[i - 1]) - (150 * dt) / 1000);
  }
  expect(worst, 'ms the lag moved beyond its glide in any frame').toBeLessThanOrEqual(2);
  // the wall is fed as steadily while the lag moves as while it holds (a machine's own hiccups count in both)
  const longestGap = (fs) => { let gap = 0, most = 0; for (const f of fs) { gap = f[1] ? 0 : gap + 1; most = Math.max(most, gap); } return most; };
  const settled = frames.filter((f, i) => i > 5 && Math.abs(f[0] - 1000 * f[2]) < 15);
  const moving = frames.filter((f) => Math.abs(f[0] - 1000 * f[2]) >= 15);
  expect(moving.length, 'frames while the lag moved').toBeGreaterThan(10);
  expect(longestGap(moving), `longest gap while moving vs ${longestGap(settled)} while steady`).toBeLessThanOrEqual(longestGap(settled) + 6);
  const typical = given.slice().sort((a, b) => a - b)[given.length >> 1];
  expect(Math.max(...moving.map((f) => f[1])), 'the most reports let through in one frame while moving')
    .toBeLessThanOrEqual(Math.max(6, typical * 3, ...settled.map((f) => f[1])));
});
