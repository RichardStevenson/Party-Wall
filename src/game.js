// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// PARTY WALL: the rules. Next door's radio is on, and there is a wall in the way.
//
// Every column of bricks is one band of the sound. The broadcast loosens bricks (an onset in a band loosens the
// lowest brick of its column for 1.6 s, and the ball goes straight through a loose brick); any other brick is stone,
// cracks at the first hit and breaks at the second. A band left silent for eight seconds grows a brick back. A
// break in reception turns a brick to static, which crumbles at a touch. When the wall is down it is a radio.
//
// Below the room is the set: a grille, the dial and a grip. The dial is a tape of stations sliding under a fixed
// needle; between stations there is only static and a whistle.
//
// This module is pure: no DOM, no audio. It takes reports of what was heard and the player's input, and leaves
// effects (sounds, tunings, the wall's shape) in `out` for the page to carry out.
import { COLS, ROWS } from './dsp.js';

export { COLS, ROWS };
export const W = 240;
export const CW = 15;
export const RH = 9; // the bricks' height on the smallest screen; a taller screen has taller bricks (game.RH)
export const BALL_R = 3;
export const PAD_W = 40;
export const EMPTY = 0, BRICK = 1, CRACKED = 2, STATIC = 3;
export const BUILD = 0, SERVE = 1, PLAY = 2, THROUGH = 3;
export const M_PLAY = 0, M_STAYS = 1, M_BALL = 2, M_MISS = 3, M_ALONE = 4, M_AWAY = 5, M_LAG = 6, M_COUNT = 7, M_ROWS = 8;
export const MENU_LINE = [0, 1, 2, 3, 4, 5, 6, 7];
// how late the sound reaches the ears: 'auto' (as the browser reports it) or a number of ms
// AUTO takes the browser's word; AUTO+30 and so on take its word and add to it (a headset that says less than it
// does: Bluetooth delay reports are often a guess); the numbers ignore the browser altogether
export const LAGS = ['auto', 'auto+30', 'auto+60', 'auto-30', 0, 100, 200, 300, 400];
// a setting from LAGS as { auto, ms }: AUTO plus ms, or ms alone
export function lagSetting(v) {
  if (typeof v === 'number') return { auto: false, ms: v };
  const m = /^auto([+-]\d+)?$/.exec(v || 'auto');
  return m ? { auto: true, ms: m[1] ? Number(m[1]) : 0 } : { auto: true, ms: 0 };
}
export const MENU_GAP = 18; // eight rows in the room's 150 px (16 in the short room's 132: see this.MENU_GAP)

// the room between the wall and the paddle: the same on every screen, so the ball takes the same time
export const TRAVEL = 150, TRAVEL_SHORT = 132;
export const PAD_BAND = 16; // the paddle and the gutter under it
export const H_MIN = 300, H_MAX = 560;
export const GLASS_H = 44; // the dial's window
export const NEEDLE_X = W / 2;
export const PITCH = 40, GAP_FAR = 24, GAP_MACHINE = 56; // tape pixels between stations, and between the blocks

const LOOSE_MS = 1600, REST_MS = 900;
// the sounds of the ball touching things
const PADDLE_SOUNDS = [{ type: 'strike', hz: 96, amp: 1500, fall: 9 }, { type: 'burst', cols: [0, 1, 2], amount: 3000 / 4096 }];
const STONE_SOUNDS = [{ type: 'strike', hz: 150, amp: 1300, fall: 7 }]; // stone: a dull knock
const BREAK_SOUNDS = (c) => [{ type: 'burst', cols: [c], amount: 1 }];
const QUIET_GROW = 8000, QUIET_AGAIN = 4000;
const PACE = [78, 100, 126];
const FRICTION = 3.5; // the tape's slowing, per second
const COAST_MIN = 40; // tape pixels a second under which a coasting tape settles on a station
const DWELL_MS = 250, NEAR = 10;
const HINT_MS = 20000;
export const HINT = 'QUIET AT FIRST. TURN IT UP.';

export function rng32(seed = 2463534242) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s;
  };
}

// where each station sits on the tape: a block for each kind of place, a wider gap before the machines
export function tapeLayout(stations) {
  const pos = [];
  let x = 0;
  for (let i = 0; i < stations.length; i++) {
    if (i > 0) {
      x += PITCH;
      const a = stations[i - 1], b = stations[i];
      if ((a.where || '') !== (b.where || '')) x += b.machine !== undefined ? GAP_MACHINE : GAP_FAR;
    }
    pos.push(x);
  }
  return { pos, lo: pos.length ? pos[0] : 0, hi: pos.length ? pos[pos.length - 1] : 0 };
}

// static from distance off station: none within 6 tape pixels, all of it by 20
export function hissAt(d) {
  return Math.max(0, Math.min(1, (d - 6) / 14));
}
// the whistle two stations beat at: falling to nothing as the needle comes onto one
export function whistleAt(d) {
  return d < 1 ? 0 : Math.min(1200, 40 * d);
}

// away: with the page out of sight, next door goes quiet (false) or plays on (true)
export const DEFAULT_SETTINGS = { wanders: false, ball: 1, miss: 1, waits: false, away: false, lag: 'auto', counted: true };

export class Game {
  // sound: 'off' before the page may make any (the set is switched off), 'on', or 'stopped' when the browser has
  // silenced it while in sight (the set goes dark, the ball waits, and the air asks for a tap)
  constructor({ height = 300, seed = 2463534242, settings = {}, menu = true, robotOnly = false, inset = {}, sound = 'on' } = {}) {
    this.dice = rng32(seed);
    this.H = 0;
    this.resize(height, inset);
    this.wall = Array.from({ length: ROWS }, () => new Uint8Array(COLS));
    this.loose = Array.from({ length: ROWS }, () => new Float64Array(COLS));
    this.rest = new Float64Array(COLS);
    this.sounded = new Uint8Array(COLS);
    this.quiet = new Float64Array(COLS);
    this.count = new Uint8Array(COLS);
    this.bricks = 0;
    this.show = new Uint8Array(COLS);
    this.level = new Int32Array(COLS);
    this.points = new Float32Array(100).fill(NaN); // nothing heard yet: a cloud
    this.lock = 0;
    this.hotNow = 0;
    this.hotWas = 0;
    this.heardFresh = false;
    this.out = [];
    this.bits = [];
    this.trail = Array.from({ length: 5 }, () => [W / 2, this.PAD_Y]);
    this.padX = this.padWant = W / 2;
    this.lastDir = 0;
    this.ballX = W / 2; this.ballY = this.PAD_Y - BALL_R - 1; this.ballVx = 0; this.ballVy = 0;
    this.through = false;
    this.stateMs = 0; this.idleMs = 0; this.playMs = 0; this.buildN = 0;
    this.robot = true;
    this.touched = false; // anyone at all, yet
    this.robotOnly = robotOnly;
    this.robotLean = 0;
    this.label = '';
    this.labelMs = 0;
    this.askedMs = 0;
    this.dry = false; this.dryMs = 0; this.dryGrown = 0;
    this.stations = []; // [{ name, ok, where?, machine? }]
    this.now = -1; // the station playing, as an index into stations
    // the dial: where the needle reads on the tape, how fast the tape is going, and where it is headed
    this.tape = null; this.tapeOf = null;
    this.needle = 0; this.vel = 0; this.dialHeld = false; this.coast = false; this.target = -1;
    this.dwell = 0; this.asked = -1; this.placed = false;
    this.hiss = 0; this.whistle = 0; this.nearest = -1;
    this.lag = 0; // ms between the sound being made and being heard (a Bluetooth speaker: 200 or more)
    this.notTracked = false; // the browser asks sites not to track: visits are not counted, whatever the menu says
    this.lead = 0; // ms more to look ahead: sounds found then are held by the sound itself until their moment
    this.ahead = new Map(); // sounds already played ahead of their touch: key -> until when (clock)
    this.clock = 0;
    this.sound = sound;
    this.warm = sound === 'on' ? 1 : 0; // the lamp, warming up as the set comes on
    this.hintMs = HINT_MS; // how long the line in the air stays once play starts
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    if (robotOnly) this.settings.wanders = true;
    this.menuOn = menu && !robotOnly;
    this.menuRow = M_PLAY; this.menuMs = 0;
    this.stats = { broken: 0, pierced: 0, stone: 0, staticHit: 0, regrown: 0, staticGrown: 0, missed: 0, cleared: 0,
      paddle: 0, retunes: 0, loosened: 0, picks: 0, menus: 0, ticks: 0 };
    this.newWall();
  }

  // The screen from top to bottom: the air, the wall, the room (always the same height), the paddle's band, and
  // the set (grille, dial, grip). What the wall, room and paddle leave goes 40:60 to the air and the set.
  // `inset`: logical pixels the phone keeps for itself at the top and the bottom.
  resize(height, inset = {}) {
    const H = Math.max(H_MIN, Math.min(H_MAX, Math.round(height)));
    const top = Math.max(0, Math.round(inset.top || 0)), bottom = Math.max(0, Math.round(inset.bottom || 0));
    if (H === this.H && top === this.insetTop && bottom === this.insetBottom) return;
    const oldPad = this.PAD_Y;
    this.H = H; this.insetTop = top; this.insetBottom = bottom;
    this.RH = H < 360 ? 9 : 10; // bricks, not tiles
    this.TRAVEL = H < 330 ? TRAVEL_SHORT : TRAVEL;
    const wallH = ROWS * this.RH;
    const spare = H - wallH - this.TRAVEL - PAD_BAND;
    const airMin = 26 + top, setMin = 62 + bottom; // the grille, the whole dial, and a sliver under it
    let air = Math.max(airMin, Math.round(spare * 0.4));
    if (spare - air < setMin) air = Math.max(airMin, spare - setMin);
    this.WALL_Y = air;
    this.WALL_END = air + wallH;
    this.PAD_Y = this.WALL_END + this.TRAVEL; // the paddle's top
    this.LOSE_Y = this.PAD_Y + 14; // a ball past here is gone
    this.SET_Y = this.PAD_Y + PAD_BAND;
    const setH = H - this.SET_Y;
    // the set: an edge, the dial's glass at the top, out of the thumb's way, then the grille and the grip under the
    // thumb. Everything below the glass steers the paddle.
    this.GLASS_Y = this.SET_Y + 3;
    this.GRILLE_Y = this.GLASS_Y + GLASS_H + 3;
    const fixed = 3 + GLASS_H + 3;
    const grip = Math.min(48 + bottom, Math.max(3 + bottom, setH - fixed - 8)); // none to speak of on a short screen
    this.GRILLE_H = Math.max(8, setH - fixed - grip);
    this.GRIP_Y = this.GRILLE_Y + this.GRILLE_H;
    // on the grip, on the first screen and with the menu: how to play, and a way to what is counted. Where there is
    // room for one line only, the menu shows them in turn.
    const room = H - bottom - this.GRIP_Y;
    if (room >= 22) { this.LEGEND_Y = this.GRIP_Y + Math.max(2, Math.floor((room - 17) / 2)); this.LINK_Y = this.LEGEND_Y + 10; }
    else if (room >= 11) this.LEGEND_Y = this.LINK_Y = this.GRIP_Y + Math.max(2, Math.floor((room - 7) / 2));
    else this.LEGEND_Y = this.LINK_Y = null;
    this.MENU_GAP = this.TRAVEL >= 150 ? MENU_GAP : 16;
    this.MENU_Y = this.WALL_END + Math.floor((this.TRAVEL - (this.MENU_GAP * (M_ROWS - 1) + 14)) / 2);
    if (oldPad !== undefined && this.ballY !== undefined) this.ballY = Math.min(this.ballY + (this.PAD_Y - oldPad), this.PAD_Y - BALL_R - 1);
  }

  // the line to what is counted, where it is shown now (or null)
  linkY() {
    if (this.LINK_Y === null || this.robotOnly || !(this.menuOn || !this.touched)) return null;
    if (this.LINK_Y !== this.LEGEND_Y) return this.LINK_Y;
    return this.menuOn && this.menuMs % 8000 >= 4000 ? this.LINK_Y : null; // one line: taking turns with how to play
  }

  onLink(y) {
    const ly = this.linkY();
    return ly !== null && Math.abs(y - (ly + 3)) <= 10;
  }

  onGlass(y) {
    return y >= this.GLASS_Y && y < this.GLASS_Y + GLASS_H;
  }

  emit(type, data = {}) {
    this.out.push({ type, ...data });
  }

  recount() {
    this.bricks = 0;
    for (let c = 0; c < COLS; c++) {
      let n = 0;
      for (let r = 0; r < ROWS; r++) n += this.wall[r][c] !== EMPTY;
      this.count[c] = n;
      this.bricks += n;
    }
  }

  grow(c, kind) { // a brick back into column c, at the top first
    for (let r = 0; r < ROWS; r++)
      if (this.wall[r][c] === EMPTY) {
        this.wall[r][c] = kind;
        this.loose[r][c] = 0;
        this.recount();
        return 1;
      }
    return 0;
  }

  growAnywhere(kind) {
    let c = this.dice() % COLS;
    for (let tries = 0; tries < COLS; tries++, c = (c + 5) % COLS) if (this.count[c] < ROWS) return this.grow(c, kind);
    return 0;
  }

  // a hole in the reception shakes a brick to static: it crumbles at a touch
  crumble() {
    const n = ROWS * COLS;
    let i = this.dice() % n;
    for (let tries = 0; tries < n; tries++, i = (i + 37) % n) {
      const r = Math.floor(i / COLS), c = i % COLS;
      if (this.wall[r][c] === BRICK || this.wall[r][c] === CRACKED) {
        this.wall[r][c] = STATIC;
        return 1;
      }
    }
    return 0;
  }

  newWall() {
    for (let r = 0; r < ROWS; r++) { this.wall[r].fill(EMPTY); this.loose[r].fill(0); }
    this.recount();
    this.quiet.fill(0);
    this.rest.fill(0);
    this.buildN = 0;
    this.through = false;
    this.state = BUILD;
    this.stateMs = 0;
  }

  speed() { // the more of the programme gets through, the livelier
    return ((175 + ((ROWS * COLS - this.bricks) * 85) / (ROWS * COLS)) * PACE[this.settings.ball]) / 100;
  }

  launch() {
    const v = this.speed();
    // the ball leaves the way the paddle last went; with nobody at the wheel, either way
    const dir = !this.robot && this.lastDir ? this.lastDir : this.dice() % 2 ? 1 : -1;
    this.ballVx = dir * v * 0.45;
    this.ballVy = -Math.sqrt(v * v - this.ballVx * this.ballVx);
    this.state = PLAY;
    this.stateMs = 0;
  }

  spray(x, y, ink, n) {
    for (let i = 0; i < n; i++) {
      if (this.bits.length >= 40) break;
      this.bits.push({ x, y, vx: (this.dice() % 180) - 90, vy: (this.dice() % 140) - 40, life: 500 + (this.dice() % 400), ink });
    }
  }

  // the ball's leading edge has reached a brick; true if the ball is turned back
  meet(r, c) {
    const kind = this.wall[r][c], x = c * CW + CW / 2, y = this.WALL_Y + r * this.RH + this.RH / 2;
    const s = this.stats;
    const key = `b${r},${c}`;
    if (kind === STATIC) {
      this.wall[r][c] = EMPTY;
      s.staticHit++;
      this.voice(key, BREAK_SOUNDS(c));
      this.spray(x, y, 'static', 5);
      this.recount();
      return false;
    }
    if (this.loose[r][c] > 0) { // loose: straight through
      this.wall[r][c] = EMPTY;
      this.loose[r][c] = 0;
      s.broken++; s.pierced++;
      this.voice(key, BREAK_SOUNDS(c));
      this.emit('vibrate', { ms: 12 });
      this.spray(x, y, 'hot', 7);
      this.recount();
      return false;
    }
    s.stone++;
    if (kind === CRACKED) {
      this.wall[r][c] = EMPTY;
      s.broken++;
      this.voice(key, BREAK_SOUNDS(c));
      this.emit('vibrate', { ms: 8 });
      this.spray(x, y, 'brick', 5);
      this.recount();
    } else {
      this.wall[r][c] = CRACKED;
      this.voice(key, STONE_SOUNDS);
    }
    return true;
  }

  brickAt(x, y) {
    if (y < this.WALL_Y || y >= this.WALL_END || x < 0 || x >= W) return null;
    const r = Math.floor((y - this.WALL_Y) / this.RH), c = Math.floor(x / CW);
    return this.wall[r][c] !== EMPTY ? [r, c] : null;
  }

  loseBall() {
    if (this.through) return;
    this.stats.missed++;
    this.emit('strike', { hz: 62, amp: 4000, fall: 11 });
    this.emit('vibrate', { ms: 40 });
    for (let i = 0; i < this.settings.miss && !this.through; i++) this.stats.regrown += this.growAnywhere(BRICK);
    this.state = SERVE;
    this.stateMs = 0;
  }

  // The ball's flight for ms, two pixels at a time, off the side walls, the top, the bricks and the paddle. `b` is
  // a ball ({ x, y, vx, vy }); `h` says what is where and what happens on touching it, so that the same flight
  // serves the real ball and a ghost sent ahead to hear what is coming. Returns 'paddle' or 'lost' if it ended so.
  fly(b, ms, h) {
    let dx = (b.vx * ms) / 1000, dy = (b.vy * ms) / 1000;
    const far = Math.max(Math.abs(dx), Math.abs(dy));
    const steps = Math.floor(far / 2) + 1;
    for (let s = 0; s < steps; s++) {
      b.x += dx / steps;
      let x = Math.floor(b.x), y = Math.floor(b.y);
      let lead = x + (b.vx > 0 ? BALL_R : -BALL_R), hit;
      if (lead < 0 || lead >= W) {
        b.vx = -b.vx; dx = -dx; b.x += (2 * dx) / steps;
      } else if ((hit = h.at(lead, y)) && h.brick(hit[0], hit[1], ((s + 1) * ms) / steps)) {
        b.vx = -b.vx; dx = -dx; b.x += dx / steps;
      }
      b.y += dy / steps;
      x = Math.floor(b.x); y = Math.floor(b.y);
      lead = y + (b.vy > 0 ? BALL_R : -BALL_R);
      if (lead < this.WALL_Y) {
        b.vy = -b.vy; dy = -dy; b.y += (2 * dy) / steps;
      } else if ((hit = h.at(x, lead)) && h.brick(hit[0], hit[1], ((s + 1) * ms) / steps)) {
        b.vy = -b.vy; dy = -dy; b.y += dy / steps;
      } else if (b.vy > 0 && lead >= this.PAD_Y && lead < this.PAD_Y + 8 &&
                 x >= h.pad - PAD_W / 2 - 3 && x <= h.pad + PAD_W / 2 + 3) {
        const v = this.speed(), off = x - h.pad, limit = v * 0.88;
        b.vx = (off * v * 2) / PAD_W + b.vx / 6;
        if (b.vx > limit) b.vx = limit;
        if (b.vx < -limit) b.vx = -limit;
        b.vy = -Math.sqrt(v * v - b.vx * b.vx);
        b.y = this.PAD_Y - BALL_R - 1;
        h.paddle(((s + 1) * ms) / steps);
        return 'paddle';
      } else if (y > this.LOSE_Y) {
        h.lost();
        return 'lost';
      }
    }
    return null;
  }

  moveBall(ms) {
    const b = { x: this.ballX, y: this.ballY, vx: this.ballVx, vy: this.ballVy };
    const end = this.fly(b, ms, {
      at: (x, y) => this.brickAt(x, y),
      brick: (r, c) => this.meet(r, c),
      pad: this.padX,
      paddle: () => {
        this.stats.paddle++;
        this.voice('pad', PADDLE_SOUNDS); // a knock on the wall: the bass next door answers
        this.robotLean = (this.dice() % 31) - 15;
      },
      lost: () => {},
    });
    this.ballX = b.x; this.ballY = b.y; this.ballVx = b.vx; this.ballVy = b.vy;
    if (end === 'lost') this.loseBall();
  }

  // What the ball will sound like over the next `ahead` ms, if nothing moves but it: a ghost is sent ahead over a
  // copy of the wall. Returns [{ at (ms from now), key, sounds }], up to its next touch of the paddle.
  forecast(ahead) {
    const out = [];
    if (this.state !== PLAY || ahead <= 0) return out;
    const b = { x: this.ballX, y: this.ballY, vx: this.ballVx, vy: this.ballVy };
    const changed = new Map(); // r * COLS + c -> the kind it has become
    const kind = (r, c) => (changed.has(r * COLS + c) ? changed.get(r * COLS + c) : this.wall[r][c]);
    let t = 0, done = false;
    const h = {
      at: (x, y) => {
        if (y < this.WALL_Y || y >= this.WALL_END || x < 0 || x >= W) return null;
        const r = Math.floor((y - this.WALL_Y) / this.RH), c = Math.floor(x / CW);
        return kind(r, c) !== EMPTY ? [r, c] : null;
      },
      brick: (r, c, dt) => {
        const k = kind(r, c), at = t + dt;
        if (k === STATIC || this.loose[r][c] > at) { // through it
          changed.set(r * COLS + c, EMPTY);
          out.push({ at, key: `b${r},${c}`, sounds: BREAK_SOUNDS(c) });
          return false;
        }
        changed.set(r * COLS + c, k === CRACKED ? EMPTY : CRACKED);
        out.push({ at, key: `b${r},${c}`, sounds: k === CRACKED ? BREAK_SOUNDS(c) : STONE_SOUNDS });
        return true;
      },
      pad: this.padWant,
      paddle: (dt) => { out.push({ at: t + dt, key: 'pad', sounds: PADDLE_SOUNDS }); done = true; },
      lost: () => { done = true; },
    };
    while (t < ahead && !done && out.length < 6) {
      const ms = Math.min(16, ahead - t);
      if (this.fly(b, ms, h)) break;
      t += ms;
    }
    return out.filter((e) => e.at <= ahead);
  }

  // A sound the ball makes on touching something. If it was already played ahead of time (to arrive with the
  // touch through a slow speaker), it is not played again.
  voice(key, sounds) {
    const until = this.ahead.get(key);
    if (until !== undefined && until >= this.clock) { this.ahead.delete(key); return; }
    for (const f of sounds) this.emit(f.type, { ...f, key });
  }

  // send now what the ball is about to touch, up to `lag` + `lead` ms ahead, each with how far ahead it is (`early`),
  // so that it can be played to the sample `lag` ms before the touch and heard at it
  soundAhead() {
    for (const [k, until] of this.ahead) if (until < this.clock) this.ahead.delete(k);
    if (this.lag < 20) return;
    for (const e of this.forecast(this.lag + this.lead)) {
      if (this.ahead.has(e.key)) continue;
      this.ahead.set(e.key, this.clock + e.at + 250);
      for (const f of e.sounds) this.emit(f.type, { ...f, key: e.key, early: e.at });
    }
  }

  // ---- stations and the dial ----

  layout() {
    if (this.tapeOf !== this.stations || !this.tape || this.tape.pos.length !== this.stations.length) {
      this.tape = tapeLayout(this.stations);
      this.tapeOf = this.stations;
    }
    return this.tape;
  }

  listOk(i) { return !!(this.stations[i] && this.stations[i].ok); }

  // the playable station nearest a point on the tape, and how far off it is
  nearestTo(x) {
    const { pos } = this.layout();
    let best = -1, d = Infinity;
    for (let i = 0; i < pos.length; i++) {
      if (!this.listOk(i)) continue;
      const e = Math.abs(pos[i] - x);
      if (e < d) { d = e; best = i; }
    }
    return [best, d];
  }

  // the next playable station along from `from`, a step on or back; none past the ends
  stepFrom(from, step) {
    for (let i = from + step; i >= 0 && i < this.stations.length; i += step) if (this.listOk(i)) return i;
    return -1;
  }

  // the dial is sent to a station: the tape slides there and the station is asked for when it arrives
  // and is asked for at once (ask = false when it is already playing), so the stream loads while the tape moves
  dialTo(i, ask = true) {
    if (i < 0 || i >= this.stations.length) return;
    this.target = i;
    this.vel = 0;
    this.coast = false;
    this.ask(i, ask);
  }

  ask(i, really = true) {
    if (i === this.asked) return;
    this.asked = i;
    if (really) this.choose(i);
  }

  // where a tape let go at `vel` will come to rest: it slows by FRICTION a second until COAST_MIN
  landing(vel) {
    const t = this.layout(), sign = Math.sign(vel), v = Math.abs(vel);
    const x = this.needle + (v > COAST_MIN ? (sign * (v - COAST_MIN)) / FRICTION : 0);
    return Math.max(t.lo, Math.min(t.hi, x));
  }

  retune(step) {
    this.stats.retunes++;
    this.askedMs = 3000;
    this.emit('retune', { step });
    if (!this.stations.length) return;
    const [here] = this.nearestTo(this.needle);
    const from = this.target >= 0 ? this.target : here;
    let next = this.stepFrom(from, step);
    if (next < 0) next = this.stepFrom(step > 0 ? -1 : this.stations.length, step); // past the end: round again
    if (next >= 0) this.dialTo(next);
  }

  choose(i) {
    if (i < 0 || i >= this.stations.length || i === this.now) return;
    this.stats.picks++;
    this.askedMs = 3000;
    this.emit('choose', { index: i });
  }

  // the page says a station is now coming through
  tuned(index, name) {
    this.now = index;
    this.asked = index;
    this.label = (name || '').toUpperCase().slice(0, 16);
    this.labelMs = 2500;
    this.sounded.fill(0);
    this.quiet.fill(0);
    if (index >= 0 && index < this.stations.length) {
      const p = this.layout().pos[index];
      if (!this.placed) { this.needle = p; this.placed = true; } // the first station: the dial is already there
      else if (!this.dialHeld && Math.abs(this.needle - p) > 0.5 && (this.target < 0 || this.target === index)) this.dialTo(index, false);
    }
  }

  // the station asked for would not play, and the one before it has been let go: nothing is playing now, so the
  // dial may ask for any station again, the old one included
  lost() {
    this.now = -1;
    this.asked = -1;
  }

  // a break in reception (the stream stalled): a brick to static, unless a retune is under way
  gap() {
    if (this.askedMs <= 0) this.stats.staticGrown += this.crumble();
  }

  // how late the sound is heard, in ms: hit sounds are played that much ahead
  setLag(ms, lead = 0) {
    this.lag = Math.max(0, Math.min(600, ms || 0));
    this.lead = Math.max(0, Math.min(60, lead || 0));
  }

  setSound(s) {
    this.sound = s;
  }

  // the line in the air: on the first screen, until the first brick breaks or a while into play, and with the menu
  get hinting() {
    return this.menuOn || (this.hintMs > 0 && this.stats.broken === 0 && !this.robotOnly);
  }

  setDry(dry) {
    this.dry = !!dry;
  }

  // Turning the dial. `drag`: tape pixels the finger moved (the tape follows the finger, so the needle reads the
  // other way); `held`: a finger is on it; `lift`: the finger's speed as it let go; `step`: a tap either side.
  turn(ms, { drag = 0, held = false, lift = null, step = 0 } = {}) {
    const t = this.layout();
    if (!t.pos.length) return;
    if (!this.placed) { this.needle = t.pos[Math.max(0, this.now)]; this.placed = true; }
    const was = this.needle;
    if (step) {
      const [here] = this.nearestTo(this.needle);
      const from = this.target >= 0 ? this.target : here;
      const next = this.stepFrom(from, step);
      if (next >= 0) this.dialTo(next);
    }
    if (held) {
      this.needle -= drag;
      if (ms > 0) this.vel = this.vel * 0.5 + 0.5 * ((-drag * 1000) / ms);
      this.dialHeld = true;
      this.target = -1;
      this.coast = false;
    } else {
      if (this.dialHeld) { // let go: it carries on, slows, and settles on a station
        this.dialHeld = false;
        if (lift !== null) this.vel = -lift;
        this.coast = true;
        const [land] = this.nearestTo(this.landing(this.vel)); // ask now for where it will settle
        if (land >= 0) this.ask(land);
      }
      if (drag) { this.needle -= drag; this.coast = true; this.target = -1; this.vel = 0; } // a wheel
      if (this.target >= 0) {
        const p = t.pos[this.target];
        this.needle += (p - this.needle) * (1 - Math.pow(0.002, ms / 1000));
        if (Math.abs(p - this.needle) < 0.5) this.needle = p;
      } else if (this.coast) {
        if (Math.abs(this.vel) > COAST_MIN) {
          this.needle += (this.vel * ms) / 1000;
          this.vel *= Math.exp((-FRICTION * ms) / 1000);
        } else {
          this.vel = 0;
          this.coast = false;
          const [n] = this.nearestTo(this.needle);
          if (n >= 0) { this.target = n; this.ask(n); }
        }
      }
    }
    // the ends of the tape stop it dead
    if (this.needle < t.lo) { this.needle = t.lo; this.vel = 0; }
    if (this.needle > t.hi) { this.needle = t.hi; this.vel = 0; }
    // a station passed under the needle: a soft knock, and a tick in the hand
    if (this.needle !== was) {
      const a = Math.min(was, this.needle), b = Math.max(was, this.needle);
      for (let i = 0; i < t.pos.length; i++)
        if (this.listOk(i) && t.pos[i] > a && t.pos[i] < b) {
          this.stats.ticks++;
          this.emit('strike', { hz: 220, amp: 420, fall: 8 });
          this.emit('vibrate', { ms: 5 });
          break;
        }
    }
    const [n, d] = this.nearestTo(this.needle);
    this.nearest = n;
    this.hiss = n < 0 ? 1 : hissAt(d);
    this.whistle = n < 0 ? 0 : whistleAt(d);
    // resting on a station asks for it
    const still = ms > 0 ? (Math.abs(this.needle - was) * 1000) / ms < 30 : true;
    if (n >= 0 && d <= NEAR && still) this.dwell += ms; else this.dwell = 0;
    const arrived = this.target >= 0 && this.needle === t.pos[this.target];
    if (arrived) this.target = -1;
    if (d > NEAR && this.target < 0 && !this.coast) this.asked = this.now; // wandered off: back on station asks again
    if (n >= 0 && (arrived || this.dwell >= DWELL_MS)) this.ask(n);
  }

  // a report of what next door sounds like, from the audio thread
  hear(rep) {
    for (let c = 0; c < COLS; c++) {
      this.show[c] = rep.show[c];
      if (rep.level) this.level[c] = rep.level[c];
      if (rep.loud >> c & 1) { this.quiet[c] = 0; this.sounded[c] = 1; } else this.quiet[c] += rep.dt * 1000;
    }
    if (rep.points) this.points = Float32Array.from(rep.points);
    if (rep.lock !== undefined) this.lock = rep.lock;
    this.hotNow = rep.hot;
    this.heardFresh = true;
  }

  // ---- the menu ----

  menuSelect(row) {
    const s = this.settings;
    switch (row) {
      case M_PLAY:
        this.menuOn = false;
        // two knocks, past the wall and always as loud: something to set the volume by
        this.emit('strike', { hz: 330, amp: 3000, fall: 9, sure: true, again: 180 });
        this.emit('vibrate', { ms: [8, 172, 8] });
        return;
      case M_STAYS: s.wanders = !s.wanders; break;
      case M_BALL: s.ball = (s.ball + 1) % 3; break;
      case M_MISS: s.miss = s.miss === 0 ? 1 : s.miss === 1 ? 3 : 0; break;
      case M_ALONE: s.waits = !s.waits; break;
      case M_AWAY: s.away = !s.away; break;
      case M_COUNT: if (!this.notTracked) s.counted = s.counted === false; break; // the browser's no stands
      default: s.lag = LAGS[(LAGS.indexOf(s.lag) + 1) % LAGS.length]; break;
    }
    this.emit('settings', { settings: { ...s } });
  }

  // which menu row a point in the game's own pixels falls on (-1 for none)
  menuRowAt(x, y) {
    const line = Math.floor((y - this.MENU_Y + 4) / this.MENU_GAP);
    return line < 0 || line >= M_ROWS ? -1 : MENU_LINE.indexOf(line);
  }

  menuInput(inp) {
    if (inp.tap) {
      const row = this.menuRowAt(inp.tap.x, inp.tap.y);
      if (row >= 0) {
        this.menuRow = row;
        this.menuSelect(row);
      }
    }
    if (inp.select) this.menuSelect(this.menuRow);
    if (inp.rows) this.menuRow = Math.max(0, Math.min(M_ROWS - 1, this.menuRow + inp.rows));
  }

  openMenu() {
    if (this.menuOn || this.robotOnly) return;
    this.menuOn = true; this.menuRow = M_PLAY; this.menuMs = 0;
    this.stats.menus++;
  }

  // ---- a step of the game: ms since the last, and the player's input ----
  // input: { dx: paddle pixels, rows: menu steps, select, skip: +1/-1, home (a key), hold (a finger held still), tap,
  //          dial: tape pixels dragged on the glass, held: 'dial' | 'play' | null, lift: { zone, vx }, wheel }
  step(ms, inp = {}) {
    ms = Math.max(0, Math.min(120, ms));
    this.clock += ms;
    const st = this.stats, set = this.settings;
    // an onset, as it is heard: the lowest standing brick of that band's column comes loose for a moment.
    // Nothing comes loose between stations: static has no onsets.
    const fresh = this.heardFresh && this.hiss < 0.5;
    this.heardFresh = false;
    for (let c = 0; c < COLS; c++) {
      this.rest[c] = Math.max(0, this.rest[c] - ms);
      for (let r = 0; r < ROWS; r++)
        if (this.loose[r][c] > 0) {
          this.loose[r][c] = Math.max(0, this.loose[r][c] - ms);
          if (!this.loose[r][c]) this.rest[c] = REST_MS;
        }
      if (!fresh || !(this.hotNow >> c & 1) || (this.hotWas >> c & 1) || this.rest[c] || this.state === THROUGH) continue;
      let r = ROWS - 1;
      while (r >= 0 && this.wall[r][c] === EMPTY) r--;
      if (r >= 0 && this.wall[r][c] !== STATIC && !this.loose[r][c]) { this.loose[r][c] = LOOSE_MS; st.loosened++; }
    }
    if (fresh) this.hotWas = this.hotNow;
    this.labelMs = Math.max(0, this.labelMs - ms);
    this.warm = this.sound === 'on' ? Math.min(1, this.warm + ms / 400) : Math.max(0, this.warm - ms / 200);
    const halted = this.sound === 'stopped'; // silenced while in sight: the game waits for a tap
    if (this.state === PLAY && !this.menuOn && !halted) this.hintMs = Math.max(0, this.hintMs - ms);
    this.askedMs = Math.max(0, this.askedMs - ms);
    this.menuMs += ms;
    if (this.menuOn && this.menuMs > 30000 && !set.waits) this.menuOn = false;

    if (inp.tap && this.onLink(inp.tap.y)) { this.emit('privacy', {}); inp = { ...inp, tap: null }; } // what is counted
    const touched = !this.robotOnly && (inp.dx || inp.rows || inp.select || inp.skip || inp.home || inp.hold || inp.tap ||
      inp.dial || inp.held || inp.wheel);
    if (touched) { this.idleMs = 0; this.robot = false; this.menuMs = 0; this.touched = true; }
    // the dial: dragged on its glass, tapped either side of the needle, or (with the wall down) dragged anywhere
    const radio = this.state === THROUGH && !this.menuOn;
    const lift = inp.lift && (inp.lift.zone === 'dial' || (radio && inp.lift.zone === 'play')) ? inp.lift.vx : null;
    let tap = this.robotOnly ? null : inp.tap;
    let step = 0;
    if (tap && this.onGlass(tap.y)) { step = tap.x < NEEDLE_X ? -1 : 1; tap = null; }
    this.turn(ms, {
      drag: (inp.dial || 0) + (radio ? inp.dx || 0 : 0) + (inp.wheel || 0),
      held: inp.held === 'dial' || (radio && inp.held === 'play'),
      lift, step,
    });
    if (!this.robotOnly) {
      let select = !!inp.select || (!!tap && !this.menuOn);
      // a finger held still opens the menu only with no ball in flight: mid-rally a thumb rests while the ball is away
      if (!this.menuOn && (inp.home || (inp.hold && this.state !== PLAY))) { this.openMenu(); select = false; }
      else if (this.menuOn) { this.menuInput({ ...inp, tap }); select = false; }
      else if (this.state === THROUGH) {
        if (select) this.newWall(); // the wall is down: this is a radio, and a tap puts a wall back
      } else {
        this.padWant += inp.dx || 0;
        if (inp.dx) this.lastDir = inp.dx > 0 ? 1 : -1;
        if (select && this.state === SERVE) this.launch();
      }
      if (inp.skip) this.retune(inp.skip > 0 ? 1 : -1);
    }
    this.idleMs += ms;
    if (this.idleMs > 20000 && !set.waits && !this.menuOn) this.robot = true;
    this.stateMs += ms;
    if (this.robot) {
      let aim = W / 2;
      const stepPx = (ms * 380) / 1000;
      if ((this.state === PLAY || this.state === THROUGH) && this.ballVy > 0) {
        // where the ball will come down, off the side walls
        const span = W - 2 * BALL_R;
        let x = this.ballX - BALL_R + (this.ballVx * (this.PAD_Y - this.ballY)) / this.ballVy;
        x %= 2 * span;
        if (x < 0) x += 2 * span;
        if (x > span) x = 2 * span - x;
        aim = x + BALL_R + this.robotLean;
      } else if (this.state === PLAY || this.state === THROUGH) {
        aim = (this.ballX + W / 2) / 2;
      }
      aim = Math.max(PAD_W / 2, Math.min(W - PAD_W / 2, aim)); // a ball near a side wall: as far as the paddle goes
      this.padX += aim > this.padX + stepPx ? stepPx : aim < this.padX - stepPx ? -stepPx : aim - this.padX;
      this.padWant = this.padX;
      // nobody at the wheel: next door retunes by itself when the programme stops breaking the wall
      if (this.state === PLAY && this.playMs > 45000 && set.wanders) { this.playMs = 0; this.retune(1); }
    }
    this.padWant = Math.max(PAD_W / 2, Math.min(W - PAD_W / 2, this.padWant));
    this.padX += (this.padWant - this.padX) * (1 - Math.pow(2 / 5, ms / 35));
    if (Math.abs(this.padWant - this.padX) < 1) this.padX = this.padWant;
    for (let i = 4; i > 0; i--) { this.trail[i][0] = this.trail[i - 1][0]; this.trail[i][1] = this.trail[i - 1][1]; }
    this.trail[0][0] = this.ballX; this.trail[0][1] = this.ballY;

    switch (this.state) {
      case BUILD: // the wall goes up a brick at a time, bottom row first
        while (this.buildN < ROWS * COLS && this.buildN * 9 < this.stateMs) {
          this.wall[ROWS - 1 - Math.floor(this.buildN / COLS)][(this.buildN * 7) % COLS] = BRICK;
          this.buildN++;
        }
        this.recount();
        if (this.buildN === ROWS * COLS) { this.state = SERVE; this.stateMs = 0; }
      // falls through
      case SERVE:
        this.ballX = this.padX;
        this.ballY = this.PAD_Y - BALL_R - 1;
        if (this.state === SERVE && (this.menuOn || halted)) this.stateMs = 0;
        if (this.state === SERVE && this.stateMs > (this.robot ? 900 : 2500)) this.launch();
        break;
      case PLAY:
        if (this.menuOn || halted) break; // the menu is open, or the sound has stopped: the game waits
        this.playMs += ms;
        this.moveBall(ms);
        if (this.state === PLAY) this.soundAhead();
        // a band the station has gone silent in for eight seconds sets again (a band it never uses does not)
        for (let c = 0; c < COLS; c++)
          if (this.quiet[c] > QUIET_GROW && this.sounded[c] && this.count[c] < ROWS && !this.dry && !this.askedMs) {
            st.regrown += this.grow(c, BRICK);
            this.quiet[c] = QUIET_GROW - QUIET_AGAIN;
          }
        // no signal at all: the wall turns to static, a brick a second. It can be walked through, into silence.
        if (this.dry && !this.askedMs) {
          this.dryMs += ms;
          if (this.dryMs > 1500 && Math.floor(this.dryMs / 1000) > this.dryGrown) {
            this.dryGrown = Math.floor(this.dryMs / 1000);
            st.staticGrown += this.crumble();
          }
        }
        if (!this.dry) { this.dryMs = 0; this.dryGrown = 0; }
        if (!this.bricks) {
          st.cleared++;
          this.through = true;
          this.state = THROUGH;
          this.stateMs = 0;
          this.playMs = 0;
          this.emit('vibrate', { ms: [30, 60, 30] });
        }
        break;
      case THROUGH:
        // The wall is down and the radio plays. Nothing goes back up while somebody is listening; left alone
        // (or with nobody at the wheel from the start) next door finds something else and the wall returns.
        this.ballY = this.H + 60;
        if (this.menuOn || set.waits) this.stateMs = 0;
        if (this.stateMs > (this.robot ? 16000 : 90000) && this.idleMs > 16000) {
          this.newWall();
          if (set.wanders) this.retune(1);
        }
        break;
    }
    for (const b of this.bits) {
      b.life -= ms;
      b.vy += (ms * 420) / 1000;
      b.x += (b.vx * ms) / 1000;
      b.y += (b.vy * ms) / 1000;
      if (b.y > this.SET_Y - 1 || b.x < 0 || b.x > W - 1) b.life = 0;
    }
    this.bits = this.bits.filter((b) => b.life > 0);
    this.emit('wall', { counts: Array.from(this.count), through: this.through });
    this.emit('dial', { hiss: this.hiss, whistle: this.whistle });
  }

  takeEffects() {
    const o = this.out;
    this.out = [];
    return o;
  }
}
