// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// a window and a canvas, as far as the input needs them
globalThis.window = new EventTarget();
const { Input, HOLD_MS, gain } = await import('../src/input.js');

let target, input, firsts, gestures = 0, now = 0;
const realNow = performance.now.bind(performance);
performance.now = () => now;
function ev(type, props) {
  const e = new Event(type, { cancelable: true });
  return Object.assign(e, { pointerId: 1, ...props });
}
const down = (x, y, id = 1) => target.dispatchEvent(ev('pointerdown', { clientX: x, clientY: y, pointerId: id }));
const move = (x, y, id = 1) => target.dispatchEvent(ev('pointermove', { clientX: x, clientY: y, pointerId: id }));
const up = (x, y, id = 1) => target.dispatchEvent(ev('pointerup', { clientX: x, clientY: y, pointerId: id }));
const key = (k, type = 'keydown', extra = {}) => window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { key: k, ...extra }));

beforeEach(() => {
  target = new EventTarget();
  firsts = 0;
  // 2 css pixels to a game pixel; the game's window starts at css (0, 0); the dial's glass is game y 400 to 444
  input = new Input(target, { toGame: (x, y) => ({ x: x / 2, y: y / 2 }), scale: () => 2,
    zoneAt: (y) => (y >= 400 && y < 444 ? 'dial' : 'play'), onFirst: () => firsts++, onGesture: () => gestures++ });
  gestures = 0;
});

test('the first touch wakes the sound, once', () => {
  down(100, 300); up(100, 300);
  down(100, 300); up(100, 300);
  assert.equal(firsts, 1);
});

test('a drag moves the paddle by the drag, in game pixels', () => {
  down(100, 400);
  now += 50; move(160, 402);
  now += 50; move(140, 410);
  assert.equal(input.take(16).dx, 20);
  now += 50; up(200, 410);
  const p = input.take(16);
  assert.equal(p.dx, 30);
  assert.equal(p.tap, null, 'a drag is not a tap');
});

test('a short still touch is a tap, where it fell', () => {
  down(200, 500); now += 80; up(203, 502);
  assert.deepEqual(input.take(16).tap, { x: 101.5, y: 251 });
});

test('a touch that starts on the dial turns the dial, and never the paddle', () => {
  down(200, 820);
  let p = input.take(16);
  assert.equal(p.held, 'dial');
  move(160, 820); now += 30;
  move(100, 600); now += 30; // wandering off the glass is still the dial
  p = input.take(16);
  assert.equal(p.dial, -50);
  assert.equal(p.dx, 0);
  now += 10; up(60, 600);
  p = input.take(16);
  assert.equal(p.lift.zone, 'dial');
  assert.ok(p.lift.vx < -200, `let go moving left: ${p.lift.vx}`);
  assert.equal(p.held, null);
});

test('a touch that starts anywhere else steers the paddle, even across the glass', () => {
  down(200, 400);
  move(260, 830);
  const p = input.take(16);
  assert.equal(p.held, 'play');
  assert.equal(p.dx, 30);
  assert.equal(p.dial, 0);
  up(260, 830);
});

test('a flick up or down does nothing now: the dial does the tuning', () => {
  down(200, 400); now += 100; up(200, 300);
  const p = input.take(16);
  assert.equal(p.skip, 0);
  assert.equal(p.tap, null);
});

test('a tap on the glass is a tap where it fell; the game steps the dial', () => {
  down(100, 840); now += 50; up(100, 840);
  assert.deepEqual(input.take(16).tap, { x: 50, y: 420 });
});

test('holding still on the dial is holding the tape, not the menu', async () => {
  down(200, 840);
  await new Promise((r) => setTimeout(r, HOLD_MS + 60));
  assert.equal(input.take(16).hold, false);
  up(200, 840);
});

test('a mouse wheel turns the dial', () => {
  target.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { deltaX: 0, deltaY: 40, deltaMode: 0 }));
  assert.equal(input.take(16).wheel, 10);
});

test('holding still is a hold (the game decides if it opens the menu), and is not a tap', async () => {
  performance.now = realNow;
  down(200, 400);
  await new Promise((r) => setTimeout(r, HOLD_MS + 60));
  up(200, 400);
  const p = input.take(16);
  assert.equal(p.hold, true);
  assert.equal(p.home, false, 'only a key is always the menu');
  assert.equal(p.tap, null);
  // moving while held is a drag, not a hold
  down(200, 400); move(260, 400);
  await new Promise((r) => setTimeout(r, HOLD_MS + 60));
  up(260, 400);
  assert.equal(input.take(16).hold, false);
  performance.now = () => now;
});

test('a second finger is ignored while the first steers', () => {
  down(100, 400, 1);
  down(300, 400, 2); move(400, 400, 2); up(400, 400, 2);
  move(110, 400, 1);
  assert.equal(input.take(16).dx, 5);
  up(110, 400, 1);
});

test('keys: arrows held move the paddle by time; the rest are presses', () => {
  key('ArrowRight');
  assert.equal(input.take(500).dx, 130);
  key('ArrowRight', 'keyup');
  key('ArrowLeft');
  assert.equal(input.take(100).dx, -26);
  key('ArrowLeft', 'keyup');
  key(' '); assert.equal(input.take(16).select, true);
  key('Enter'); assert.equal(input.take(16).select, true);
  key(']'); assert.equal(input.take(16).skip, 1);
  key('['); assert.equal(input.take(16).skip, -1);
  key('Escape'); assert.equal(input.take(16).home, true);
  key('ArrowDown'); key('ArrowDown'); key('ArrowUp');
  assert.equal(input.take(16).rows, 1);
  key('x'); key('r', 'keydown', { ctrlKey: true });
  const p = input.take(16);
  assert.deepEqual([p.dx, p.select, p.skip, p.home], [0, false, 0, false], 'others pass by');
  window.dispatchEvent(new Event('blur'));
});

test('a slow finger moves the paddle exactly as far; a quick swipe carries it further, so the thumb keeps off the edges', () => {
  assert.equal(gain(0), 1);
  assert.equal(gain(150), 1);
  assert.ok(gain(400) > 1.3 && gain(400) < 1.8);
  assert.equal(gain(5000), 1.8);
  const ev2 = (type, x) => Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, pointerType: 'touch', clientX: x, clientY: 300 });
  target.dispatchEvent(ev2('pointerdown', 100));
  now += 100; target.dispatchEvent(ev2('pointermove', 110));
  assert.equal(input.take(16).dx, 5, 'slow: one to one');
  now += 10; target.dispatchEvent(ev2('pointermove', 150));
  assert.equal(input.take(16).dx, 20 * 1.8, 'quick: further');
  target.dispatchEvent(ev2('pointerup', 150));
  // a mouse is never sped up
  down(100, 300); now += 10; move(150, 300);
  assert.equal(input.take(16).dx, 25);
  up(150, 300);
});

test('sound is asked for again at every finger lift and key, not just the first touch down', () => {
  down(100, 300);
  assert.equal(firsts, 1);
  assert.equal(gestures, 0, 'a touch going down does not count');
  up(100, 300);
  assert.equal(gestures, 1, 'the finger lifting does');
  down(100, 300); up(100, 300);
  assert.equal(gestures, 2);
  key(' ');
  assert.ok(gestures >= 3, 'and a key');
});
