// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// What is counted: a line on the first screen and the menu leads to it, and the menu can stop the counting.
import { test, expect } from '@playwright/test';
import { gameToPage } from './at.js';

const tapAt = async (page, gx, gy) => {
  const at = await gameToPage(page, gx, gy);
  if (page.context()._options.hasTouch) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
};

test('the line on the first screen leads to what is counted, and back to the wall', async ({ page }) => {
  await page.goto('/?live=0');
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
  await page.waitForFunction(() => window.partyWall.game.linkY() !== null, null, { timeout: 9000 }); // on a short screen it takes turns
  const y = await page.evaluate(() => window.partyWall.game.linkY());
  await tapAt(page, 120, y + 3);
  await page.waitForURL(/privacy\.html$/);
  await expect(page.locator('h1')).toHaveText('WHAT IS COUNTED');
  await expect(page.getByText('set VISITS to NOT COUNTED')).toBeVisible();
  await page.getByText('BACK TO THE WALL').click();
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
});

test('VISITS in the menu: NOT COUNTED is kept, and nothing is loaded to count', async ({ page }) => {
  await page.goto('/?live=0');
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.menuOn);
  const g = () => page.evaluate(() => { const p = window.partyWall.game; return { counted: p.settings.counted, y: p.MENU_Y + p.MENU_GAP * 7 + 6 }; });
  const before = await g();
  expect(before.counted).toBe(true);
  await tapAt(page, 150, before.y);
  await expect.poll(async () => (await g()).counted).toBe(false);
  await page.reload();
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.menuOn);
  expect((await g()).counted).toBe(false);
  // a test browser is never counted in any case, nor a page off the real site
  expect(await page.evaluate(() => !!document.querySelector('script[src*="cloudflareinsights"]'))).toBe(false);
});

test('a browser that asks not to be tracked: the menu says NOT COUNTED and cannot be changed', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true }));
  await page.goto('/?live=0');
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.menuOn);
  expect(await page.evaluate(() => window.partyWall.game.notTracked)).toBe(true);
  const y = await page.evaluate(() => { const p = window.partyWall.game; return p.MENU_Y + p.MENU_GAP * 7 + 6; });
  await tapAt(page, 150, y);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.partyWall.game.settings.counted)).toBe(true); // untouched: the browser's no stands
});
