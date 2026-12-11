import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// a window and a canvas, as far as the input needs them
globalThis.window = new EventTarget();
const { Input, HOLD_MS } = await import('../src/input.js');

let target, input, firsts, now = 0;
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
  // 2 css pixels to a game pixel; the game's window starts at css (0, 0); the air ends at game y 40
  input = new Input(target, { toGame: (x, y) => ({ x: x / 2, y: y / 2 }), scale: () => 2, skyBottom: () => 40, onFirst: () => firsts++ });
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

test('a tap in the air above the wall changes station: left back, right on', () => {
  down(40, 20); now += 50; up(40, 20);
  assert.equal(input.take(16).skip, -1);
  down(400, 20); now += 50; up(400, 20);
  const p = input.take(16);
  assert.equal(p.skip, 1);
  assert.equal(p.tap, null);
});

test('a quick flick up or down changes station', () => {
  down(200, 600); now += 120; move(205, 500); up(205, 480);
  assert.equal(input.take(16).skip, 1);
  down(200, 400); now += 120; up(190, 520);
  assert.equal(input.take(16).skip, -1);
  down(200, 400); now += 900; up(200, 520); // too slow to be a flick
  assert.equal(input.take(16).skip, 0);
});

test('holding still opens the menu, and is not a tap', async () => {
  performance.now = realNow;
  down(200, 400);
  await new Promise((r) => setTimeout(r, HOLD_MS + 60));
  up(200, 400);
  const p = input.take(16);
  assert.equal(p.home, true);
  assert.equal(p.tap, null);
  // moving while held is a drag, not a hold
  down(200, 400); move(260, 400);
  await new Promise((r) => setTimeout(r, HOLD_MS + 60));
  up(260, 400);
  assert.equal(input.take(16).home, false);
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
