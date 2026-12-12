// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Privacy and the visit counter. PRIVACY, small in the corner with the menu, leads to the page; the page's switch
// is what the game obeys; the counter is loaded only when it may be, with the site's own token; and what it sends
// gets out (or, switched off, does not). Test browsers are never counted for real: here the counting is allowed by
// window.partyWallCountTest and everything bound for Cloudflare is caught before it leaves.
import { test, expect } from '@playwright/test';
import { gameToPage } from './at.js';
import { TOKEN, BEACON } from '../src/count.js';

const RUM = /cloudflareinsights\.com\/cdn-cgi\/rum/;
const FAKE_BEACON = `(() => {
  const cfg = JSON.parse(document.currentScript.getAttribute('data-cf-beacon'));
  const send = (kind) => navigator.sendBeacon('https://cloudflareinsights.com/cdn-cgi/rum', JSON.stringify({ kind, siteToken: cfg.token, location: location.href }));
  send('load');
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send('hidden'); });
})();`;

// a page where counting is allowed, the beacon is ours (or Cloudflare's own, `real`), and every report is caught
async function counting(page, { real = false, gpc = false } = {}) {
  const sent = [];
  await page.addInitScript((g) => {
    window.partyWallCountTest = true;
    if (g) Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true });
  }, gpc);
  if (!real) await page.route(BEACON, (r) => r.fulfill({ contentType: 'application/javascript', body: FAKE_BEACON }));
  await page.route(RUM, (r) => { sent.push(r.request().postData() || ''); return r.fulfill({ status: 204 }); });
  return sent;
}
const beaconTag = (page) => page.evaluate(() => {
  const s = document.querySelector('script[src*="cloudflareinsights"]');
  return s ? { src: s.src, cfg: JSON.parse(s.getAttribute('data-cf-beacon')) } : null;
});
const ready = (page) => page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
const tapAt = async (page, gx, gy) => {
  const at = await gameToPage(page, gx, gy);
  if (page.context()._options.hasTouch) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
};

test('PRIVACY in the corner leads to the page, and back to the wall', async ({ page }) => {
  await page.goto('/?live=0');
  await ready(page);
  const y = await page.evaluate(() => window.partyWall.game.linkY());
  expect(y).not.toBeNull();
  await tapAt(page, 120, y + 3);
  await page.waitForURL(/privacy\.html$/);
  await expect(page.locator('h1')).toHaveText('WHAT IS COUNTED');
  await page.getByText('BACK TO THE WALL').click();
  await ready(page);
});

test('counted: the counter is loaded once, from Cloudflare, with this site\'s token, and its reports get out', async ({ page }) => {
  const sent = await counting(page);
  await page.goto('/?live=0');
  await ready(page);
  const tag = await beaconTag(page);
  expect(tag).toEqual({ src: BEACON, cfg: { token: TOKEN, spa: false } });
  expect(TOKEN).toMatch(/^[0-9a-f]{32}$/);
  expect(await page.evaluate(() => document.querySelectorAll('script[src*="cloudflareinsights"]').length)).toBe(1);
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(JSON.parse(sent[0])).toMatchObject({ kind: 'load', siteToken: TOKEN });
  // the game's own sounds and requests are untouched by the guard on the way out
  expect(await page.evaluate(async () => (await fetch('privacy.html')).status)).toBe(200);
});

test('the page\'s switch: STOP, and the game loads no counter and sends nothing; START AGAIN, and it does', async ({ page }) => {
  const sent = await counting(page);
  await page.goto('/privacy.html');
  await expect(page.locator('#state')).toHaveText('ON');
  await page.locator('#flip').click();
  await expect(page.locator('#state')).toHaveText('OFF');
  await expect(page.locator('#flip')).toHaveText('START AGAIN');
  await page.goto('/?live=0');
  await ready(page);
  await page.waitForTimeout(500);
  expect(await beaconTag(page)).toBeNull();
  expect(sent).toEqual([]);
  // the game keeps the choice when it saves its own settings
  await page.evaluate(() => { const g = window.partyWall.game; g.menuSelect(2); });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('party-wall')).settings.counted)).toBe(false);
  await page.goto('/privacy.html');
  await expect(page.locator('#state')).toHaveText('OFF');
  await page.locator('#flip').click();
  await expect(page.locator('#state')).toHaveText('ON');
  await page.goto('/?live=0');
  await ready(page);
  expect(await beaconTag(page)).not.toBeNull();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
});

test('a browser that asks not to be tracked is not counted, unless its owner says otherwise on the page', async ({ page }) => {
  const sent = await counting(page, { gpc: true });
  await page.goto('/?live=0');
  await ready(page);
  await page.waitForTimeout(500);
  expect(await beaconTag(page)).toBeNull();
  expect(sent).toEqual([]);
  await page.goto('/privacy.html');
  await expect(page.locator('#state')).toHaveText('OFF. YOUR BROWSER ASKED');
  await page.locator('#flip').click(); // COUNT ANYWAY
  await expect(page.locator('#state')).toHaveText('ON');
  await page.goto('/?live=0');
  await ready(page);
  expect(await beaconTag(page)).not.toBeNull();
  await page.goto('/privacy.html');
  await page.locator('#flip').click(); // STOP: and the browser's own wish is back in force too
  await expect(page.locator('#state')).toHaveText('OFF');
});

test('a test browser, with nothing said, is never counted', async ({ page }) => {
  const sent = [];
  await page.route(RUM, (r) => { sent.push(1); return r.fulfill({ status: 204 }); });
  await page.route(BEACON, (r) => { sent.push(1); return r.abort(); });
  await page.goto('/?live=0');
  await ready(page);
  await page.waitForTimeout(500);
  expect(await beaconTag(page)).toBeNull();
  expect(sent).toEqual([]);
});

// Cloudflare's own counter, for real (it needs the internet: skipped without it). Its report is caught here.
test('Cloudflare\'s own counter loads and reports this site\'s token', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'once is enough');
  const reachable = await page.request.get(BEACON, { timeout: 8000 }).then((r) => r.ok()).catch(() => false);
  test.skip(!reachable, 'Cloudflare cannot be reached from here');
  const sent = await counting(page, { real: true });
  await page.goto('/?live=0');
  await ready(page);
  await page.waitForFunction(() => window.__cfBeacon || document.querySelector('script[src*="cloudflareinsights"]'), null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { // as if the player switched away: the counter reports
    Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    dispatchEvent(new Event('pagehide'));
  });
  await expect.poll(() => sent.length, { timeout: 15000 }).toBeGreaterThan(0);
  expect(sent.join('\n')).toContain(TOKEN);
});

// the site as published (weekly, with the live stations): the counter's token is in it, and the page is there
test('@live the published site carries the counter and the privacy page', async ({ request }) => {
  const site = 'https://richardstevenson.github.io/Party-Wall/';
  expect(await (await request.get(site + 'app.js')).text()).toContain(TOKEN);
  const page = await request.get(site + 'privacy.html');
  expect(page.ok()).toBe(true);
  expect(await page.text()).toContain('COUNTING THIS BROWSER');
});
