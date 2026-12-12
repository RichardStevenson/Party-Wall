// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// A storm of hands on the real page: drags, flicks on the dial, taps, holds, leaving and coming back, turning the
// phone, the sound stopped by the browser, with stations on the dial that cut out, hang up, fail and are not
// there. Afterwards: no errors, the game still running, memory steady, and the radio settled on what the dial says.
import { test, expect } from '@playwright/test';

const RADIO = 'http://localhost:4180';
const game = (page, f, arg) => page.evaluate(f, arg);

test.skip(({ browserName }) => browserName === 'webkit' && !process.env.WEBKIT_AUDIO, 'WebKit here decodes MP3 only with a sound server running (WEBKIT_AUDIO=1)');

async function storm(page, seconds, seed) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|404|ERR_/.test(m.text())) errors.push(m.text()); });
  await page.goto('/?live=0');
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
  await page.evaluate((radio) => {
    const g = window.partyWall.game;
    const bad = [['CUT', '/cut/5'], ['HANGS UP', '/end/6'], ['FLAKY', `/flaky/3/4/${Date.now()}`], ['GONE', '/404'], ['GOOD', '/ok'],
      ['STALLS', '/stall/7'], ['SLOW', '/slow/5'], ['GOOD TOO', '/ok?2']];
    g.stations = [...bad.map(([name, path]) => ({ name, url: radio + path, ok: true, where: 'london' })), ...g.stations];
  }, RADIO);
  const box = await page.locator('#screen').boundingBox();
  const at = async (gx, gy) => {
    const b = await page.locator('#screen').boundingBox();
    const s = b.width / (await game(page, () => window.partyWall.layout.ox() * 2 + 240));
    return { x: b.x + (gx + (await game(page, () => window.partyWall.layout.ox()))) * s, y: b.y + (gy + (await game(page, () => window.partyWall.layout.oy()))) * s };
  };
  void box;
  let s = seed >>> 0 || 1;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const p0 = await at(60, await game(page, () => window.partyWall.game.MENU_Y + 6));
  await page.mouse.click(p0.x, p0.y); // PLAY
  await page.waitForFunction(() => window.partyWall.door.ready);
  const heap0 = await game(page, () => (performance.memory ? performance.memory.usedJSHeapSize : 0));
  const end = Date.now() + seconds * 1000;
  let actions = 0;
  while (Date.now() < end) {
    actions++;
    const g = await game(page, () => { const g = window.partyWall.game; return { H: g.H, glass: g.GLASS_Y, room: g.WALL_END, pad: g.PAD_Y, grip: g.GRIP_Y }; });
    const r = rand();
    if (r < 0.35) { // steer, from the room or the grip
      const y = rand() < 0.5 ? g.room + 20 + rand() * 100 : g.grip + 5 + rand() * Math.max(1, g.H - g.grip - 8);
      const a = await at(40 + rand() * 160, y);
      await page.mouse.move(a.x, a.y); await page.mouse.down();
      for (let i = 0; i < 6; i++) await page.mouse.move(a.x + (rand() - 0.5) * 300, a.y, { steps: 2 });
      await page.mouse.up();
    } else if (r < 0.55) { // the dial: a drag or a flick
      const a = await at(40 + rand() * 160, g.glass + 20);
      await page.mouse.move(a.x, a.y); await page.mouse.down();
      await page.mouse.move(a.x + (rand() - 0.5) * 400, a.y, { steps: 1 + Math.floor(rand() * 6) });
      await page.mouse.up();
    } else if (r < 0.65) { // a tap anywhere
      const a = await at(rand() * 240, rand() * g.H);
      await page.mouse.click(a.x, a.y);
    } else if (r < 0.7) { // a hold
      const a = await at(120, g.room + 40);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.waitForTimeout(650); await page.mouse.up();
    } else if (r < 0.75) { // away and back
      await page.evaluate((hidden) => {
        Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }, true);
      await page.waitForTimeout(200 + rand() * 1500);
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    } else if (r < 0.8) { // turn the phone, or a different phone
      const sizes = [[412, 915], [915, 412], [375, 667], [393, 852], [800, 600]];
      const [w, h] = sizes[Math.floor(rand() * sizes.length)];
      await page.setViewportSize({ width: w, height: h });
    } else if (r < 0.83) { // the browser stops the sound; a tap brings it back
      await page.evaluate(() => window.partyWall.door.ctx.suspend());
      await page.waitForTimeout(300);
    } else if (r < 0.86) { // keys
      await page.keyboard.press(['[', ']', 'Escape', 'ArrowUp', 'ArrowDown', ' '][Math.floor(rand() * 6)]);
    } else {
      await page.waitForTimeout(rand() * 1200);
    }
  }
  // settle: on a good station, left alone
  await page.setViewportSize({ width: 412, height: 915 });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const g = window.partyWall.game;
    g.menuOn = false;
    g.dialTo(g.stations.findIndex((st) => st.name === 'GOOD'));
  });
  const p1 = await at(120, (await game(page, () => window.partyWall.game.WALL_Y)) - 10);
  await page.mouse.click(p1.x, p1.y); // a tap, in case the sound was stopped
  await expect.poll(() => game(page, () => {
    const d = window.partyWall.door, g = window.partyWall.game;
    return d.index >= 0 && g.stations[d.index].name === 'GOOD' && d.playing && g.label === 'GOOD' && g.sound === 'on';
  }), { timeout: 20000, message: 'settled on GOOD' }).toBe(true).catch(async (e) => {
    const why = await game(page, () => {
      const d = window.partyWall.door, g = window.partyWall.game;
      return JSON.stringify({ index: d.index, station: d.station && d.station.name, playing: d.playing, pending: d.pending, want: d.want,
        blocked: d.blocked, asleep: d.asleep, ctx: d.ctx.state, label: g.label, sound: g.sound, now: g.now, target: g.target, asked: g.asked,
        held: g.dialHeld, needle: Math.round(g.needle), ok: g.stations.map((st) => +st.ok).join(''), vis: document.visibilityState, menu: g.menuOn });
    });
    throw new Error(`${e.message}\n${why}`);
  });
  // the game is still running
  const t0 = await game(page, () => window.partyWall.game.stats.paddle + window.partyWall.game.stateMs);
  await page.waitForTimeout(1000);
  expect(await game(page, () => window.partyWall.game.stats.paddle + window.partyWall.game.stateMs)).not.toBe(t0);
  const heap1 = await game(page, () => (performance.memory ? performance.memory.usedJSHeapSize : 0));
  if (heap0) expect(heap1, `heap ${heap0} -> ${heap1}`).toBeLessThan(heap0 * 3 + 20e6);
  expect(errors).toEqual([]);
  return actions;
}

test('a storm of hands, half a minute', async ({ page }) => {
  test.setTimeout(120000);
  const n = await storm(page, 30, 1234);
  expect(n).toBeGreaterThan(20);
});

for (const seed of [7, 99, 2026]) {
  test(`@soak a storm of hands, three minutes (seed ${seed})`, async ({ page }) => {
    test.setTimeout(300000);
    await storm(page, 180, seed);
  });
}
