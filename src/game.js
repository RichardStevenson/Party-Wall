// PARTY WALL: the rules. Next door's radio is on, and there is a wall in the way.
//
// Every column of bricks is one band of the sound. The broadcast loosens bricks (an onset in a band loosens the
// lowest brick of its column for 1.6 s, and the ball goes straight through a loose brick); any other brick is stone,
// cracks at the first hit and breaks at the second. A band left silent for eight seconds grows a brick back. A
// break in reception turns a brick to static, which crumbles at a touch. When the wall is down it is a radio.
//
// This module is pure: no DOM, no audio. It takes reports of what was heard and the player's input, and leaves
// effects (sounds, retunes, the wall's shape) in `out` for the page to carry out.
import { COLS, ROWS } from './dsp.js';

export { COLS, ROWS };
export const W = 240;
export const CW = 15;
export const RH = 9;
export const BALL_R = 3;
export const PAD_W = 46;
export const EMPTY = 0, BRICK = 1, CRACKED = 2, STATIC = 3;
export const BUILD = 0, SERVE = 1, PLAY = 2, THROUGH = 3;
export const M_PLAY = 0, M_STATION = 1, M_STAYS = 2, M_BALL = 3, M_MISS = 4, M_ALONE = 5, M_ROWS = 6;
export const MENU_LINE = [0, 1, 3, 4, 5, 6]; // the menu's rows; the station's name has line 2 to itself
export const DETENT = 14; // logical pixels of drag that make one turn of a wheel

const LOOSE_MS = 1600, REST_MS = 900;
const QUIET_GROW = 8000, QUIET_AGAIN = 4000;
const PACE = [78, 100, 126];

export function rng32(seed = 2463534242) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s;
  };
}

export const DEFAULT_SETTINGS = { wanders: false, ball: 1, miss: 1, waits: false };

export class Game {
  constructor({ height = 300, seed = 2463534242, settings = {}, menu = true, robotOnly = false } = {}) {
    this.dice = rng32(seed);
    this.H = 0;
    this.resize(height);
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
    this.ballX = W / 2; this.ballY = this.PAD_Y - BALL_R - 1; this.ballVx = 0; this.ballVy = 0;
    this.through = false;
    this.stateMs = 0; this.idleMs = 0; this.playMs = 0; this.buildN = 0;
    this.robot = true;
    this.robotOnly = robotOnly;
    this.robotLean = 0;
    this.wheelAcc = 0;
    this.label = '';
    this.labelMs = 0;
    this.askedMs = 0;
    this.dry = false; this.dryMs = 0; this.dryGrown = 0;
    this.stations = []; // [{ name, ok }]
    this.now = -1; // the station playing, as an index into stations
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    if (robotOnly) this.settings.wanders = true;
    this.menuOn = menu && !robotOnly;
    this.menuRow = M_PLAY; this.menuEdit = false; this.menuMs = 0; this.pick = -1; this.pickMs = 0;
    this.stats = { broken: 0, pierced: 0, stone: 0, staticHit: 0, regrown: 0, staticGrown: 0, missed: 0, cleared: 0,
      paddle: 0, retunes: 0, loosened: 0, picks: 0, menus: 0 };
    this.newWall();
  }

  resize(height) {
    const H = Math.max(240, Math.min(420, Math.round(height)));
    if (H === this.H) return;
    const dy = this.H ? H - this.H : 0;
    this.H = H;
    this.WALL_Y = 30 + Math.round((H - 240) / 16); // the air above the wall: taller on a tall screen
    this.WALL_END = this.WALL_Y + ROWS * RH;
    this.PAD_Y = H - 14 - Math.round((H - 240) / 6); // and room under the paddle for a thumb
    this.MENU_Y = this.WALL_END + Math.max(11, Math.round((H - this.WALL_END - 140) / 2.4));
    if (dy && this.ballY !== undefined) this.ballY = Math.min(this.ballY, this.PAD_Y - BALL_R - 1);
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
    return ((165 + ((ROWS * COLS - this.bricks) * 75) / (ROWS * COLS)) * PACE[this.settings.ball]) / 100;
  }

  launch() {
    const v = this.speed();
    this.ballVx = (this.dice() % 2 ? 1 : -1) * v * 0.45;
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
    const kind = this.wall[r][c], x = c * CW + CW / 2, y = this.WALL_Y + r * RH + RH / 2;
    const s = this.stats;
    if (kind === STATIC) {
      this.wall[r][c] = EMPTY;
      s.staticHit++;
      this.emit('burst', { cols: [c], amount: 1 });
      this.spray(x, y, 'static', 5);
      this.recount();
      return false;
    }
    if (this.loose[r][c] > 0) { // loose: straight through
      this.wall[r][c] = EMPTY;
      this.loose[r][c] = 0;
      s.broken++; s.pierced++;
      this.emit('burst', { cols: [c], amount: 1 });
      this.emit('vibrate', { ms: 12 });
      this.spray(x, y, 'hot', 7);
      this.recount();
      return false;
    }
    s.stone++;
    if (kind === CRACKED) {
      this.wall[r][c] = EMPTY;
      s.broken++;
      this.emit('burst', { cols: [c], amount: 1 });
      this.emit('vibrate', { ms: 8 });
      this.spray(x, y, 'brick', 5);
      this.recount();
    } else {
      this.wall[r][c] = CRACKED;
      this.emit('strike', { hz: 150, amp: 1300, fall: 7 }); // stone: a dull knock
    }
    return true;
  }

  brickAt(x, y) {
    if (y < this.WALL_Y || y >= this.WALL_END || x < 0 || x >= W) return null;
    const r = Math.floor((y - this.WALL_Y) / RH), c = Math.floor(x / CW);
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

  moveBall(ms) {
    let dx = (this.ballVx * ms) / 1000, dy = (this.ballVy * ms) / 1000;
    const far = Math.max(Math.abs(dx), Math.abs(dy));
    const steps = Math.floor(far / 2) + 1;
    for (let s = 0; s < steps; s++) {
      this.ballX += dx / steps;
      let x = Math.floor(this.ballX), y = Math.floor(this.ballY);
      let lead = x + (this.ballVx > 0 ? BALL_R : -BALL_R), hit;
      if (lead < 0 || lead >= W) {
        this.ballVx = -this.ballVx; dx = -dx; this.ballX += (2 * dx) / steps;
      } else if ((hit = this.brickAt(lead, y)) && this.meet(hit[0], hit[1])) {
        this.ballVx = -this.ballVx; dx = -dx; this.ballX += dx / steps;
      }
      this.ballY += dy / steps;
      x = Math.floor(this.ballX); y = Math.floor(this.ballY);
      lead = y + (this.ballVy > 0 ? BALL_R : -BALL_R);
      if (lead < this.WALL_Y) {
        this.ballVy = -this.ballVy; dy = -dy; this.ballY += (2 * dy) / steps;
      } else if ((hit = this.brickAt(x, lead)) && this.meet(hit[0], hit[1])) {
        this.ballVy = -this.ballVy; dy = -dy; this.ballY += dy / steps;
      } else if (this.ballVy > 0 && lead >= this.PAD_Y && lead < this.PAD_Y + 8 &&
                 x >= this.padX - PAD_W / 2 - 3 && x <= this.padX + PAD_W / 2 + 3) {
        const v = this.speed(), off = x - this.padX, limit = v * 0.88;
        this.ballVx = (off * v * 2) / PAD_W + this.ballVx / 6;
        if (this.ballVx > limit) this.ballVx = limit;
        if (this.ballVx < -limit) this.ballVx = -limit;
        this.ballVy = -Math.sqrt(v * v - this.ballVx * this.ballVx);
        this.ballY = this.PAD_Y - BALL_R - 1;
        this.stats.paddle++;
        this.emit('strike', { hz: 96, amp: 1500, fall: 9 }); // a knock on the wall: the bass next door answers
        this.emit('burst', { cols: [0, 1, 2], amount: 3000 / 4096 });
        this.robotLean = (this.dice() % 31) - 15;
        return;
      } else if (y > this.H + 6) {
        this.loseBall();
        return;
      }
    }
  }

  // ---- stations ----

  retune(step) {
    this.stats.retunes++;
    this.askedMs = 3000;
    this.emit('retune', { step });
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
    this.label = (name || '').toUpperCase().slice(0, 16);
    this.labelMs = 2500;
    this.sounded.fill(0);
    this.quiet.fill(0);
  }

  // a break in reception (the stream stalled): a brick to static, unless a retune is under way
  gap() {
    if (this.askedMs <= 0) this.stats.staticGrown += this.crumble();
  }

  setDry(dry) {
    this.dry = !!dry;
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

  listOk(i) { return !!(this.stations[i] && this.stations[i].ok); }

  pickStep(d) {
    const n = this.stations.length;
    if (!n) return;
    if (this.pick < 0) this.pick = this.now < 0 ? 0 : this.now;
    for (let i = 0; i < n; i++) {
      this.pick = (this.pick + (d < 0 ? n - 1 : 1)) % n;
      if (this.listOk(this.pick)) { this.pickMs = 600; break; }
    }
  }

  menuSelect(row) {
    const s = this.settings;
    switch (row) {
      case M_PLAY: this.menuOn = false; this.menuEdit = false; return;
      case M_STATION:
        this.menuEdit = !this.menuEdit && this.stations.length > 0;
        if (this.menuEdit) this.pick = this.now < 0 ? 0 : this.now;
        else if (this.pickMs) { this.pickMs = 0; this.choose(this.pick); }
        return;
      case M_STAYS: s.wanders = !s.wanders; break;
      case M_BALL: s.ball = (s.ball + 1) % 3; break;
      case M_MISS: s.miss = s.miss === 0 ? 1 : s.miss === 1 ? 3 : 0; break;
      default: s.waits = !s.waits; break;
    }
    this.emit('settings', { settings: { ...s } });
  }

  // which menu row a point in the game's own pixels falls on (-1 for none); the station's line counts as STATION
  menuRowAt(x, y) {
    const line = Math.floor((y - this.MENU_Y + 4) / 19);
    if (line < 0 || line > 6) return -1;
    if (line === 2) return M_STATION;
    return MENU_LINE.indexOf(line);
  }

  menuInput(inp) {
    if (inp.tap) {
      const row = this.menuRowAt(inp.tap.x, inp.tap.y);
      if (row === M_STATION) {
        this.menuRow = M_STATION;
        this.menuEdit = false;
        this.pickStep(inp.tap.x < W / 3 ? -1 : 1); // the left of the line goes back, the rest on
      } else if (row >= 0) {
        this.menuRow = row;
        this.menuSelect(row);
      }
    }
    if (inp.select) this.menuSelect(this.menuRow);
    if (inp.rows) {
      if (this.menuEdit) this.pickStep(inp.rows);
      else this.menuRow = Math.max(0, Math.min(M_ROWS - 1, this.menuRow + inp.rows));
    }
  }

  openMenu() {
    if (this.menuOn || this.robotOnly) return;
    this.menuOn = true; this.menuRow = M_PLAY; this.menuEdit = false; this.menuMs = 0;
    this.stats.menus++;
  }

  // ---- a step of the game: ms since the last, and the player's input ----
  // input: { dx: paddle pixels, rows: menu steps, select, skip: +1/-1, home, tap: {x, y} }
  step(ms, inp = {}) {
    ms = Math.max(0, Math.min(120, ms));
    const st = this.stats, set = this.settings;
    // an onset, as it is heard: the lowest standing brick of that band's column comes loose for a moment
    const fresh = this.heardFresh;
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
    this.askedMs = Math.max(0, this.askedMs - ms);
    this.menuMs += ms;
    if (this.pickMs) {
      this.pickMs = Math.max(0, this.pickMs - ms);
      if (!this.pickMs) this.choose(this.pick); // the choice has rested on a name: next door tunes to it
    }
    if (this.menuOn && this.menuMs > 30000 && !set.waits) { this.menuOn = false; this.menuEdit = false; }

    const touched = !this.robotOnly && (inp.dx || inp.rows || inp.select || inp.skip || inp.home || inp.tap);
    if (touched) { this.idleMs = 0; this.robot = false; this.menuMs = 0; }
    if (!this.robotOnly) {
      let select = !!inp.select || (!!inp.tap && !this.menuOn);
      if (!this.menuOn && inp.home) { this.openMenu(); select = false; }
      else if (this.menuOn) { this.menuInput(inp); select = false; }
      else if (this.state === THROUGH) {
        // the wall is down: this is a radio, and a drag is its tuning wheel. A tap puts a wall back.
        this.wheelAcc += inp.dx || 0;
        if (Math.abs(this.wheelAcc) >= 2 * DETENT && this.askedMs < 2400) {
          this.retune(this.wheelAcc > 0 ? 1 : -1);
          this.wheelAcc = 0;
        }
        if (select) this.newWall();
      } else {
        this.wheelAcc = 0;
        this.padWant += inp.dx || 0;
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
        if (this.state === SERVE && this.menuOn) this.stateMs = 0;
        if (this.state === SERVE && this.stateMs > (this.robot ? 900 : 2500)) this.launch();
        break;
      case PLAY:
        if (this.menuOn) break; // the menu is open: the game waits
        this.playMs += ms;
        this.moveBall(ms);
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
      if (b.y > this.H - 1 || b.x < 0 || b.x > W - 1) b.life = 0;
    }
    this.bits = this.bits.filter((b) => b.life > 0);
    this.emit('wall', { counts: Array.from(this.count), through: this.through });
  }

  takeEffects() {
    const o = this.out;
    this.out = [];
    return o;
  }
}
