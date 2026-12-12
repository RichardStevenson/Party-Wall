// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Following how late the sound is heard. The browser's figure jitters by a few milliseconds from moment to moment,
// drifts as a Bluetooth link settles, and jumps when the sound moves to another speaker. The game should follow the
// drift and the jumps but never lurch: a sudden change would freeze what the music does to the wall for a moment,
// or let a backlog of it through at once. So the figure is smoothed over a third of a second, small changes are let be,
// and the lag in use glides towards it at no more than SLEW ms a second.

export const SLEW = 150; // ms of lag per second: a move to Bluetooth (200 ms or so) is followed in under two seconds
export const SMOOTH_S = 0.3; // seconds over which the browser's figure is averaged: long enough to calm jitter
export const DEADBAND = 12; // ms: closer than this, the lag in use is left where it is

export class LagFollower {
  constructor(start = 0) {
    this.target = start; // the browser's figure, smoothed
    this.now = start; // the lag in use
    this.fixed = null; // set from the menu: used at once
  }

  // the first figure, before anything is in play: taken as it is
  begin(seen) {
    this.target = this.now = seen;
    this.started = true;
  }

  // `seen`: the browser's figure (ms), or a number from the menu (`chosen`); `dt`: seconds since the last call
  step(seen, dt, chosen = null) {
    if (chosen !== null) {
      this.fixed = chosen;
      this.target = this.now = chosen;
      return this.now;
    }
    if (this.fixed !== null) { this.fixed = null; this.target = seen; } // back to AUTO: start from what is seen
    dt = Math.max(0, Math.min(0.25, dt));
    const k = 1 - Math.exp(-dt / SMOOTH_S);
    this.target += (seen - this.target) * k;
    const gap = this.target - this.now;
    if (Math.abs(gap) > DEADBAND || this.moving) {
      this.moving = Math.abs(gap) > 1; // once moving, settle all the way
      const most = SLEW * dt;
      this.now += Math.max(-most, Math.min(most, gap));
    }
    return this.now;
  }
}
