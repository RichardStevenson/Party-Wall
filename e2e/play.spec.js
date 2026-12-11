import { test, expect } from '@playwright/test';

// The machine next door only (?live=0): no network needed.
const MACHINE = '/?live=0';

async function open(page, url = MACHINE) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.partyWall && window.partyWall.game.bricks === 112);
  return errors;
}
const game = (page, f) => page.evaluate(f);
async function center(page, gx, gy) { // a point in the game's own pixels, in css pixels
  return page.evaluate(([x, y]) => {
    const c = document.getElementById('screen').getBoundingClientRect(), p = window.partyWall;
    const s = c.width / document.getElementById('screen').width;
    const r = p.game; void r;
    return { x: c.left + (x + p.layout.ox()) * s, y: c.top + (y + p.layout.oy()) * s };
  }, [gx, gy]);
}
async function tapGame(page, gx, gy) {
  const p = await center(page, gx, gy);
  await page.mouse.click(p.x, p.y);
}
async function start(page) {
  const y = await game(page, () => window.partyWall.game.MENU_Y + 6);
  await tapGame(page, 60, y); // PLAY
  await page.waitForFunction(() => window.partyWall.door.ready && window.partyWall.game.label === 'NEXT DOOR');
  await expect.poll(() => game(page, () => window.partyWall.game.menuOn)).toBe(false);
}

test('the page fills the phone, the wall goes up behind the menu, nothing goes wrong', async ({ page }) => {
  const errors = await open(page);
  const box = await page.locator('#screen').boundingBox();
  const vp = page.viewportSize();
  expect(box.width).toBeGreaterThanOrEqual(vp.width - 1);
  expect(box.height).toBeGreaterThanOrEqual(vp.height - 1);
  expect(await game(page, () => window.partyWall.game.menuOn)).toBe(true);
  expect(await game(page, () => window.partyWall.game.H)).toBeGreaterThan(300); // a tall phone, a tall room
  expect(errors).toEqual([]);
});

test('a tap on PLAY turns on next door: the machine comes through the wall and is heard', async ({ page }) => {
  const errors = await open(page);
  await start(page);
  expect(await game(page, () => window.partyWall.door.ctx.state)).toBe('running');
  // the audio thread reports what it hears: the bands light, onsets loosen bricks
  await expect.poll(() => game(page, () => Array.from(window.partyWall.game.show).reduce((a, b) => a + b, 0)), { timeout: 5000 }).toBeGreaterThan(0);
  await expect.poll(() => game(page, () => window.partyWall.game.stats.loosened), { timeout: 8000 }).toBeGreaterThan(0);
  await expect.poll(() => game(page, () => window.partyWall.game.lock), { timeout: 5000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('the wall really filters what is heard', async ({ page }) => {
  await open(page);
  await start(page);
  const level = () => page.evaluate(async () => {
    const { door } = window.partyWall;
    if (!window.ear) { window.ear = door.ctx.createAnalyser(); window.ear.fftSize = 2048; door.node.connect(window.ear); }
    let sum = 0, n = 0;
    const buf = new Float32Array(2048);
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 50));
      window.ear.getFloatTimeDomainData(buf);
      for (const v of buf) { sum += v * v; n++; }
    }
    return 10 * Math.log10(sum / n + 1e-12);
  });
  await game(page, () => { window.partyWall.game.menuOn = true; }); // the game waits; the wall stays whole
  await page.waitForTimeout(500);
  const shut = await level();
  await game(page, () => { const g = window.partyWall.game; g.through = true; });
  await page.waitForTimeout(600);
  const open_ = await level();
  expect(open_ - shut).toBeGreaterThan(12);
});

test('a drag moves the paddle; a flick changes the station; holding opens the menu', async ({ page }) => {
  await open(page);
  await start(page);
  const before = await game(page, () => window.partyWall.game.padWant);
  const a = await center(page, 100, 300);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + i * 8, a.y);
  await page.mouse.up();
  const after = await game(page, () => window.partyWall.game.padWant);
  expect(after).toBeGreaterThan(before + 20);
  // flick up: next door retunes
  await page.mouse.move(a.x, a.y + 60);
  await page.mouse.down();
  await page.mouse.move(a.x, a.y - 10, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => game(page, () => window.partyWall.game.label)).toBe('UPSTAIRS');
  // a tap in the air, on the left: back again
  await tapGame(page, 30, 8);
  await expect.poll(() => game(page, () => window.partyWall.game.label)).toBe('NEXT DOOR');
  // hold still
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  expect(await game(page, () => window.partyWall.game.menuOn)).toBe(true);
});

test('settings are kept for next time', async ({ page }) => {
  await open(page);
  const y = await game(page, () => window.partyWall.game.MENU_Y + 19 * 4 + 6);
  await tapGame(page, 200, 120); // wakes the sound (a tap on nothing)
  await page.waitForFunction(() => window.partyWall.door.ready);
  await tapGame(page, 60, y); // BALL: STEADY -> QUICK
  await expect.poll(() => game(page, () => window.partyWall.game.settings.ball)).toBe(2);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('party-wall')).settings.ball)).toBe(2);
  await page.reload();
  await page.waitForFunction(() => window.partyWall);
  expect(await game(page, () => window.partyWall.game.settings.ball)).toBe(2);
});

test('left alone it plays itself, smoothly', async ({ page, browserName }) => {
  const errors = await open(page);
  await start(page);
  const fps = await page.evaluate(() => new Promise((r) => {
    let n = 0; const t0 = performance.now();
    const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(n / 3); };
    requestAnimationFrame(f);
  }));
  expect(fps).toBeGreaterThanOrEqual(browserName === 'webkit' ? 20 : 45); // headless WebKit holds itself to 30
  // and a frame costs little: the step and the picture, timed in the page
  const ms = await page.evaluate(() => {
    const { game } = window.partyWall, t0 = performance.now();
    for (let i = 0; i < 60; i++) { game.step(16, {}); window.partyWall.renderer.draw(game); }
    return (performance.now() - t0) / 60;
  });
  console.log(`  ${fps.toFixed(0)} frames a second, ${ms.toFixed(2)} ms a frame`);
  expect(ms).toBeLessThan(8);
  await expect.poll(() => game(page, () => window.partyWall.game.stats.paddle), { timeout: 30000 }).toBeGreaterThan(2);
  await expect.poll(() => game(page, () => window.partyWall.game.stats.broken), { timeout: 30000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('turned on its side, it still fits', async ({ page }) => {
  const errors = await open(page);
  const vp = page.viewportSize();
  await page.setViewportSize({ width: vp.height, height: vp.width });
  await page.waitForTimeout(400);
  const box = await page.locator('#screen').boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(vp.height - 1);
  expect(await game(page, () => window.partyWall.game.H)).toBe(240);
  expect(errors).toEqual([]);
});

test('@live next door plays a real station through the wall', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'the Linux WebKit build has no MP3 decoder');
  const errors = await open(page, '/');
  await tapGame(page, 60, await game(page, () => window.partyWall.game.MENU_Y + 6));
  await page.waitForFunction(() => {
    const p = window.partyWall;
    return p.door.station && p.door.station.machine === undefined && p.door.playing && p.game.label;
  }, null, { timeout: 30000 });
  const name = await game(page, () => window.partyWall.game.label);
  await expect.poll(() => game(page, () => window.partyWall.door.dry), { timeout: 10000 }).toBe(false);
  await expect.poll(() => game(page, () => window.partyWall.game.stats.loosened), { timeout: 20000 }).toBeGreaterThan(0);
  console.log(`  live: ${name}, lock ${await game(page, () => window.partyWall.game.lock.toFixed(2))}`);
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});
