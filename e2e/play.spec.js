// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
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
  const g = await game(page, () => { const g = window.partyWall.game; return { H: g.H, room: g.PAD_Y - g.WALL_END, oy: window.partyWall.layout.oy() }; });
  expect(g.H).toBeGreaterThan(380); // a tall phone: the air and the set take the height
  expect(g.room).toBe(150); // the room never does
  expect(g.oy).toBe(0); // no dead wall above or below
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

test('a finger, not a mouse: one tap on PLAY and the sound comes on', async ({ page, browserName }) => {
  const errors = await open(page);
  const p = await center(page, 60, await game(page, () => window.partyWall.game.MENU_Y + 6));
  await page.touchscreen.tap(p.x, p.y);
  await expect.poll(() => game(page, () => window.partyWall.door.ctx && window.partyWall.door.ctx.state), { timeout: 5000 }).toBe('running');
  await expect.poll(() => game(page, () => window.partyWall.game.label), { timeout: 5000 }).toBe('NEXT DOOR');
  await expect.poll(() => game(page, () => Array.from(window.partyWall.game.show).reduce((a, b) => a + b, 0)), { timeout: 5000 }).toBeGreaterThan(0);
  void browserName;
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

test('a drag in the room or on the grip moves the paddle and leaves the station alone; holding opens the menu, but not mid-rally', async ({ page }) => {
  await open(page);
  await start(page);
  for (const gy of [await game(page, () => window.partyWall.game.WALL_END + 60), await game(page, () => window.partyWall.game.GRIP_Y + 12)]) {
    await game(page, () => { const g = window.partyWall.game; g.padX = g.padWant = 90; }); // room to move right
    const before = await game(page, () => window.partyWall.game.padWant);
    const a = await center(page, 100, gy);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + i * 8, a.y);
    await page.mouse.up();
    expect(await game(page, () => window.partyWall.game.padWant)).toBeGreaterThan(before + 10); // a busy machine may merge moves
    expect(await game(page, () => window.partyWall.game.label)).toBe('NEXT DOOR');
  }
  const a = await center(page, 100, await game(page, () => window.partyWall.game.WALL_END + 60));
  const hold = async () => { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); };
  await game(page, () => { const g = window.partyWall.game; g.launch(); g.ballY = g.WALL_END + 40; g.ballVy = -10; g.ballVx = 0; });
  await hold(); // a thumb resting while the ball is away
  expect(await game(page, () => window.partyWall.game.menuOn)).toBe(false);
  await game(page, () => { const g = window.partyWall.game; g.state = 1; }); // no ball in flight
  await hold();
  expect(await game(page, () => window.partyWall.game.menuOn)).toBe(true);
});

test('the dial: dragging the tape passes through static to the next station, which comes through the wall', async ({ page }) => {
  const errors = await open(page);
  await start(page);
  const pad = await game(page, () => window.partyWall.game.padWant);
  const y = await game(page, () => window.partyWall.game.GLASS_Y + 22);
  const a = await center(page, 160, y), b = await center(page, 120, y);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, a.y, { steps: 4 }); // half a station along: between them
  await expect.poll(() => game(page, () => window.partyWall.door.hiss)).toBeGreaterThan(0.5);
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.waitForTimeout(400); // rests there
  await page.mouse.up();
  await expect.poll(() => game(page, () => window.partyWall.game.label), { timeout: 5000 }).toBe('UPSTAIRS');
  await expect.poll(() => game(page, () => window.partyWall.door.hiss)).toBe(0);
  expect(await game(page, () => window.partyWall.game.padWant)).toBe(pad); // the paddle never moved
  // a tap left of the needle: back a station
  await tapGame(page, 40, y);
  await expect.poll(() => game(page, () => window.partyWall.game.label), { timeout: 5000 }).toBe('NEXT DOOR');
  // the lock screen knows
  const title = await game(page, () => navigator.mediaSession && navigator.mediaSession.metadata && navigator.mediaSession.metadata.title);
  if (title !== undefined && title !== null) expect(title).toBe('NEXT DOOR');
  expect(errors).toEqual([]);
});

test('out of sight it goes quiet and lets the stream go; back in sight it plays again', async ({ page }) => {
  const errors = await open(page);
  await start(page);
  const hide = (h) => page.evaluate((hidden) => {
    Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, h);
  await hide(true);
  await expect.poll(() => game(page, () => window.partyWall.door.ctx.state)).toBe('suspended');
  await page.waitForTimeout(1000);
  expect(await game(page, () => window.partyWall.game.sound)).not.toBe('stopped'); // a deliberate quiet is no fault
  await hide(false);
  await expect.poll(() => game(page, () => window.partyWall.door.ctx.state)).toBe('running');
  // AWAY: PLAYS keeps it going
  await game(page, () => { window.partyWall.game.settings.away = true; });
  await hide(true);
  await page.waitForTimeout(300);
  expect(await game(page, () => window.partyWall.door.ctx.state)).toBe('running');
  await hide(false);
  expect(errors).toEqual([]);
});

test('the set starts switched off, PLAY knocks twice, and a sound stopped by the browser stops the ball until a tap', async ({ page }) => {
  const errors = await open(page);
  expect(await game(page, () => window.partyWall.game.sound)).toBe('off');
  expect(await game(page, () => window.partyWall.game.hinting)).toBe(true);
  await page.evaluate(() => { // count what goes to the audio thread
    const d = window.partyWall.door, send = d.send.bind(d);
    window.sent = [];
    d.send = (m) => { window.sent.push(m); return send(m); };
  });
  await start(page);
  await expect.poll(() => game(page, () => window.partyWall.game.sound)).toBe('on');
  await expect.poll(() => page.evaluate(() => window.sent.filter((m) => m.type === 'strike' && m.hz === 330).length)).toBe(2);
  // the browser suspends the sound while the page is in sight
  await game(page, () => { const g = window.partyWall.game; g.robot = false; g.launch(); });
  await page.evaluate(() => window.partyWall.door.ctx.suspend());
  await expect.poll(() => game(page, () => window.partyWall.game.sound), { timeout: 3000 }).toBe('stopped');
  const at = await game(page, () => [window.partyWall.game.ballX, window.partyWall.game.ballY]);
  await page.waitForTimeout(500);
  expect(await game(page, () => [window.partyWall.game.ballX, window.partyWall.game.ballY])).toEqual(at);
  await tapGame(page, 200, await game(page, () => window.partyWall.game.WALL_Y - 10)); // a tap in the air, where TAP is
  await expect.poll(() => game(page, () => window.partyWall.game.sound)).toBe('on');
  expect(errors).toEqual([]);
});

test('settings are kept for next time', async ({ page }) => {
  await open(page);
  const y = await game(page, () => window.partyWall.game.MENU_Y + 19 * 2 + 6);
  await tapGame(page, 200, await game(page, () => window.partyWall.game.WALL_Y + 10)); // wakes the sound (a tap on nothing)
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
  expect(await game(page, () => window.partyWall.game.H)).toBe(300);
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

// Streams drift: this walks the whole dial and says which stations really come through the wall.
test('@live @dial every station on the dial plays through the wall', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'the Linux WebKit build has no MP3 decoder');
  test.setTimeout(20 * 60000);
  await open(page, '/');
  await tapGame(page, 60, await game(page, () => window.partyWall.game.MENU_Y + 6));
  await page.waitForFunction(() => window.partyWall.door.ready);
  const n = await game(page, () => window.partyWall.game.stations.filter((st) => st.machine === undefined).length);
  const dead = [];
  for (let i = 0; i < n; i++) {
    const name = await page.evaluate((k) => { const p = window.partyWall; p.game.stations[k].ok = true; p.game.dialTo(k); return p.game.stations[k].name; }, i);
    let ok = false;
    try {
      await page.waitForFunction((k) => {
        const p = window.partyWall;
        return p.door.index === k && p.door.playing && !p.door.dry && p.game.label;
      }, i, { timeout: 25000 });
      ok = true;
    } catch (e) { /* would not play */ }
    console.log(`  ${ok ? 'plays ' : 'SILENT'} ${name}`);
    if (!ok) dead.push(name);
  }
  expect(dead.length, `silent: ${dead.join(', ')}`).toBeLessThanOrEqual(Math.floor(n / 5));
});
