// Fingers, mouse and keys, turned into what the game understands.
//
// Drag anywhere: the paddle follows the drag, not the finger (a spinner, as a wheel would be). Tap: serve, or put
// the wall back, or a menu row. Flick up or down, or tap the air above the wall: next door retunes. Hold still:
// the menu. Keys: arrows, space or enter, [ and ], escape.

export const HOLD_MS = 550;
const SLOP = 9; // css pixels a touch may wander and still be a tap
const TAP_MS = 320;
const FLICK_PX = 46, FLICK_MS = 360;
const KEY_SPEED = 260; // logical pixels a second with an arrow held

export class Input {
  // toGame(clientX, clientY) -> { x, y } in the game's own pixels; scale() -> css pixels per game pixel;
  // skyBottom() -> the game y where the wall starts
  constructor(target, { toGame, scale, skyBottom, onFirst }) {
    Object.assign(this, { target, toGame, scale, skyBottom, onFirst });
    this.reset();
    this.touch = null;
    this.keys = new Set();
    this.first = true;
    target.addEventListener('pointerdown', (e) => this.down(e));
    target.addEventListener('pointermove', (e) => this.move(e));
    target.addEventListener('pointerup', (e) => this.up(e));
    target.addEventListener('pointercancel', () => this.cancel());
    target.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key));
    window.addEventListener('blur', () => { this.keys.clear(); this.cancel(); });
  }

  reset() {
    this.p = { dx: 0, rows: 0, select: false, skip: 0, home: false, tap: null };
  }

  wake(e) {
    if (this.first) {
      this.first = false;
      if (this.onFirst) this.onFirst(e);
    }
  }

  down(e) {
    if (this.touch && this.touch.id !== e.pointerId) return; // one finger steers; a second is ignored
    e.preventDefault();
    try { this.target.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    this.wake(e);
    const t = (this.touch = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, t0: performance.now(),
      far: 0, held: false, timer: 0 });
    t.timer = setTimeout(() => {
      if (this.touch === t && t.far <= SLOP) { t.held = true; this.p.home = true; }
    }, HOLD_MS);
  }

  move(e) {
    const t = this.touch;
    if (!t || t.id !== e.pointerId) return;
    e.preventDefault();
    const s = this.scale();
    this.p.dx += (e.clientX - t.x) / s;
    t.x = e.clientX;
    t.far = Math.max(t.far, Math.hypot(e.clientX - t.x0, e.clientY - t.y0));
  }

  up(e) {
    const t = this.touch;
    if (!t || t.id !== e.pointerId) return;
    e.preventDefault();
    this.move(e);
    clearTimeout(t.timer);
    this.touch = null;
    if (t.held) return;
    const ms = performance.now() - t.t0, dx = e.clientX - t.x0, dy = e.clientY - t.y0;
    if (ms < FLICK_MS && Math.abs(dy) > FLICK_PX && Math.abs(dy) > 2 * Math.abs(dx)) {
      this.p.skip = dy < 0 ? 1 : -1; // up: on; down: back
      return;
    }
    if (t.far <= SLOP && ms < TAP_MS + HOLD_MS) {
      const at = this.toGame(e.clientX, e.clientY);
      if (at.y < this.skyBottom() && at.y >= 0) this.p.skip = at.x < 120 ? -1 : 1; // the air: change station
      else this.p.tap = at;
    }
  }

  cancel() {
    if (this.touch) clearTimeout(this.touch.timer);
    this.touch = null;
  }

  keyDown(e) {
    const k = e.key;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const handled = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Enter', '[', ']', 'Escape', 'm', 'M',
      'n', 'N', 'p', 'P'];
    if (!handled.includes(k)) return;
    e.preventDefault();
    this.wake(e);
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
    this.reset();
    return p;
  }
}
