// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// The picture: above the wall the air, the wall with the station's name behind it, below it the room, lit only by
// what gets through, and under the room the set: a grille, the dial and a grip. Drawn pixel by pixel into a 32-bit
// buffer (ImageData order: R, G, B, A in memory), in sixteen-bit colour.
import { lagSetting, W, CW, COLS, ROWS, EMPTY, CRACKED, STATIC, THROUGH, PAD_W, BALL_R, M_ROWS, M_STAYS, M_BALL, M_MISS,
  M_ALONE, M_AWAY, M_LAG, MENU_LINE, GLASS_H, NEEDLE_X, PITCH, HINT } from './game.js';
import { glyph } from './font.js';

// 8-bit channels squeezed through 5-6-5
export function rgb(r, g, b) {
  r = Math.min(255, Math.max(0, r | 0)) >> 3; g = Math.min(255, Math.max(0, g | 0)) >> 2; b = Math.min(255, Math.max(0, b | 0)) >> 3;
  return (0xff000000 | (((b << 3) | (b >> 2)) << 16) | (((g << 2) | (g >> 4)) << 8) | ((r << 3) | (r >> 2))) >>> 0;
}
function from565(v) {
  return rgb(((v >> 11) & 31) << 3, ((v >> 5) & 63) << 2, (v & 31) << 3);
}

const INK = {
  brick: [], hot: [], light: [], air: [], room: [], lamp: [], amber: [],
  cream: rgb(255, 244, 214), mortar: from565(0x1041), static0: from565(0x2104), white: rgb(255, 255, 255),
  menuOn: rgb(255, 244, 214), menuOff: rgb(150, 128, 100), menuHot: rgb(255, 170, 60), legend: rgb(92, 78, 62),
  padTop: rgb(255, 250, 235), pad: rgb(214, 196, 160),
  edge: rgb(70, 58, 46), slot: rgb(4, 3, 3), rib: rgb(30, 24, 22), ribDark: rgb(14, 11, 11), dead: rgb(40, 32, 26),
  glassEdge: rgb(46, 38, 30),
};
for (let i = 0; i < 32; i++) {
  INK.brick[i] = rgb(34 + i * 5, 12 + i * 2, 10 + i);
  INK.hot[i] = rgb(225 + i, 190 + i * 2, 110 + i * 4);
  INK.light[i] = rgb(26 + i * 4, 12 + i * 3, 4 + (i * 3) / 2);
  INK.air[i] = rgb(8 + i, 60 + i * 5, 70 + i * 5);
  INK.lamp[i] = rgb(8 + i * 2.4, 6 + i * 1.4, 3 + i * 0.45); // the dial's glass, lit from behind
  INK.amber[i] = rgb(40 + i * 6.9, 26 + i * 4.6, 10 + i * 1.6); // up to the menu's amber
}
for (let i = 0; i < 65; i++) {
  const j = Math.min(i, 63);
  INK.room[i] = j < 24 ? rgb(5 + j * 2, 6 + (j * 3) / 2, 16 + j / 2) : rgb(53 + (j - 24) * 5, 42 + (j - 24) * 4, 28 + (j - 24) * 2);
}
const STATIC_INK = new Uint32Array(32);
for (let v = 0; v < 32; v++) STATIC_INK[v] = from565((v << 11) | (v << 6) | v);
const DITHER = [0, 2, 3, 1];
// with the wall down, the light pools in the middle and falls away to the sides
const POOL = Float64Array.from({ length: COLS }, (_, c) => 0.35 + 0.65 * Math.sin((Math.PI * (c + 0.5)) / COLS));
const BIT_INK = { static: from565(0xc618), hot: INK.hot[31], brick: INK.brick[26] };
export { INK, STATIC_INK };

export class Renderer {
  // vw, vh: the whole buffer; the game's window of W x game.H sits at (ox, oy)
  constructor(vw, vh, game) {
    this.resize(vw, vh, game);
    this.stat = 1;
    this.seed = 12345;
  }

  resize(vw, vh, game) {
    this.vw = vw; this.vh = vh;
    this.ox = Math.floor((vw - W) / 2);
    this.oy = Math.floor((vh - game.H) / 2);
    this.buf = new Uint32Array(vw * vh);
    this.H = game.H;
    const g = game;
    // the sky, dithered two by two so its few steps do not show as stripes
    this.sky = [];
    for (let i = 0; i < g.WALL_Y; i++) {
      const k = (i * 30) / g.WALL_Y;
      this.sky[i] = [0, 1, 2, 3].map((t) => rgb(3 + k / 4 + t * 2, 5 + k / 2 + t, 18 + k + t * 2));
    }
    // the light falls off down the room as it always has, however tall the phone
    const roomH = g.SET_Y - g.WALL_END, k = (34 * roomH) / 147;
    this.fall = new Uint16Array(g.H);
    for (let y = 0; y < g.H; y++) this.fall[y] = y < g.WALL_END ? 255 : Math.floor((255 * k) / (k + (y - g.WALL_END)));
    this.margins(g);
  }

  // the wall carries on to every side, in the dark
  margins(g) {
    const { vw, vh, ox, oy, buf } = this;
    const RH = g.RH;
    const dark = rgb(20, 12, 12), mortar = rgb(6, 6, 10), edge = rgb(34, 28, 30);
    for (let y = 0; y < vh; y++)
      for (let x = 0; x < vw; x++) {
        const gx = x - ox, gy = y - oy;
        if (gx >= 0 && gx < W && gy >= 0 && gy < g.H) continue;
        const row = Math.floor((gy - g.WALL_Y + 900 * RH) / RH);
        const bx = (((gx + (row & 1) * 7) % CW) + CW) % CW, by = (((gy - g.WALL_Y) % RH) + RH) % RH;
        let ink = bx === 0 || by === 0 ? mortar : dark;
        if ((gx === -1 || gx === W) && gy >= -1 && gy <= g.H) ink = edge;
        if ((gy === -1 || gy === g.H) && gx >= -1 && gx <= W) ink = edge;
        buf[y * vw + x] = ink;
      }
  }

  rand() {
    let s = this.seed;
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    this.seed = s;
    return s;
  }

  dot(x, y, ink) {
    x = Math.floor(x); y = Math.floor(y);
    if (x >= 0 && x < W && y >= 0 && y < this.H) this.buf[(y + this.oy) * this.vw + x + this.ox] = ink;
  }

  rect(x, y, w, h, ink, clip = null) {
    for (let yy = Math.max(0, y); yy < y + h; yy++) {
      if (clip && (yy < clip[0] || yy >= clip[1])) continue;
      for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) this.dot(xx, yy, ink);
    }
  }

  // 5 x 7 letters at `scale` (2: 12 pixels a letter, 1: 6); clip: [left, right) in game x
  text(x, y, s, ink, scale = 2, clip = null) {
    for (const ch of s) {
      const rows = glyph(ch);
      if (rows)
        for (let gy = 0; gy < 7; gy++)
          for (let gx = 0; gx < 5; gx++)
            if ((rows[gy] >> (4 - gx)) & 1)
              for (let a = 0; a < scale; a++) for (let b = 0; b < scale; b++) {
                const px = x + scale * gx + a;
                if (!clip || (px >= clip[0] && px < clip[1])) this.dot(px, y + scale * gy + b, ink);
              }
      x += 6 * scale;
    }
  }

  drawMenu(g) {
    const left = ['PLAY', 'NEXT DOOR', 'BALL', 'A MISS COSTS', 'LEFT ALONE', 'AWAY', 'SOUND LAG'];
    const ball = ['SLOW', 'STEADY', 'QUICK'];
    const s = g.settings;
    for (let r = 0; r < M_ROWS; r++) {
      const y = g.MENU_Y + g.MENU_GAP * MENU_LINE[r];
      const v = r === M_STAYS ? (s.wanders ? 'WANDERS' : 'STAYS') : r === M_BALL ? ball[s.ball] :
        r === M_MISS ? String(s.miss) : r === M_ALONE ? (s.waits ? 'WAITS' : 'PLAYS') :
        r === M_AWAY ? (s.away ? 'PLAYS' : 'STOPS') :
        r === M_LAG ? lagLabel(s.lag) : '';
      const ink = r === g.menuRow ? INK.menuOn : INK.menuOff;
      if (r === g.menuRow) this.text(2, y, '>', INK.menuOn);
      this.text(16, y, left[r], ink);
      this.text(238 - 12 * v.length, y, v, ink);
    }
    // PRIVACY: a small plate on the set's top lip, in the paddle's band, empty while the menu is up
    const ly = g.linkY();
    if (ly !== null) {
      const x = Math.floor((W - (6 * LINK.length - 1)) / 2); // 99 to 139: the middle
      this.text(x, ly, LINK, INK.legend, 1);
      this.rect(x - 14, ly + 3, 10, 1, INK.legend);
      this.rect(x + 6 * LINK.length - 1 + 5, ly + 3, 10, 1, INK.legend);
    }
  }

  // what each band lets through, 0 to about 250
  litOf(g) {
    const lit = new Int32Array(COLS + 2);
    for (let c = 0; c < COLS; c++)
      lit[c + 1] = g.through ? Math.floor((40 + g.show[c] * 5) * POOL[c]) : Math.floor(((ROWS - g.count[c]) * g.show[c] * 255) / (ROWS * 31));
    lit[0] = lit[1]; lit[COLS + 1] = lit[COLS];
    return lit;
  }

  // ---- the set: an edge, the grille, the dial and the grip ----
  drawSet(g, lit) {
    const { buf, vw, ox, oy } = this;
    const put = (x, y, ink) => { buf[(oy + y) * vw + ox + x] = ink; };
    for (let x = 0; x < W; x++) put(x, g.SET_Y, INK.edge);
    for (let y = g.SET_Y + 1; y < g.GLASS_Y; y++) for (let x = 0; x < W; x++) put(x, y, INK.ribDark);
    this.drawDial(g); // the dial at the top of the set, out of the thumb's way
    for (let y = g.GLASS_Y + GLASS_H; y < g.GRILLE_Y; y++) for (let x = 0; x < W; x++) put(x, y, INK.ribDark);
    // the grille: a slat for each band, lit by what gets through it, slotted every third line
    for (let y = g.GRILLE_Y; y < g.GRILLE_Y + g.GRILLE_H; y++) {
      const slot = (y - g.GRILLE_Y) % 3 === 2;
      for (let x = 0; x < W; x++) {
        const c = Math.floor(x / CW), xin = x % CW;
        put(x, y, slot || xin < 2 || xin > 12 ? INK.slot : INK.light[Math.min(31, Math.round((lit[c + 1] >> 3) * g.warm))]);
      }
    }
    // the grip: ribbed, under the thumb
    for (let y = g.GRIP_Y; y < g.H; y++) {
      const ink = y === g.GRIP_Y ? INK.ribDark : (y - g.GRIP_Y) % 4 === 0 ? INK.rib : INK.ribDark;
      for (let x = 0; x < W; x++) put(x, y, ink);
    }
    if ((g.menuOn || !g.touched) && g.LEGEND_Y !== null) {
      const legend = 'DRAG  TAP  TURN  HOLD';
      this.text(Math.floor((W - 6 * legend.length) / 2) + 1, g.LEGEND_Y, legend, INK.legend, 1);
    }

  }

  // the dial: a tape of stations sliding under a fixed needle, behind glass lit by one dim lamp
  drawDial(g) {
    const { buf, vw, ox, oy } = this;
    const y0 = g.GLASS_Y, y1 = y0 + GLASS_H;
    const put = (x, y, ink) => { if (x >= 0 && x < W) buf[(oy + y) * vw + ox + x] = ink; };
    const lamp = Math.max(0, Math.min(31, Math.round((6 + 25 * g.lock) * (1 - 0.75 * g.hiss) * g.warm))); // off with the set
    for (let y = y0; y < y1; y++) {
      const fromMid = Math.abs(y - (y0 + y1) / 2) / (GLASS_H / 2);
      const ink = INK.lamp[Math.max(0, Math.round(lamp * (1 - 0.45 * fromMid)))];
      for (let x = 0; x < W; x++) put(x, y, x === 0 || x === W - 1 || y === y0 || y === y1 - 1 ? INK.glassEdge : ink);
    }
    const tape = g.layout();
    if (tape.pos.length) {
      const off = NEEDLE_X - g.needle; // tape x to screen x
      const tickY = y0 + 31;
      // the scale: a small mark every 8 tape pixels, from end to end
      const from = Math.ceil((tape.lo - PITCH) / 8) * 8, to = tape.hi + PITCH;
      for (let t = from; t <= to; t += 8) {
        const x = Math.round(t + off);
        if (x < 1 || x >= W - 1) continue;
        for (let y = tickY + 4; y < tickY + 7; y++) put(x, y, INK.amber[Math.max(2, lamp >> 2)]);
      }
      for (let i = 0; i < tape.pos.length; i++) {
        const x = Math.round(tape.pos[i] + off);
        if (x < -60 || x > W + 60) continue;
        const st = g.stations[i], ok = !!st.ok;
        const tuned = i === g.now && g.hiss < 0.5;
        const ink = !ok ? INK.dead : tuned ? INK.cream : INK.amber[Math.min(31, 8 + lamp)];
        for (let y = tickY; y < tickY + 9; y++) put(x, y, ok ? ink : INK.dead);
        const name = (st.name || '').toUpperCase().slice(0, 16);
        const nx = x - Math.floor((6 * name.length - 1) / 2), ny = y0 + 3 + (i % 3) * 9;
        this.text(nx, ny, name, ink, 1, [1, W - 1]);
      }
    }
    // static on the glass, as much as there is in the sound
    const n = Math.round(g.hiss * 140);
    for (let i = 0; i < n; i++) put(1 + (this.rand() % (W - 2)), y0 + 1 + (this.rand() % (GLASS_H - 2)), STATIC_INK[8 + (this.rand() % 20)]);
    // the needle: fixed, lit as the station locks
    const needle = g.warm < 0.5 ? INK.legend : INK.amber[Math.min(31, 12 + Math.round(19 * g.lock * (1 - g.hiss)))];
    for (let y = y0 + 29; y < y1 - 1; y++) { put(NEEDLE_X, y, needle); if (y < y0 + 31) { put(NEEDLE_X - 1, y, needle); put(NEEDLE_X + 1, y, needle); } }
  }

  // Next door's radio, seen only once the wall is down. It faces you on a station and turns away through static.
  drawRadio(g) {
    const t = g.layout();
    const off = t.pos.length && g.nearest >= 0 ? g.needle - t.pos[g.nearest] : 0;
    const turn = g.dry || g.sound === 'stopped' ? 0 : Math.cos((Math.PI * off) / PITCH);
    const w = Math.round(24 * Math.abs(turn)), h = 16;
    const bottom = g.WALL_END - 1, x = NEEDLE_X - (w >> 1), y = bottom - h + 1;
    const bright = Math.max(0, Math.min(31, Math.round((11 + 20 * g.lock) * (1 - 0.65 * g.hiss))));
    const body = INK.amber[bright];
    if (w < 6) { // edge on
      this.rect(NEEDLE_X - 1, y - 2, 2, h + 4, body);
      return;
    }
    const flip = off > 0;
    const lean = Math.min(2, Math.round((g.show[0] + g.show[1]) / 24));
    this.rect(x + (w >> 1) - 6 + lean, y - 2 - 12, 2, 12, INK.menuOff); // the aerial
    this.rect(x - 2, y - 2, w + 4, h + 4, INK.mortar);
    this.rect(x, y, w, h, body);
    const sw = (w >> 1) - 3;
    this.rect(flip ? x + w - (w >> 1) : x + 3, y + 3, sw, h - 6, INK.legend); // the speaker
    for (let yy = y + 4; yy < y + h - 3; yy += 2) this.rect(flip ? x + w - (w >> 1) : x + 3, yy, sw, 1, INK.mortar);
    const e = Math.max(2, Math.round(h / 3));
    const eye = g.hiss > 0.6 ? INK.mortar : (g.hotNow & 7) ? INK.hot[31] : INK.cream;
    this.rect(flip ? x + 4 : x + w - 4 - e, y + (h >> 1) - (e >> 1), e, e, eye);
  }

  draw(g) {
    const { buf, vw, ox, oy } = this;
    const WY = g.WALL_Y, WE = g.WALL_END, RH = g.RH;
    // the station's name, centred, a letter to a column
    const label = (g.label || '').toUpperCase().trim().slice(0, 16);
    const shown = label.length, first = Math.floor((COLS - shown) / 2);
    const nameTop = WY + Math.floor((ROWS * RH - 14) / 2);
    const lit = this.litOf(g);
    const lm = g.labelMs;
    const labelInk = rgb(150 + lm / 25, 110 + lm / 30, 70 + lm / 40);
    let stat = this.rand() & 0xffff;
    const roomCache = new Map();
    for (let x = 0; x < W; x++) {
      const c = Math.floor(x / CW), xin = x % CW, bright = g.show[c], col = ox + x;
      // the air: how loud each band of next door is
      let spec = g.level[c] > 30 ? 3 + Math.floor((g.level[c] - 30) / 3) : 3;
      if (spec > WY - 4) spec = WY - 4;
      let y = 0;
      for (; y < WY - spec; y++) buf[(oy + y) * vw + col] = this.sky[y][DITHER[(x & 1) | ((y & 1) << 1)]];
      for (let i = 4; y < WY; y++, i++) buf[(oy + y) * vw + col] = INK.air[Math.min(31, i)];
      // the wall, and the name behind it
      let rows = null, gbit = 0;
      const li = c - first;
      if (shown > 0 && li >= 0 && li < shown && xin >= 3 && xin < 13) {
        rows = glyph(label[li]);
        gbit = 4 - ((xin - 3) >> 1);
      }
      for (let r = 0; r < ROWS; r++) {
        const kind = g.wall[r][c], y0 = WY + r * RH;
        let p = (oy + y0) * vw + col;
        if (kind === STATIC) { // pixel by pixel: the noise runs on in drawing order
          for (let yin = 0; yin < RH; yin++, p += vw) {
            stat = (stat * 75 + 74) & 0xffff;
            buf[p] = xin === 0 || yin === 0 ? INK.static0 : STATIC_INK[stat >> 11];
          }
          continue;
        }
        const nameAt = (yin) => {
          const gy = y0 + yin - nameTop;
          return rows && gy >= 0 && gy < 14 && (rows[gy >> 1] >> gbit) & 1;
        };
        if (kind === EMPTY) {
          const ink = INK.light[g.through ? Math.floor((6 + bright * 0.7) * POOL[c]) : Math.floor((bright * 3) / 4)];
          for (let yin = 0; yin < RH; yin++, p += vw) buf[p] = nameAt(yin) ? INK.cream : ink;
          continue;
        }
        if (xin === 0) { // the mortar between columns, one band to a column; a name just tuned shows across it
          for (let yin = 0; yin < RH; yin++, p += vw) buf[p] = lm > 0 && nameAt(yin) ? labelInk : INK.mortar;
          continue;
        }
        const lo = g.loose[r][c];
        const ink = lo > 0 ? INK.hot[lo > 620 ? 31 : Math.floor(lo / 20)] : INK.brick[bright];
        buf[p] = lm > 0 && nameAt(0) ? labelInk : INK.mortar;
        for (let yin = 1; yin < RH; yin++) {
          const q = p + yin * vw;
          buf[q] = lm > 0 && nameAt(yin) ? labelInk : ink; // a station just tuned shows its name through the bricks
        }
        if (kind === CRACKED) {
          const a = xin - 3, k = 2 * (12 - xin), mid = RH >> 1;
          if (a >= 1 && a < RH) buf[p + a * vw] = INK.mortar;
          if (k >= 1 && k < RH) buf[p + k * vw] = INK.mortar;
          if (k + 1 >= 1 && k + 1 < RH) buf[p + (k + 1) * vw] = INK.mortar;
          if (xin > 5 && xin < 10) buf[p + mid * vw] = INK.mortar;
        }
      }
      // the room: lit by what gets through, dithered two by two
      const l = xin < CW / 2
        ? Math.floor((lit[c] * (Math.floor(CW / 2) - xin) + lit[c + 1] * (Math.floor(CW / 2) + xin)) / CW)
        : Math.floor((lit[c + 1] * (CW + Math.floor(CW / 2) - xin) + lit[c + 2] * (xin - Math.floor(CW / 2))) / CW);
      const key = (l << 1) | (x & 1);
      const from = roomCache.get(key);
      if (from !== undefined) {
        for (let yy = WE; yy < g.SET_Y; yy++) buf[(oy + yy) * vw + col] = buf[(oy + yy) * vw + ox + from];
      } else {
        roomCache.set(key, x);
        const de = x & 1 ? 512 : 0, dd = x & 1 ? 256 : 768;
        for (let yy = WE; yy < g.SET_Y; yy++)
          buf[(oy + yy) * vw + col] = INK.room[Math.min(64, (l * this.fall[yy] + (yy & 1 ? dd : de)) >> 10)];
      }
    }
    this.drawSet(g, lit);
    // the constellation: two lines when the sound holds, a cloud when not
    const pts = g.points, np = pts.length;
    const on = g.sound === 'on';
    let dots = on ? 0 : -1; // the set off: an empty sky
    for (let j = 0; j < np && !g.dry && on; j++) {
      if (Number.isNaN(pts[j])) continue;
      this.dot((j * W) / np, Math.round(WY * 0.42 + pts[j] * WY * 0.27), INK.white);
      dots++;
    }
    if (!dots) // no signal: the cloud
      for (let j = 0; j < 50; j++) this.dot(this.rand() % W, Math.round(WY * 0.42 + ((this.rand() % 2000) / 1000 - 1) * WY * 0.3), INK.white);
    if (g.sound === 'stopped') { // silenced in sight: a tap brings it back
      if (Math.floor(performance.now() / 500) % 2 === 0) this.text(NEEDLE_X - 18, Math.round(WY * 0.42) - 7, 'TAP', INK.menuHot);
    } else if (g.hinting && WY >= 20) {
      this.text(Math.floor((W - 6 * HINT.length) / 2) + 1, Math.round(WY * 0.42) - 3, HINT, INK.menuOff, 1);
    }
    if (g.state === THROUGH && !g.menuOn) this.drawRadio(g);
    for (const b of g.bits) {
      const ink = BIT_INK[b.ink] || INK.white;
      this.dot(b.x, b.y, ink);
      this.dot(b.x + 1, b.y, ink);
    }
    if (g.menuOn) {
      this.drawMenu(g);
      return;
    }
    if (g.state !== THROUGH) {
      const px = Math.round(g.padX);
      for (let x = -PAD_W / 2; x <= PAD_W / 2; x++)
        for (let y = 0; y < 5; y++)
          if (!((x === -PAD_W / 2 || x === PAD_W / 2) && (y === 0 || y === 4))) this.dot(px + x, g.PAD_Y + y, y === 0 ? INK.padTop : INK.pad);
      // the ball and its trail stay in the room: past the paddle's band they are gone
      const keep = (yy) => yy < g.SET_Y;
      for (let i = 4; i >= 1; i--) {
        const ink = rgb(150 - i * 24, 120 - i * 20, 70 - i * 10);
        if (keep(g.trail[i][1])) {
          this.dot(g.trail[i][0], g.trail[i][1], ink);
          this.dot(g.trail[i][0] + 1, g.trail[i][1], ink);
        }
      }
      const bx = Math.floor(g.ballX), by = Math.floor(g.ballY);
      for (let x = -BALL_R; x <= BALL_R; x++)
        for (let y = -BALL_R; y <= BALL_R; y++)
          if (x * x + y * y <= BALL_R * BALL_R + 1 && keep(by + y)) this.dot(bx + x, by + y, INK.white);
    }
  }
}

export const LINK = 'PRIVACY';

// SOUND LAG in the menu: AUTO, AUTO+30MS, 0.2 S, NONE (nine letters at most, clear of the row's name)
export function lagLabel(v) {
  const { auto, ms } = lagSetting(v);
  if (auto) return ms ? `AUTO${ms > 0 ? '+' : '-'}${Math.abs(ms)}MS` : 'AUTO';
  return ms ? `0.${ms / 100} S` : 'NONE';
}
