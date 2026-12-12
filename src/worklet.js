// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// The wall, running in the audio thread. Input: the station next door (or nothing, when the machine plays).
// Between stations, the tuner's static goes in first. Output: what comes through. Reports go back about 50 times a second.
import { WallFilter, COLS } from './dsp.js';
import { Machine } from './machine.js';
import { Tuner } from './tuner.js';

class WallProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.hot = 0;
    this.loud = 0;
    this.pairs = 0;
    this.heardSum = 0;
    this.filter = new WallFilter(sampleRate, {
      onPair: (f) => {
        this.hot |= f.hot;
        this.loud |= f.loud;
        this.pairs++;
        this.heardSum += f.heardAt(); // when what it heard comes out, by the sample clock
      },
    });
    this.machine = null;
    this.tuner = new Tuner(sampleRate);
    this.scratch = new Float32Array(128);
    this.mixL = new Float32Array(128);
    this.mixR = new Float32Array(128);
    this.sinceReport = 0;
    this.port.onmessage = (e) => this.message(e.data);
  }

  message(m) {
    const f = this.filter;
    if (m.type === 'wall') f.setWall(m.counts, m.through);
    else if (m.type === 'burst') for (const c of m.cols) f.burst(c, m.amount, this.sample(m.at));
    else if (m.type === 'strike') f.strike(m.hz, m.amp, m.fall, this.sample(m.at));
    else if (m.type === 'dial') this.tuner.set(m.hiss, m.whistle);
    else if (m.type === 'machine') {
      if (m.which === null) this.machine = null;
      else if (this.machine) this.machine.select(m.which);
      else this.machine = new Machine(sampleRate, m.which);
    }
  }

  // a moment in context time (s) as a sample number; none: now
  sample(at) {
    return typeof at === 'number' && Number.isFinite(at) ? Math.round(at * sampleRate) : null;
  }

  process(inputs, outputs) {
    if (typeof currentFrame === 'number') this.filter.t = currentFrame; // the context's own sample count
    const out = outputs[0];
    const outL = out[0], outR = out[1] || null;
    const len = outL.length;
    let inL, inR = null;
    if (this.machine) {
      if (this.scratch.length < len) this.scratch = new Float32Array(len);
      this.machine.render(this.scratch, len);
      inL = this.scratch;
    } else {
      const input = inputs[0];
      if (input && input.length) {
        inL = input[0];
        inR = input[1] || null;
      } else {
        if (this.scratch.length < len) this.scratch = new Float32Array(len);
        this.scratch.fill(0);
        inL = this.scratch;
      }
    }
    if (!this.tuner.quiet) { // between stations: static and a whistle, before the wall
      if (this.mixL.length < len) { this.mixL = new Float32Array(len); this.mixR = new Float32Array(len); }
      this.mixL.set(inL.subarray(0, len));
      if (inR) this.mixR.set(inR.subarray(0, len));
      this.tuner.process(this.mixL, inR ? this.mixR : null, len);
      inL = this.mixL;
      if (inR) inR = this.mixR;
    }
    this.filter.process(inL, inR, outL, outR, len);
    this.sinceReport += len;
    if (this.sinceReport >= sampleRate / 50 && this.pairs) {
      const f = this.filter;
      this.port.postMessage({
        type: 'hear',
        pairs: this.pairs,
        dt: this.pairs * f.dt,
        heard: this.heardSum / this.pairs / sampleRate, // context time at which what it heard comes out
        hot: this.hot,
        loud: this.loud,
        show: Array.from(f.show),
        level: Array.from(f.level),
        points: Array.from(f.points),
        lock: f.lock,
        peak: f.inPeak,
      });
      f.inPeak = 0;
      this.hot = 0;
      this.loud = 0;
      this.pairs = 0;
      this.heardSum = 0;
      this.sinceReport = 0;
    }
    return true;
  }
}

registerProcessor('party-wall', WallProcessor);
export { COLS };
