// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Between stations. The programme fades as the needle leaves a station, and in its place comes static whose tone
// drifts, and a whistle that falls in pitch as the needle comes onto the next. All of it goes in before the wall,
// so the bricks muffle the static as they muffle everything else. On a station (hiss 0, no whistle) nothing is
// touched at all.

export const WHISTLE_AMP = 0.05;
export const STATIC_AMP = 0.32;

export class Tuner {
  constructor(sampleRate, seed = 0x2545f491) {
    this.sr = sampleRate;
    this.hiss = 0; this.whistle = 0; // what was asked for
    this.h = 0; this.f = 0; // what is sounding, eased towards it
    this.ph = 0;
    this.seed = seed >>> 0 || 1;
    this.lp = 0; this.lp2 = 0;
    this.drift = 0.5; this.driftTo = 0.5; this.driftLeft = 0;
    this.ease = 1 - Math.exp(-1 / (0.03 * sampleRate)); // about 30 ms
  }

  set(hiss, whistle) {
    this.hiss = Math.max(0, Math.min(1, hiss || 0));
    this.whistle = Math.max(0, whistle || 0);
  }

  get quiet() {
    return this.hiss === 0 && this.h < 1e-4 && this.whistle === 0 && this.f < 1;
  }

  rand() {
    let s = this.seed;
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    this.seed = s;
    return s / 4294967296;
  }

  // mixes into l and r (r may be l itself, or null), in place
  process(l, r, len) {
    if (this.quiet) { this.h = 0; this.f = 0; return; }
    const sr = this.sr, k = this.ease;
    for (let i = 0; i < len; i++) {
      this.h += (this.hiss - this.h) * k;
      this.f += (this.whistle - this.f) * k;
      if (--this.driftLeft <= 0) { // the static's tone wanders: a new place every 0.3 to 1 s
        this.driftTo = 0.15 + 0.8 * this.rand();
        this.driftLeft = Math.floor(sr * (0.3 + 0.7 * this.rand()));
      }
      this.drift += (this.driftTo - this.drift) * (2 / sr);
      const n = this.rand() * 2 - 1;
      this.lp += (n - this.lp) * this.drift; // brighter or duller
      this.lp2 += (this.lp - this.lp2) * 0.5;
      const keep = 1 - this.h;
      let w = 0;
      if (this.f >= 1) {
        this.ph += this.f / sr;
        if (this.ph >= 1) this.ph -= 1;
        w = Math.sin(2 * Math.PI * this.ph) * WHISTLE_AMP * Math.min(1, this.f / 60);
      }
      const add = this.lp2 * STATIC_AMP * this.h + w;
      l[i] = l[i] * keep + add;
      if (r && r !== l) r[i] = r[i] * keep + add;
    }
  }
}
