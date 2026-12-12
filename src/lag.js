// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Following how late the sound is heard. The browser's figure jitters by a few milliseconds from moment to moment,
// drifts as a Bluetooth link settles, and jumps when the sound moves to another speaker. The game should follow the
// drift and the jumps but never lurch: a sudden change would freeze what the music does to the wall for a moment,
// or let a backlog of it through at once. So the figure is smoothed over a third of a second, small changes are let be,
// and the lag in use glides towards it at no more than SLEW ms a second.

export const SLEW = 150; // ms of lag per second: a move to Bluetooth (200 ms or so) is followed in under two seconds
export const SMOOTH_S = 0.3; // seconds over which the browser's figure is averaged: long enough to calm jitter
export const DEADBAND = 4; // ms: closer than this, the lag in use is left where it is (the figure is calm by now)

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

// Where the sound is, against the page's clock. The browser says, with AudioContext.getOutputTimestamp(), at what
// moment (performance time) a given sample (context time) comes out of the speaker; from that, the moment any
// sample will be heard follows, and a knock can be put on the very sample that is heard as the ball lands, rather
// than whenever the next frame happens to be drawn. Where the browser gives no such word (or a figure that cannot be
// right: one phone's has been out by ten thousand times), it is worked out from currentTime, which moves in whole
// buffers at a time, and the latency figure. Either way the answer is kept as one number, `off`: the performance
// time at which context time 0 is heard, so that a sample at context time T is heard at T * 1000 + off (ms).
export const KEEP = 15; // frames of figures kept; the middle one is used, so a stray figure is never followed
export class AudioClock {
  constructor() {
    this.stamps = []; // the browser's word, frame by frame: the performance time at which context time 0 is heard
    this.worked = []; // the same, worked out from currentTime and the latency figure
    this.off = null; // ms: as above
    this.drift = null; // ms: currentTime * 1000 - performance.now(), smoothed (where the audio is being made)
    this.measured = false; // whether `off` came from the browser's timestamps
    this.lastCtx = null;
    this.movedAt = 0;
    this.stalled = false;
    this.latency = 0;
  }

  // once a frame, with the context running: `ctxS` its currentTime, `nowMs` performance.now(), `ts` its
  // getOutputTimestamp() (or null), `latencyMs` its outputLatency + baseLatency
  see(ctxS, nowMs, ts, latencyMs) {
    // a context said to be running whose time stands still (a sound not yet really begun) says nothing
    if (ctxS !== this.lastCtx) { this.lastCtx = ctxS; this.movedAt = nowMs; }
    this.stalled = nowMs - this.movedAt > 100;
    this.latency = latencyMs;
    if (this.stalled) { this.drift = null; return this.off; }
    const d = ctxS * 1000 - nowMs;
    if (this.drift === null || Math.abs(d - this.drift) > 80) this.drift = d;
    else this.drift += (d - this.drift) * 0.1;
    const keep = (list, v) => { list.push(v); if (list.length > KEEP) list.shift(); };
    const last = this.stamps[this.stamps.length - 1];
    if (ts && ts.performanceTime > 0 && ts.contextTime > 0 && ts.contextTime <= ctxS + 0.1 &&
        !(last && ts.contextTime <= last.ctx)) { // a new figure: a clock standing still says nothing
      const raw = ts.performanceTime - ts.contextTime * 1000;
      // how late what is made now is heard: within reason
      if (raw + d > -5 && raw + d < 1500) keep(this.stamps, { raw, ctx: ts.contextTime, perf: ts.performanceTime, at: nowMs });
    }
    while (this.stamps.length && nowMs - this.stamps[0].at > 600) this.stamps.shift(); // only the last moments count
    keep(this.worked, latencyMs); // the latency figure, its middle taken against where the audio is made now
    // The browser's word is taken when it holds still and keeps time. A true clock's figure moves by a millisecond or
    // two over a quarter of a second (a stray frame aside), and its moments pass as fast as the samples; one browser's
    // runs at twice the speed of time, and some stand still before the sound has really begun.
    const mid = (list) => list.slice().sort((a, b) => a - b)[list.length >> 1];
    const s = this.stamps, m = s.length ? mid(s.map((x) => x.raw)) : 0;
    const agree = s.filter((x) => Math.abs(x.raw - m) < 10), first = agree[0], end = agree[agree.length - 1];
    const span = agree.length ? end.ctx - first.ctx : 0;
    this.measured = s.length >= 5 && agree.length >= (2 * s.length) / 3 &&
      span > 0.1 && Math.abs((end.perf - first.perf) / (span * 1000) - 1) < 0.05;
    this.off = this.measured ? m : mid(this.worked) - this.drift;
    return this.off;
  }

  get ready() {
    return this.off !== null && !this.stalled;
  }

  // how late what is made now is heard (ms)
  get lag() {
    return this.ready ? this.off + this.drift : this.latency || 0;
  }

  // the context time (s) at which to play a sound so it is heard at `heardMs` (performance time); `extraMs`: how
  // much later than the browser says it will really be heard (the menu's AUTO+30, or a speaker set by hand)
  playAt(heardMs, extraMs = 0) {
    return (heardMs - this.off - extraMs) / 1000;
  }

  // the performance time at which context time `ctxS` is heard
  heardAt(ctxS, extraMs = 0) {
    return ctxS * 1000 + this.off + extraMs;
  }
}

// How long after the frame is drawn it is seen: a frame, as near as the page can tell (a phone at 120 Hz: 8 ms).
export class FrameTime {
  constructor() { this.ms = 16.7; }
  see(dt) {
    if (dt > 2 && dt < 100) this.ms += (dt - this.ms) * 0.05;
    return this.ms;
  }
  get shown() { return Math.max(6, Math.min(34, this.ms)); }
}
