// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// The machine next door: a drum, a bass and a few notes, three tunes. It plays when nothing else will come
// through the wall, and every rule of the game works the same with it.

export const MACHINE_NAMES = ['NEXT DOOR', 'UPSTAIRS', 'OVER THE ROAD'];

const LEN = [3000, 2640, 3600]; // a step, in 1/24000 s
const BASS = [[33, 33, 36, 31, 33, 33, 38, 36], [28, 28, 28, 35, 31, 31, 33, 26], [36, 31, 33, 29, 36, 31, 34, 38]];
const TUNE = [[69, 72, 76, 81, 79, 76, 72, 74], [76, 0, 79, 83, 0, 88, 86, 0], [60, 64, 67, 0, 72, 0, 67, 64]];

const hz = (note) => 440 * Math.pow(2, (note - 69) / 12);

export class Machine {
  constructor(sampleRate, which = 0) {
    this.sr = sampleRate;
    this.r = 24000 / sampleRate; // 24 kHz steps a sample
    const per = (shift) => Math.pow(1 - Math.pow(2, -shift), this.r);
    this.kDec = per(11); this.hDec = per(8); this.sDec = per(10); this.bDec = per(13); this.lDec = per(11);
    this.kGlide = per(9);
    this.noise = 0x1234567;
    this.lastNoise = 0;
    this.select(which);
  }

  select(which) {
    this.v = ((which % 3) + 3) % 3;
    this.len = Math.round((LEN[this.v] * this.sr) / 24000);
    this.t = 0;
    this.kickPh = 0; this.kickF = 0; this.kickAmp = 0;
    this.hatAmp = 0; this.snareAmp = 0;
    this.bassPh = 0; this.bassF = 0; this.bassAmp = 0;
    this.leadPh = 0; this.leadF = 0; this.leadAmp = 0;
  }

  // fill out (Float32Array or Float64Array) with samples from -1 to 1
  render(out, len = out.length) {
    const v = this.v;
    for (let i = 0; i < len; i++, this.t++) {
      if (this.t % this.len === 0) {
        const step = Math.floor(this.t / this.len) & 15, bar = Math.floor(this.t / this.len / 16) & 7;
        if ((step & 3) === 0 || (v === 1 && step === 10)) { this.kickAmp = 15000; this.kickF = 218; this.kickPh = 0; }
        if (step & 1) this.hatAmp = step === 15 ? 6500 : 3600;
        if (v !== 2 && (step & 7) === 4) this.snareAmp = 9000;
        if ((step & 1) === 0) { this.bassF = hz(BASS[v][bar]); this.bassAmp = 5200; }
        const note = TUNE[v][((step >> 1) + bar) & 7];
        if (note && ((step & 1) === 0 || v === 0)) { this.leadF = hz(note); this.leadAmp = 3000; }
      }
      this.kickPh += this.kickF / this.sr;
      this.kickF = 48 + (this.kickF - 48) * this.kGlide;
      this.bassPh += this.bassF / this.sr;
      this.leadPh += this.leadF / this.sr;
      this.kickPh -= Math.floor(this.kickPh);
      this.bassPh -= Math.floor(this.bassPh);
      this.leadPh -= Math.floor(this.leadPh);
      this.noise = (Math.imul(this.noise, 1664525) + 1013904223) >>> 0;
      const n = (this.noise >>> 17) - 16384;
      const sum =
        Math.sin(2 * Math.PI * this.kickPh) * this.kickAmp +
        ((this.bassPh * 32768 - 16384) * this.bassAmp) / 32768 +
        (this.leadPh >= 0.5 ? this.leadAmp : -this.leadAmp) / 2 +
        (Math.sin(2 * Math.PI * this.leadPh) * this.leadAmp) / 2 +
        ((n - this.lastNoise) * this.hatAmp) / 32768 +
        (n * this.snareAmp) / 32768;
      this.lastNoise = n;
      this.kickAmp *= this.kDec; this.hatAmp *= this.hDec; this.snareAmp *= this.sDec;
      this.bassAmp *= this.bDec; this.leadAmp *= this.lDec;
      const s = sum / 32768;
      out[i] = s > 1 ? 1 : s < -1 ? -1 : s;
    }
  }
}
