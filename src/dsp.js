// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// The wall as a filter.
//
// Sixteen bands, bass on the left to the top on the right. Every brick left in a column takes its band down by
// 3.5 dB (bass) to 7 dB (top), 40 dB at most. A short-time Fourier transform with a sine window, half overlapped:
// the left channel rides as the real part and the right as the imaginary part of one transform. The gains are real
// and the same at +f and -f, so the two channels come back out of the inverse still apart.
//
// The same transform watches each band for onsets: a band rising 8 dB over its last 90 ms, and within 26 dB of the
// most it has lately been, is "hot" for 96 ms.

export const COLS = 16;
export const ROWS = 7;
export const FLOOR = 30; // a band level under this is silence (about -50 dB of full scale)
export const RISE = 8; // dB over the recent average that makes an onset
export const PAIR_S = 256 / 24000; // one analysis step at 24 kHz: 10.67 ms
const HOT_S = 9 * PAIR_S; // 96 ms
const PEAK_DECAY_S = 32 * PAIR_S;
const OUT_GAIN = 7 / 8; // headroom for the knocks

// band edges in Hz (multiples of 93.75 Hz); the top band runs on to Nyquist
export const EDGE_HZ = [0, 2, 3, 4, 5, 7, 9, 12, 16, 21, 27, 35, 46, 60, 78, 100, 129].map((b) => b * 93.75);

// a brick's cost in half decibels, and the gain a column of `count` bricks leaves
export function lossHalfDb(count, c) {
  return Math.min(count * (7 + (c >> 1)), 80);
}
export function wallGain(count, c) {
  return Math.pow(10, -lossHalfDb(count, c) / 40);
}

export class FFT {
  constructor(n) {
    if (n & (n - 1)) throw new Error('FFT size must be a power of two');
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      this.cos[k] = Math.cos((2 * Math.PI * k) / n);
      this.sin[k] = Math.sin((2 * Math.PI * k) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  // in place; the inverse is not scaled
  transform(re, im, inverse = false) {
    const n = this.n, rev = this.rev, cs = this.cos, sn = this.sin, sgn = inverse ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const r = rev[i];
      if (r > i) {
        let t = re[i]; re[i] = re[r]; re[r] = t;
        t = im[i]; im[i] = im[r]; im[r] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let g = 0; g < n; g += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const wr = cs[k], wi = sgn * sn[k], a = g + j, b = a + half;
          const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }
}

// Level of a band sum in "decibels" of about 6 a doubling, as whole numbers (0 for silence)
function decibels(v) {
  return v >= 1 ? Math.floor(6 * Math.log2(v)) : 0;
}

export class WallFilter {
  constructor(sampleRate, { onPair = null } = {}) {
    this.sr = sampleRate;
    const n = (this.n = sampleRate <= 32000 ? 256 : 512);
    const hop = (this.hop = n / 2);
    this.onPair = onPair;
    this.fft = new FFT(n);
    this.win = new Float64Array(n);
    for (let i = 0; i < n; i++) this.win[i] = Math.sin((Math.PI * (i + 0.5)) / n);
    // which band each bin from 0 to n/2 belongs to
    this.lo = new Int32Array(COLS);
    this.hi = new Int32Array(COLS);
    const binHz = sampleRate / n;
    for (let c = 0; c < COLS; c++) {
      this.lo[c] = Math.round(EDGE_HZ[c] / binHz);
      this.hi[c] = c === COLS - 1 ? n / 2 + 1 : Math.round(EDGE_HZ[c + 1] / binHz);
    }
    // a sum of magnitudes on one fixed scale: the same tone reads the same at any sample rate
    this.cal = (32768 / 1024) * (256 / n);
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.prevL = new Float64Array(hop);
    this.prevR = new Float64Array(hop);
    this.inL = new Float64Array(hop);
    this.inR = new Float64Array(hop);
    this.olaL = new Float64Array(hop);
    this.olaR = new Float64Array(hop);
    this.readyL = new Float64Array(hop);
    this.readyR = new Float64Array(hop);
    this.fill = 0;
    this.frames = 0;
    this.acc = new Float64Array(COLS);
    this.dt = (2 * hop) / sampleRate; // one analysis step: two frames
    this.steps = this.dt / PAIR_S; // that step in 24 kHz analysis steps (1 at 24 or 48 kHz)

    // per band state
    this.count = new Uint8Array(COLS);
    this.through = false;
    this.gain = new Float64Array(COLS);
    this.burstAmt = new Float64Array(COLS);
    this.level = new Int32Array(COLS);
    this.peak = new Float64Array(COLS).fill(40);
    this.avg16 = new Float64Array(COLS);
    this.show4 = new Float64Array(COLS);
    this.hotLeft = new Float64Array(COLS);
    this.show = new Uint8Array(COLS);
    this.peakClock = 0;
    this.hot = 0;
    this.loud = 0;
    // the constellation: for each bin up to 9.4 kHz, how its phase turned this frame against how it turned the
    // last. Steady sound turns the same way every frame (two lines); noise, a break or silence does not (a cloud).
    this.nPts = Math.min(n / 2 - 1, Math.round(9375 / (sampleRate / n)));
    this.points = new Float32Array(this.nPts);
    this.lastPh = new Float64Array(n / 2);
    this.lastTurn = new Float64Array(n / 2);
    this.lock = 0; // the share of the strong bins that held their turn, 0 to 1
    this.inPeak = 0; // the largest input sample since it was last read

    this.tones = [];
    for (let i = 0; i < 6; i++) this.tones.push({ ph: 0, f: 0, amp: 0, dec: 0, at: 0 });
    this.toneNext = 0;
    this.step = (24000 / sampleRate) / 32768; // a knock's fall, beyond its decay, per sample
    this.waiting = []; // bursts held until their moment: { c, amount, at }
    // the sample clock: the number of the next sample out (the worklet sets it from the context's own count).
    // Sounds can be asked for at a sample: a knock starts on it exactly, a burst within half a frame of it.
    this.t = 0;
    // what the analysis hears is heard in the room this many samples after it is analysed (see heardAt)
    this.delay = hop / 2;
    this.lastPairAt = 0;
  }

  setWall(counts, through) {
    for (let c = 0; c < COLS; c++) this.count[c] = counts[c];
    this.through = !!through;
  }

  // a band let through whole for a moment (1 = whole); it falls away over about 0.4 s
  burst(c, amount = 1, at = null) {
    if (!(c >= 0 && c < COLS)) return;
    if (at !== null && at > this.t + this.hop / 2) { this.waiting.push({ c, amount, at }); return; }
    this.burstAmt[c] = Math.max(this.burstAmt[c], amount);
  }

  // A knock: a sine at hz, amplitude amp (of 32768), dying away. `fall` is a shift: the amplitude
  // loses 1/2^fall of itself every 1/24000 s.
  // `at`: the sample to start on (by the sample clock); none, or one gone by: the next sample out.
  strike(hz, amp, fall, at = null) {
    const t = this.tones[this.toneNext++ % 6];
    t.at = at === null ? 0 : at;
    t.ph = 0;
    t.f = hz / this.sr;
    t.amp = amp / 32768;
    t.dec = Math.pow(1 - Math.pow(2, -fall), 24000 / this.sr);
  }

  // inL, inR: input (inR may be null for mono); outL, outR: output. Any length.
  process(inL, inR, outL, outR, len = inL.length) {
    const hop = this.hop;
    let peak = this.inPeak;
    for (let i = 0; i < len; i++) {
      const l = inL[i], r = inR ? inR[i] : l;
      const a = l < 0 ? -l : l;
      if (a > peak) peak = a;
      this.inL[this.fill] = l;
      this.inR[this.fill] = r;
      let oL = this.readyL[this.fill], oR = this.readyR[this.fill];
      for (const t of this.tones) { // the knocks, added on the way out, each from its own sample
        if (t.amp < 8 / 32768 || t.at > this.t) continue;
        t.ph += t.f;
        if (t.ph >= 1) t.ph -= 1;
        const v = Math.sin(2 * Math.PI * t.ph) * t.amp;
        oL += v; oR += v;
        t.amp = t.amp * t.dec - this.step;
      }
      outL[i] = oL > 1 ? 1 : oL < -1 ? -1 : oL;
      if (outR) outR[i] = oR > 1 ? 1 : oR < -1 ? -1 : oR;
      this.t++;
      if (++this.fill === hop) {
        this.fill = 0;
        this.frame();
      }
    }
    this.inPeak = peak;
  }

  // the sample at which what the last analysis heard comes out: the middle of its two frames, through the filter
  heardAt() {
    return this.lastPairAt + this.delay;
  }

  frame() {
    const { n, hop, re, im, win, lo, hi } = this;
    for (let i = 0; i < hop; i++) {
      re[i] = this.prevL[i] * win[i];
      im[i] = this.prevR[i] * win[i];
      re[hop + i] = this.inL[i] * win[hop + i];
      im[hop + i] = this.inR[i] * win[hop + i];
    }
    this.prevL.set(this.inL);
    this.prevR.set(this.inR);
    this.fft.transform(re, im, false);
    this.constellation();
    for (let c = 0; c < COLS; c++) {
      let s = 0;
      for (let k = lo[c]; k < hi[c]; k++) {
        s += Math.abs(re[k]) + Math.abs(im[k]);
        if (k > 0 && k < n / 2) s += Math.abs(re[n - k]) + Math.abs(im[n - k]);
      }
      this.acc[c] += s;
    }
    if (++this.frames === 2) {
      this.frames = 0;
      this.lastPairAt = this.t;
      this.analyse();
    }
    if (this.waiting.length) { // bursts whose moment falls in the frame about to go out
      const by = this.t + this.hop / 2;
      this.waiting = this.waiting.filter((w) => {
        if (w.at > by) return true;
        this.burstAmt[w.c] = Math.max(this.burstAmt[w.c], w.amount);
        return false;
      });
    }
    for (let c = 0; c < COLS; c++) {
      const g = this.gain[c] > this.burstAmt[c] ? this.gain[c] : this.burstAmt[c];
      for (let k = lo[c]; k < hi[c]; k++) {
        re[k] *= g; im[k] *= g;
        if (k > 0 && k < n / 2) { re[n - k] *= g; im[n - k] *= g; }
      }
    }
    this.fft.transform(re, im, true);
    const scale = OUT_GAIN / n;
    for (let i = 0; i < hop; i++) {
      this.readyL[i] = (this.olaL[i] + re[i] * win[i]) * scale;
      this.readyR[i] = (this.olaR[i] + im[i] * win[i]) * scale;
      this.olaL[i] = re[hop + i] * win[hop + i];
      this.olaR[i] = im[hop + i] * win[hop + i];
    }
    for (let i = 0; i < hop; i++) {
      const l = this.readyL[i], r = this.readyR[i];
      this.readyL[i] = l > 1 ? 1 : l < -1 ? -1 : l;
      this.readyR[i] = r > 1 ? 1 : r < -1 ? -1 : r;
    }
  }

  constellation() {
    const { re, im, points, lastPh, lastTurn } = this;
    let top = 0;
    for (let k = 1; k <= this.nPts; k++) top = Math.max(top, re[k] * re[k] + im[k] * im[k]);
    let strong = 0, held = 0;
    for (let k = 1; k <= this.nPts; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const ph = Math.atan2(im[k], re[k]);
      const turn = ph - lastPh[k];
      let accel = turn - lastTurn[k];
      accel -= 2 * Math.PI * Math.round(accel / (2 * Math.PI));
      lastPh[k] = ph;
      lastTurn[k] = turn;
      if (p < top * 1e-3 || p < 1e-9) { points[k - 1] = NaN; continue; } // too faint to have a phase worth showing
      strong++;
      if (Math.abs(accel) < 0.35) held++;
      // a QPSK-like reading: a held turn sits at +-45 degrees, so its imaginary part draws two lines
      points[k - 1] = Math.sin(accel + Math.PI / 4) * (k & 1 ? 1 : -1);
    }
    this.lock = strong ? held / strong : 0;
    this.strong = strong;
  }

  analyse() {
    const steps = this.steps;
    const keep = Math.pow(7 / 8, steps);
    const toward = 1 - Math.pow(0.5, steps);
    const fade = Math.pow(31 / 32, steps);
    let hot = 0, loud = 0;
    this.peakClock += this.dt;
    const decay = this.peakClock >= PEAK_DECAY_S;
    if (decay) this.peakClock -= PEAK_DECAY_S;
    for (let c = 0; c < COLS; c++) {
      const lev = decibels(this.acc[c] * this.cal);
      this.acc[c] = 0;
      this.level[c] = lev;
      if (lev > this.peak[c]) this.peak[c] = lev;
      else if (decay && this.peak[c] > 40) this.peak[c]--;
      if (lev * 4 > this.show4[c]) this.show4[c] = lev * 4;
      else if (this.show4[c] > 1) this.show4[c] -= 2 * steps;
      if (lev >= FLOOR && lev >= this.peak[c] - 26 && lev * 16 > this.avg16[c] + RISE * 16) this.hotLeft[c] = HOT_S;
      this.avg16[c] = lev * 16 + (this.avg16[c] - lev * 16) * keep;
      if (this.hotLeft[c] > 1e-9) {
        hot |= 1 << c;
        this.hotLeft[c] -= this.dt;
      }
      if (lev >= FLOOR) loud |= 1 << c;
      const s = Math.trunc(((Math.trunc(this.show4[c] / 4) - (this.peak[c] - 40)) * 31) / 40);
      this.show[c] = s < 0 ? 0 : s > 31 ? 31 : s;
      const want = this.through ? 1 : wallGain(this.count[c], c);
      this.gain[c] += (want - this.gain[c]) * toward;
      if (Math.abs(want - this.gain[c]) < 1 / 4096) this.gain[c] = want;
      this.burstAmt[c] = this.burstAmt[c] * fade - (1 / 4096) * steps;
      if (this.burstAmt[c] < 0) this.burstAmt[c] = 0;
    }
    this.hot = hot;
    this.loud = loud;
    if (this.onPair) this.onPair(this);
  }
}
