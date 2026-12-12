// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Next door: the audio graph. A stream (one <audio> element, reused so a phone lets it play again without a
// touch) or the machine, into the wall's worklet, into the speaker.
//
// Streams drop: a phone changes networks, a server hangs up, a lift goes out of signal, another app takes the
// sound for a moment. A station that has played is never given up for that: it is asked for again, sooner and then
// later, for as long as it is the one tuned, with static over the gap. Only a station that never plays at all is
// called dead.

const PLAY_WAIT_MS = 12000; // a station that has not started by now is dead
const STUCK_MS = 3000; // a station that has played and then gone quiet this long is asked for again
const SILENT_MS = 5000; // playing, but sending nothing at all
const BACKOFF = [0, 1000, 2000, 4000, 8000, 15000]; // between tries to get a dropped station back

export class NextDoor {
  constructor({ workletUrl, onHear, onTuned, onGap, onFail, onDry }) {
    Object.assign(this, { workletUrl, onHear, onTuned, onGap, onFail, onDry });
    this.ctx = null;
    this.node = null;
    this.el = null;
    this.index = -1;
    this.station = null;
    this.pending = false; // a stream asked for and not yet playing
    this.playing = false;
    this.silentMs = 0;
    this.askedAt = 0;
    this.dry = false;
    this.unlocking = null;
    this.queue = [];
    this.heard = false; // this station has played since it was tuned
    this.tries = 0; // reconnections since it last played
    this.downSince = 0; // when it stopped playing
    this.retryAt = 0;
    this.want = false; // we mean the stream to be playing (so a pause we did not make is undone)
    this.blocked = false; // the browser refused to play it: a tap is needed
    this.reconnects = 0; // how many times, all told (for tests)
  }

  get ready() {
    return !!this.node;
  }

  // must run inside a touch or key press the first time
  unlock() {
    if (this.unlocking) {
      if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
      return this.unlocking;
    }
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback'; // play with the phone's ringer off
    } catch (e) { /* not offered */ }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.el = new Audio();
    this.el.crossOrigin = 'anonymous';
    this.el.preload = 'none';
    this.el.setAttribute('playsinline', '');
    // made now, inside the gesture, and left unconnected: nothing is heard but through the wall
    this.source = this.ctx.createMediaElementSource(this.el);
    // Listen to the stream from the start: on a first visit the worklet is still downloading when the first
    // station is asked for, and a station that starts before it arrives must not be missed (and called dead).
    const el = this.el;
    el.addEventListener('playing', () => {
      this.playing = true;
      this.blocked = false;
      this.silentMs = 0;
      this.tries = 0;
      this.downSince = 0;
      if (this.pending) {
        this.pending = false;
        if (!this.heard) this.onTuned(this.index); // back after a drop: no need to announce it again
        this.heard = true;
      }
    });
    const down = () => {
      if (!this.isStream() || this.asleep) return;
      if (this.playing && !this.pending) this.onGap();
      this.playing = false;
      if (!this.downSince) this.downSince = performance.now();
    };
    el.addEventListener('waiting', down);
    el.addEventListener('stalled', down);
    // the server hung up, or the connection broke: get it back (or, if it never played, it is no station)
    el.addEventListener('ended', () => { if (this.isStream() && !this.asleep) this.drop(); });
    el.addEventListener('error', () => { if (this.isStream() && !this.asleep && el.getAttribute('src')) this.drop(); });
    // a pause we did not ask for (another app took the sound for a moment): play on
    el.addEventListener('pause', () => {
      if (!this.isStream() || this.asleep || !this.want || el.ended) return;
      el.play().catch(() => { this.blocked = true; });
    });

    this.ctx.resume().catch(() => {});
    if (!this.ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      // an old browser with no worklets: next door plays as it is, with no wall to hear it through
      this.bare = true;
      this.source.connect(this.ctx.destination);
      this.unlocking = Promise.resolve();
      return this.unlocking;
    }
    // the wall's worklet: on a first visit it is downloaded now, and a patchy connection may need a second go
    const load = (tries) => this.ctx.audioWorklet.addModule(this.workletUrl).catch((e) => {
      if (tries >= 4) throw e;
      return new Promise((r) => setTimeout(r, 800 * (tries + 1))).then(() => load(tries + 1));
    });
    this.unlocking = load(0).then(() => {
      this.node = new AudioWorkletNode(this.ctx, 'party-wall', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      });
      this.node.port.onmessage = (e) => this.message(e.data);
      for (const m of this.queue) this.node.port.postMessage(m);
      this.queue = [];
      this.source.connect(this.node);
      this.node.connect(this.ctx.destination);
    });
    this.unlocking.catch(() => {});
    return this.unlocking;
  }

  // A browser lets a page make sound only in answer to a finger lifting, a click or a key, and the first touch
  // going down is none of those. So every such moment tries again: the sound comes on, and a stream that was
  // refused starts, until both are running.
  kick() {
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    const el = this.el;
    if (el && this.isStream() && el.getAttribute('src') && el.paused && this.want)
      el.play().then(() => { this.blocked = false; }).catch(() => {});
  }

  // the stream is meant to be playing and is not (starting, or dropped and coming back): heard as tuning static.
  // Some browsers say a cut stream is still playing and pass on silence; a second of nothing at all counts too.
  get tuning() {
    return this.isStream() && !this.asleep && (this.pending || (this.want && (!this.playing || this.silentMs > 1000)));
  }

  isStream() {
    return !!this.station && this.station.machine === undefined;
  }

  // ask the server for the stream again, from now
  connect() {
    const el = this.el;
    this.want = true;
    this.pending = true;
    this.playing = false;
    this.silentMs = 0;
    this.askedAt = performance.now();
    el.src = this.station.url;
    el.play().catch((e) => { if (e && e.name === 'NotAllowedError') this.blocked = true; });
  }

  // The stream has gone. If it never played, the station is no good; if it has, try again after a while.
  drop() {
    if (!this.heard) { this.fail(); return; }
    if (this.retryAt) return; // already waiting to try again
    if (this.playing && !this.pending) this.onGap();
    this.playing = false;
    this.pending = true; // static until it is back
    if (!this.downSince) this.downSince = performance.now();
    const wait = BACKOFF[Math.min(this.tries, BACKOFF.length - 1)];
    this.tries++;
    this.retryAt = performance.now() + wait;
    const index = this.index;
    setTimeout(() => {
      this.retryAt = 0;
      if (this.index !== index || this.asleep || !this.isStream()) return; // retuned meanwhile
      this.reconnects++;
      this.connect();
    }, wait);
  }

  // out of sight: the sound stops and the stream is let go, so nothing plays or downloads in a pocket
  sleep() {
    if (!this.ctx || this.asleep) return;
    this.asleep = true;
    this.ctx.suspend().catch(() => {});
    if (this.el && this.station && this.station.machine === undefined) {
      this.want = false;
      this.el.pause();
      this.el.removeAttribute('src');
      this.el.load();
      this.pending = false;
      this.playing = false;
    }
  }

  // back in sight: the sound returns, and a stream is tuned afresh (live, not where it was left)
  wakeUp() {
    if (!this.ctx) return;
    this.ctx.resume().catch(() => {});
    if (!this.asleep) return;
    this.asleep = false;
    if (this.isStream() && this.index >= 0) { this.heard = true; this.connect(); } // live again, quietly
  }

  get running() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  send(m) {
    if (this.node) this.node.port.postMessage(m);
    else if (m.type === 'wall') this.queue = this.queue.filter((q) => q.type !== 'wall').concat([m]);
    else this.queue.push(m);
  }

  tune(index, station) {
    this.index = index;
    this.station = station;
    this.silentMs = 0;
    this.askedAt = performance.now();
    this.heard = false;
    this.tries = 0;
    this.downSince = 0;
    this.retryAt = 0;
    const el = this.el;
    if (station.machine !== undefined) {
      this.pending = false;
      this.playing = true;
      this.want = false;
      if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
      this.send({ type: 'machine', which: station.machine });
      this.onTuned(index);
      return;
    }
    this.send({ type: 'machine', which: null });
    this.connect();
  }

  fail() {
    if (!this.station || this.station.machine !== undefined) return;
    const i = this.index;
    this.pending = false;
    this.playing = false;
    this.want = false;
    this.el.pause();
    this.el.removeAttribute('src');
    this.el.load();
    this.onFail(i);
  }

  message(m) {
    if (m.type !== 'hear') return;
    const machine = this.station && this.station.machine !== undefined;
    if (!machine) {
      // a stream that plays nothing at all (or that the browser will not let us hear) is no stream
      if (this.playing && m.peak < 1e-6) this.silentMs += m.dt * 1000;
      else if (m.peak >= 1e-6) this.silentMs = 0;
      const now = performance.now();
      if (!this.asleep && !this.blocked && this.want) {
        if (!this.heard) {
          // never played: dead after a while, or if it plays only silence
          if (now - this.askedAt > PLAY_WAIT_MS || this.silentMs > SILENT_MS + 1000) { this.silentMs = 0; this.fail(); }
        } else if (!this.retryAt) {
          // has played: quiet too long, or stuck reconnecting, is a drop to recover from
          const stuck = this.downSince && now - this.downSince > STUCK_MS && now - this.askedAt > STUCK_MS;
          const mute = this.silentMs > SILENT_MS;
          const slow = this.pending && now - this.askedAt > PLAY_WAIT_MS;
          if (stuck || mute || slow) { this.silentMs = 0; this.drop(); }
        }
      }
    }
    const dry = !machine && (!this.playing || this.silentMs > 1500);
    if (dry !== this.dry) { this.dry = dry; this.onDry(dry); }
    this.onHear(m);
  }
}
