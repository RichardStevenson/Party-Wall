// Next door: the audio graph. A stream (one <audio> element, reused so a phone lets it play again without a
// touch) or the machine, into the wall's worklet, into the speaker.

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
    this.ctx.resume().catch(() => {});
    this.unlocking = this.ctx.audioWorklet.addModule(this.workletUrl).then(() => {
      this.node = new AudioWorkletNode(this.ctx, 'party-wall', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      });
      this.node.port.onmessage = (e) => this.message(e.data);
      for (const m of this.queue) this.node.port.postMessage(m);
      this.queue = [];
      this.source.connect(this.node);
      this.node.connect(this.ctx.destination);
      const el = this.el;
      el.addEventListener('playing', () => {
        this.playing = true;
        this.silentMs = 0;
        if (this.pending) { this.pending = false; this.onTuned(this.index); }
      });
      const stall = () => {
        if (this.playing && !this.pending && this.station && !this.station.machine) this.onGap();
        this.playing = false;
      };
      el.addEventListener('waiting', stall);
      el.addEventListener('stalled', stall);
      el.addEventListener('error', () => {
        if (!this.asleep && this.station && this.station.machine === undefined && el.getAttribute('src')) this.fail();
      });
    });
    return this.unlocking;
  }

  // A browser lets a page make sound only in answer to a finger lifting, a click or a key, and the first touch
  // going down is none of those. So every such moment tries again: the sound comes on, and a stream that was
  // refused starts, until both are running.
  kick() {
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    const el = this.el;
    if (el && this.station && this.station.machine === undefined && el.getAttribute('src') && el.paused)
      el.play().catch(() => {});
  }

  // out of sight: the sound stops and the stream is let go, so nothing plays or downloads in a pocket
  sleep() {
    if (!this.ctx || this.asleep) return;
    this.asleep = true;
    this.ctx.suspend().catch(() => {});
    if (this.el && this.station && this.station.machine === undefined) {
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
    if (this.station && this.station.machine === undefined && this.index >= 0) this.tune(this.index, this.station);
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
    const el = this.el;
    if (station.machine !== undefined) {
      this.pending = false;
      this.playing = true;
      if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
      this.send({ type: 'machine', which: station.machine });
      this.onTuned(index);
      return;
    }
    this.send({ type: 'machine', which: null });
    this.pending = true;
    this.playing = false;
    el.src = station.url;
    el.play().catch(() => {
      // a phone that will not play without a touch, or a stream that is not there: it is retried or skipped
    });
  }

  fail() {
    if (!this.station || this.station.machine !== undefined) return;
    const i = this.index;
    this.pending = false;
    this.playing = false;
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
      if (this.silentMs > 6000) { this.silentMs = 0; this.fail(); }
      if (this.pending && performance.now() - this.askedAt > 12000) this.fail();
    }
    const dry = !machine && (!this.playing || this.silentMs > 1500);
    if (dry !== this.dry) { this.dry = dry; this.onDry(dry); }
    this.onHear(m);
  }
}
