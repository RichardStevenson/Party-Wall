// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// The very first visit: one tap on PLAY and next door's radio comes on, by itself, in every engine. Every live
// station is pointed at the fake station (e2e/fake-radio.mjs), so whichever London station is drawn is one we serve.
import { test, expect } from '@playwright/test';

const RADIO = 'http://localhost:4180';
const game = (page, f, arg) => page.evaluate(f, arg);

test.skip(({ browserName }) => browserName === 'webkit' && !process.env.WEBKIT_AUDIO, 'WebKit here decodes MP3 only with a sound server running (WEBKIT_AUDIO=1)');

async function firstVisit(page, { first = '/ok', rest = '/ok', worklet = 0 } = {}) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // a slow connection: the wall's worklet arrives late (slowed in the page, so no cache can hide it)
  if (worklet) await page.addInitScript((ms) => {
    const add = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = function (...a) { return new Promise((r) => setTimeout(r, ms)).then(() => add.apply(this, a)); };
  }, worklet);
  await page.goto('/');
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
  expect(await game(page, () => localStorage.getItem('party-wall'))).toBeNull(); // nothing remembered: a first visit
  await page.evaluate(([a, b]) => {
    const list = window.partyWall.game.stations;
    for (const st of list) if (st.url) st.url = b;
    // whichever London station the page draws first is made the one that misbehaves
    window.firstDrawn = null;
    const tune = window.partyWall.door.tune.bind(window.partyWall.door);
    window.partyWall.door.tune = (i, st) => {
      if (window.firstDrawn === null) { window.firstDrawn = i; if (st.url) st.url = a; }
      return tune(i, st);
    };
  }, [RADIO + first, RADIO + rest]);
  const box = await page.locator('#screen').boundingBox();
  const y = await game(page, () => window.partyWall.game.MENU_Y + 6);
  const at = { x: box.x + (60 * box.width) / 240, y: box.y + (y * box.width) / 240 };
  if (test.info().project.use.hasTouch) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  return errors;
}

// playing, heard by the wall, the name shown, the set on
const through = (page) => game(page, () => {
  const d = window.partyWall.door, g = window.partyWall.game;
  return d.playing && !d.pending && !!g.label && g.sound === 'on' && Array.from(g.show).some((v) => v > 0);
});

test('first visit: one tap on PLAY, and a London station comes through the wall by itself', async ({ page }) => {
  const errors = await firstVisit(page);
  await expect.poll(() => through(page), { timeout: 8000 }).toBe(true);
  const s = await game(page, () => {
    const d = window.partyWall.door, g = window.partyWall.game;
    return { where: g.stations[d.index].where, dead: g.stations.filter((st) => !st.ok).length, first: window.firstDrawn === d.index };
  });
  expect(s).toEqual({ where: 'london', dead: 0, first: true });
  expect(errors).toEqual([]);
});

test('first visit on a slow connection: the wall arrives late, and the first station still plays', async ({ page }) => {
  const errors = await firstVisit(page, { worklet: 2500 });
  await expect.poll(() => through(page), { timeout: 12000 }).toBe(true);
  expect(await game(page, () => [window.firstDrawn === window.partyWall.door.index, window.partyWall.game.stations.filter((st) => !st.ok).length]))
    .toEqual([true, 0]);
  expect(errors).toEqual([]);
});

test('first visit, and the first station drawn is off the air: the next one plays without a touch', async ({ page }) => {
  const errors = await firstVisit(page, { first: '/404' });
  await expect.poll(() => through(page), { timeout: 10000 }).toBe(true);
  expect(await game(page, () => window.partyWall.door.index !== window.firstDrawn)).toBe(true);
  expect(errors).toEqual([]);
});

test('the second visit starts where the first left off', async ({ page }) => {
  await firstVisit(page);
  await expect.poll(() => through(page), { timeout: 8000 }).toBe(true);
  const name = await game(page, () => window.partyWall.game.label);
  await page.reload();
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
  await page.evaluate((url) => { for (const st of window.partyWall.game.stations) if (st.url) st.url = url; }, RADIO + '/ok');
  const box = await page.locator('#screen').boundingBox();
  const y = await game(page, () => window.partyWall.game.MENU_Y + 6);
  if (test.info().project.use.hasTouch) await page.touchscreen.tap(box.x + (60 * box.width) / 240, box.y + (y * box.width) / 240);
  else await page.mouse.click(box.x + (60 * box.width) / 240, box.y + (y * box.width) / 240);
  await expect.poll(() => through(page), { timeout: 8000 }).toBe(true);
  expect(await game(page, () => window.partyWall.game.label)).toBe(name);
});
