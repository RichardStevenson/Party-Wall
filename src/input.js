// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Fingers, mouse and keys, turned into what the game understands. A finger steering the paddle is sped up when it
// moves quickly (see gain).
//
// Where a touch lands decides what it is for, until it lifts: on the dial's glass it drags the tape; anywhere
// else it steers the paddle (which follows the drag, not the finger). A short still touch is a tap, where it fell;
// holding still away from the dial opens the menu. Keys: arrows, space or enter, [ and ], escape. A mouse wheel
// turns the dial.

export const HOLD_MS = 550;
const SLOP = 9; // css pixels a touch may wander and still be a tap
const TAP_MS = 320;
const KEY_SPEED = 260; // logical pixels a second with an arrow held
// A quick swipe carries the paddle further than the finger went (up to 1.8 times), a slow one exactly as far: the
// thumb can stay in the middle of the glass, away from the edges where a phone takes a swipe as 'back'.
export function gain(speed) {
  return 1 + 0.8 * Math.max(0, Math.min(1, (speed - 150) / 450));
}

export class Input {
  // toGame(clientX, clientY) -> { x, y } in the game's own pixels; scale() -> css pixels per game pixel;
  // zoneAt(gameY) -> 'dial' or 'play'
  // onGesture() is called for every lift of a finger, click and key: the moments a browser allows sound to start
  constructor(target, { toGame, scale, zoneAt = () => 'play', onFirst, onGesture }) {
    Object.assign(this, { target, toGame, scale, zoneAt, onFirst, onGesture });
    this.reset();
    this.touch = null;
    this.keys = new Set();
    this.first = true;
    target.addEventListener('pointerdown', (e) => this.down(e));
    target.addEventListener('pointermove', (e) => this.move(e));
    target.addEventListener('pointerup', (e) => { this.up(e); this.gesture(); });
    target.addEventListener('touchend', () => this.gesture(), { passive: true });
    target.addEventListener('click', () => this.gesture());
    target.addEventListener('pointercancel', () => this.cancel());
    target.addEventListener('contextmenu', (e) => e.preventDefault());
    target.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key));
    window.addEventListener('blur', () => { this.keys.clear(); this.cancel(); });
  }

  reset() {
    this.p = { dx: 0, dial: 0, wheel: 0, held: null, lift: null, rows: 0, select: false, skip: 0, home: false, hold: false, tap: null };
  }

  gesture() {
    if (this.onGesture) this.onGesture();
  }

  wake(e) {
    if (this.first) {
      this.first = false;
      if (this.onFirst) this.onFirst(e);
    }
  }

  down(e) {
    if (this.touch && this.touch.id !== e.pointerId) return; // one finger at a time; a second is ignored
    e.preventDefault();
    try { this.target.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    this.wake(e);
    const at = this.toGame(e.clientX, e.clientY);
    const t = (this.touch = { id: e.pointerId, zone: this.zoneAt(at.y), x0: e.clientX, y0: e.clientY, x: e.clientX,
      t0: performance.now(), far: 0, held: false, timer: 0, track: [[performance.now(), 0]], gx: 0, last: performance.now(),
      touch: e.pointerType === 'touch' });
    if (t.zone !== 'dial')
      t.timer = setTimeout(() => {
        if (this.touch === t && t.far <= SLOP) { t.held = true; this.p.hold = true; } // the game decides if it is the menu
      }, HOLD_MS);
  }

  move(e) {
    const t = this.touch;
    if (!t || t.id !== e.pointerId) return;
    e.preventDefault();
    const d = (e.clientX - t.x) / this.scale();
    const now0 = performance.now(), dt = Math.max(1, now0 - t.last);
    t.last = now0;
    if (t.zone === 'dial') this.p.dial += d;
    else this.p.dx += t.touch ? d * gain((Math.abs(d) * 1000) / dt) : d;
    t.gx += d;
    t.x = e.clientX;
    t.far = Math.max(t.far, Math.hypot(e.clientX - t.x0, e.clientY - t.y0));
    const now = performance.now();
    t.track.push([now, t.gx]);
    while (t.track.length > 2 && now - t.track[0][0] > 90) t.track.shift();
  }

  up(e) {
    const t = this.touch;
    if (!t || t.id !== e.pointerId) return;
    e.preventDefault();
    this.move(e);
    clearTimeout(t.timer);
    this.touch = null;
    if (t.held) return;
    const ms = performance.now() - t.t0;
    // how fast the finger was going as it let go, in game pixels a second
    const [t0, x0] = t.track[0], [t1, x1] = t.track[t.track.length - 1];
    const vx = t1 > t0 ? ((x1 - x0) * 1000) / (t1 - t0) : 0;
    this.p.lift = { zone: t.zone, vx };
    if (t.far <= SLOP && ms < TAP_MS + HOLD_MS) this.p.tap = this.toGame(e.clientX, e.clientY);
  }

  cancel() {
    if (this.touch) {
      clearTimeout(this.touch.timer);
      this.p.lift = { zone: this.touch.zone, vx: 0 };
    }
    this.touch = null;
  }

  wheel(e) {
    e.preventDefault();
    this.wake(e);
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    this.p.wheel += (e.deltaMode === 1 ? d * 16 : d) / 4;
  }

  keyDown(e) {
    const k = e.key;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const handled = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Enter', '[', ']', 'Escape', 'm', 'M',
      'n', 'N', 'p', 'P'];
    if (!handled.includes(k)) return;
    e.preventDefault();
    this.wake(e);
    this.gesture();
    if (e.repeat && k !== 'ArrowLeft' && k !== 'ArrowRight') return;
    this.keys.add(k);
    if (k === 'ArrowUp') this.p.rows -= 1;
    else if (k === 'ArrowDown') this.p.rows += 1;
    else if (k === ' ' || k === 'Enter') this.p.select = true;
    else if (k === ']' || k === 'n' || k === 'N') this.p.skip = 1;
    else if (k === '[' || k === 'p' || k === 'P') this.p.skip = -1;
    else if (k === 'Escape' || k === 'm' || k === 'M') this.p.home = true;
  }

  // what has happened since the last call; arrows held move the paddle by ms
  take(ms) {
    if (this.keys.has('ArrowLeft')) this.p.dx -= (KEY_SPEED * ms) / 1000;
    if (this.keys.has('ArrowRight')) this.p.dx += (KEY_SPEED * ms) / 1000;
    const p = this.p;
    p.held = this.touch && !this.touch.held ? this.touch.zone : null;
    this.reset();
    return p;
  }
}
