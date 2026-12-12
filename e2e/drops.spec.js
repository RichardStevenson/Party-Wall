// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Stations drop: a phone changes networks, a server hangs up, a signal goes. These put a station on the dial
// that misbehaves to order (e2e/fake-radio.mjs) and check that next door comes back, on the same station, and
// that only a station that never plays is passed over.
import { test, expect } from '@playwright/test';

const RADIO = 'http://localhost:4180';
const game = (page, f) => page.evaluate(f);

test.skip(({ browserName }) => browserName === 'webkit' && !process.env.WEBKIT_AUDIO, 'WebKit here decodes MP3 only with a sound server running (WEBKIT_AUDIO=1)');

async function tuneTo(page, path) {
  await page.goto('/?live=0');
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
  await page.evaluate((url) => {
    const g = window.partyWall.game;
    g.stations = [{ name: 'TEST', url, ok: true, where: 'london' }, ...g.stations];
    window.fails = 0;
    const d = window.partyWall.door, f = d.fail.bind(d);
    d.fail = () => { window.fails++; window.why = (window.why || '') + new Error().stack.split('\n').slice(2, 5).join(' < ') + ' heard=' + d.heard + ' src=' + d.el.getAttribute('src') + ' | '; f(); };
  }, RADIO + path);
  const box = await page.locator('#screen').boundingBox();
  const y = await game(page, () => window.partyWall.game.MENU_Y + 6);
  await page.mouse.click(box.x + (60 * box.width) / 240, box.y + (y * box.width) / 240); // PLAY: the sound comes on
  await page.waitForFunction(() => window.partyWall.door.ready);
  await game(page, () => window.partyWall.game.dialTo(0));
  await page.waitForFunction(() => window.partyWall.door.index === 0 && window.partyWall.door.playing, null, { timeout: 10000 });
}

const state = (page) => game(page, () => {
  const d = window.partyWall.door, g = window.partyWall.game;
  return { index: d.index, playing: d.playing, ok: g.stations[0].ok, fails: window.fails, reconnects: d.reconnects, label: g.label };
});

for (const [what, path] of [['the connection is torn down', '/cut/3'], ['the signal goes and the connection hangs', '/stall/3'],
  ['the server hangs up', '/end/3'], ['the first two connections fail', `/flaky/2/2/${Date.now()}`]]) {
  test(`${what}: it comes back, on the same station`, async ({ page }) => {
    test.setTimeout(60000);
    await tuneTo(page, path);
    if (path.startsWith('/flaky')) await page.waitForTimeout(9000); // the browser sometimes reconnects this by itself
    else await expect.poll(() => game(page, () => window.partyWall.door.reconnects), { timeout: 20000 }).toBeGreaterThan(0);
    await expect.poll(async () => (await state(page)).playing, { timeout: 15000 }).toBe(true);
    const s = await state(page);
    expect(s.index).toBe(0); // the same station
    expect(s.ok).toBe(true); // not called dead
    expect(s.fails).toBe(0);
    expect(s.label).toBe('TEST');
  });
}

test('a station that is slow to start is waited for, not passed over', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/?live=0');
  await tuneTo(page, '/ok'); // first, the page and the sound
  await page.evaluate((url) => { const g = window.partyWall.game; g.stations[0] = { ...g.stations[0], url }; g.stations = g.stations.slice(); window.partyWall.door.tune(0, g.stations[0]); }, RADIO + '/slow/5');
  await expect.poll(() => game(page, () => {
    const d = window.partyWall.door;
    return d.playing && (d.el.getAttribute('src') || '').endsWith('/slow/5');
  }), { timeout: 15000 }).toBe(true);
  expect((await state(page)).fails, await game(page, () => window.why)).toBe(0);
});

for (const [what, path] of [['is not there', '/404'], ['will not let the page hear it', '/nocors']]) {
  test(`a station that ${what} goes dark and the dial moves on`, async ({ page }) => {
    await page.goto('/?live=0');
    await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
    await page.evaluate((url) => {
      const g = window.partyWall.game;
      g.stations = [{ name: 'TEST', url, ok: true, where: 'london' }, ...g.stations];
    }, RADIO + path);
    const box = await page.locator('#screen').boundingBox();
    const y = await game(page, () => window.partyWall.game.MENU_Y + 6);
    await page.mouse.click(box.x + (60 * box.width) / 240, box.y + (y * box.width) / 240);
    await page.waitForFunction(() => window.partyWall.door.ready);
    await game(page, () => window.partyWall.game.dialTo(0));
    await expect.poll(() => game(page, () => window.partyWall.game.stations[0].ok), { timeout: 15000 }).toBe(false);
    await expect.poll(() => game(page, () => window.partyWall.game.label), { timeout: 10000 }).toBe('NEXT DOOR');
  });
}

test('@soak a long listen to a good station: two minutes, no drops', async ({ page }) => {
  test.setTimeout(180000);
  await tuneTo(page, '/ok');
  await page.evaluate(() => {
    window.gaps = 0;
    window.partyWall.door.el.addEventListener('waiting', () => window.gaps++);
  });
  await page.waitForTimeout(120000);
  const s = await state(page);
  expect(s.playing).toBe(true);
  expect(s.reconnects).toBe(0);
  expect(await game(page, () => window.gaps)).toBe(0);
});

test('another app takes the sound for a moment (the stream is paused under us): it plays on', async ({ page }) => {
  await tuneTo(page, '/ok');
  await page.evaluate(() => window.partyWall.door.el.pause());
  await expect.poll(() => game(page, () => !window.partyWall.door.el.paused && window.partyWall.door.playing), { timeout: 5000 }).toBe(true);
  expect((await state(page)).index).toBe(0);
});

test('a dropped station comes back while the dial is left alone, and its static covers the gap', async ({ page }) => {
  test.setTimeout(60000);
  await tuneTo(page, '/cut/2');
  // every frame: if the stream is down, what is heard is tuning static, never silence (two frames' grace)
  await page.evaluate(() => {
    window.downFrames = 0; window.silentFrames = 0;
    let behind = 0;
    const look = () => {
      const d = window.partyWall.door;
      if (d.tuning) { window.downFrames++; behind = d.hiss === 1 ? 0 : behind + 1; if (behind > 2) window.silentFrames++; }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await expect.poll(() => game(page, () => window.partyWall.door.reconnects), { timeout: 20000 }).toBeGreaterThan(0);
  await expect.poll(() => game(page, () => window.partyWall.door.playing && !window.partyWall.door.tuning), { timeout: 15000 }).toBe(true);
  expect(await game(page, () => window.silentFrames)).toBe(0);
});
