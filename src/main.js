// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
import { lagSetting, Game, W, DEFAULT_SETTINGS } from './game.js';
import { Renderer } from './render.js';
import { Input } from './input.js';
import { NextDoor } from './audio.js';
import { stationList, nextStation } from './stations.js';
import { LagFollower, AudioClock, FrameTime } from './lag.js';
import { count, notTracked, setCounted } from './count.js';

const KEY = 'party-wall';
const DEAD_MS = 90000; // a station that would not play is passed over this long
function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
}
function save(patch) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch })); } catch (e) { /* private mode */ }
}

const params = new URLSearchParams(location.search);
const kept = load();
const canvas = document.getElementById('screen');
const view = canvas.getContext('2d');
const live = params.get('live') !== '0';
const game = new Game({
  height: 300,
  seed: (Math.random() * 2 ** 32) >>> 0,
  settings: { ...DEFAULT_SETTINGS, ...(kept.settings || {}) },
  menu: params.get('menu') !== '0',
  sound: 'off', // until the first touch
});
game.stations = stationList({ live });

// where next door starts: where it was last time, or somewhere in London (or the machine, with no network)
function firstStation() {
  const list = game.stations;
  const at = list.findIndex((s) => s.name === kept.station);
  if (at >= 0) return at;
  if (!live || navigator.onLine === false) return list.findIndex((s) => s.machine === 0);
  const london = list.filter((s) => s.where === 'london');
  return Math.floor(Math.random() * london.length);
}
let failTimer = 0;
const door = new NextDoor({
  workletUrl: new URL('./worklet.js', import.meta.url).href,
  onHear: (m) => hear(m),
  onTuned: (i) => {
    game.tuned(i, game.stations[i].name);
    save({ station: game.stations[i].name });
    media(i);
  },
  onGap: () => game.gap(),
  onDry: (d) => game.setDry(d),
  onFail: (i) => {
    // it would not come through: its mark on the dial goes dark for a while, and the dial slides on to the next
    const st = game.stations[i];
    st.ok = false;
    game.lost();
    clearTimeout(st.revive);
    st.revive = setTimeout(() => { st.ok = true; }, DEAD_MS); // stations come back: try it again later
    game.setDry(true);
    clearTimeout(failTimer);
    failTimer = setTimeout(() => {
      if (!game.dialHeld) game.dialTo(nextStation(game.stations, i, 1));
    }, 2500);
  },
});

function tuneTo(i) {
  if (i < 0 || !door.ctx) return;
  clearTimeout(failTimer);
  game.label = '';
  door.tune(i, game.stations[i]);
}

// the lock screen shows who is next door, and its buttons turn the dial
function media(i) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: game.stations[i].name, artist: 'PARTY WALL',
      artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] });
  } catch (e) { /* not offered */ }
}
if ('mediaSession' in navigator) {
  const on = (what, f) => { try { navigator.mediaSession.setActionHandler(what, f); } catch (e) { /* not offered */ } };
  on('nexttrack', () => game.retune(1));
  on('previoustrack', () => game.retune(-1));
  on('pause', () => { if (door.ctx) door.ctx.suspend().catch(() => {}); navigator.mediaSession.playbackState = 'paused'; });
  on('play', () => { if (door.ctx) door.ctx.resume().catch(() => {}); navigator.mediaSession.playbackState = 'playing'; });
}

// ---- the screen: 240 pixels across, as tall as the phone, kept clear of what the phone keeps for itself ----
const probe = document.createElement('div');
probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;' +
  'padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
document.body.appendChild(probe);
let scale = 1, vw = W, vh = 300, renderer, image;
function layout() {
  const iw = window.innerWidth, ih = window.innerHeight;
  const cs = getComputedStyle(probe);
  const insetTop = parseFloat(cs.paddingTop) || 0, insetBottom = parseFloat(cs.paddingBottom) || 0;
  const s0 = iw / W;
  game.resize((W * ih) / iw, { top: insetTop / s0, bottom: insetBottom / s0 });
  scale = Math.min(iw / W, ih / game.H);
  vw = Math.ceil(iw / scale);
  vh = Math.ceil(ih / scale);
  canvas.width = vw;
  canvas.height = vh;
  canvas.style.width = `${vw * scale}px`;
  canvas.style.height = `${vh * scale}px`;
  if (renderer) renderer.resize(vw, vh, game);
  else renderer = new Renderer(vw, vh, game);
  image = new ImageData(new Uint8ClampedArray(renderer.buf.buffer), vw, vh);
}
layout();
window.addEventListener('resize', layout);
window.addEventListener('orientationchange', () => setTimeout(layout, 200));

const toGame = (cx, cy) => {
  const r = canvas.getBoundingClientRect();
  return { x: (cx - r.left) / scale - renderer.ox, y: (cy - r.top) / scale - renderer.oy };
};
const input = new Input(canvas, {
  toGame,
  scale: () => scale,
  zoneAt: (y) => (game.onGlass(y) ? 'dial' : 'play'),
  onFirst: () => {
    // the first touch: next door's radio comes on (the sound itself is allowed as the finger lifts: see kick)
    door.unlock();
    unlockedAt = performance.now();
    tuneTo(firstStation());
    wake();
  },
  onGesture: () => door.kick(),
});

let lock = null;
async function wake() {
  try {
    if ('wakeLock' in navigator && !lock && document.visibilityState === 'visible') {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    }
  } catch (e) { /* refused */ }
}
// out of sight, next door goes quiet unless the menu says AWAY: PLAYS
document.addEventListener('visibilitychange', () => {
  if (!door.ctx) return;
  if (document.visibilityState === 'hidden') { if (!game.settings.away) door.sleep(); }
  else { door.wakeUp(); wake(); }
});

// The stations either side of the needle: their servers are greeted before they are asked for, so a stream
// starts without waiting for the network's handshake.
const greeted = new Map();
function greet(i) {
  const st = game.stations[i];
  if (!st || !st.url) return;
  const origin = new URL(st.url).origin, now = performance.now();
  if (now - (greeted.get(origin) || -1e9) < 8000) return;
  greeted.set(origin, now);
  const link = document.createElement('link');
  link.rel = 'preconnect'; link.href = origin; link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
  setTimeout(() => link.remove(), 10000);
}
let lastNear = -1;

// a knock that must be heard: after `delay` ms, or as soon as the sound is ready (the first touch starts it)
function knock(f, delay, tries = 0) {
  setTimeout(() => {
    if (door.ready && door.ctx.state === 'running') {
      door.send({ type: 'strike', hz: f.hz, amp: f.amp, fall: f.fall });
      if (f.again) knock({ ...f, again: 0 }, f.again); // and again, a beat after the first was heard
    } else if (tries < 60) knock(f, 50, tries + 1);
  }, delay);
}

let lastWall = '', lastDial = '';
function carryOut(effects) {
  for (const f of effects) {
    switch (f.type) {
      case 'wall': {
        const k = f.counts.join(',') + f.through;
        if (k !== lastWall) { lastWall = k; door.send({ type: 'wall', counts: f.counts, through: f.through }); }
        break;
      }
      case 'dial': {
        // static until the station is really playing: a slow stream sounds like tuning, not a fault
        const hiss = door.tuning ? 1 : f.hiss;
        door.hiss = hiss;
        const k = `${hiss.toFixed(3)} ${Math.round(f.whistle)}`;
        if (k !== lastDial && door.ready) { lastDial = k; door.send({ type: 'dial', hiss, whistle: f.whistle }); }
        if (door.ctx && game.nearest !== lastNear && game.nearest >= 0) {
          lastNear = game.nearest;
          for (const i of [game.nearest - 1, game.nearest, game.nearest + 1]) greet(i);
        }
        break;
      }
      case 'strike':
        if (f.sure) knock(f, 0); // must be heard: waits for the sound to be ready
        else if (door.ready) door.send(timed(f));
        break;
      case 'burst': if (door.ready) door.send(timed(f)); break;
      case 'choose': if (door.ctx) tuneTo(f.index); break;
      case 'settings': save({ settings: f.settings }); setCounted(f.settings); break;
      case 'privacy': location.href = 'privacy.html'; break;
      case 'vibrate': try { if (navigator.vibrate) navigator.vibrate(f.ms); } catch (e) { /* not here */ } break;
    }
  }
}

let last = performance.now();
// is the set on? Only our own silences can be known: none yet, or the browser has stopped it while in sight
let unlockedAt = 0;
function soundState() {
  if (!door.ctx) return 'off';
  if (door.ctx.state === 'running' || document.visibilityState === 'hidden' || door.asleep) return 'on';
  return performance.now() - unlockedAt < 800 ? 'on' : 'stopped'; // the first touch's lift is about to start it
}

// How late the sound reaches the ears: the browser's own word (a Bluetooth speaker adds a fifth of a second or more),
// AUTO with something added from the menu, or the menu's figure alone. Hit sounds are sent ahead and played on the
// sample that is heard as the ball lands; what the music does to the wall is shown as it is heard. The browser's word
// jitters, drifts and jumps (another speaker): it is followed smoothly (src/lag.js).
function lagSeen() {
  const c = door.ctx;
  return c ? 1000 * ((c.outputLatency || 0) + (c.baseLatency || 0)) : 0;
}
const clock = new AudioClock(); // which sample is heard when
const shown = new FrameTime(); // how long a drawn frame takes to be seen
const follow = new LagFollower(0);
let lagNow = 0; // the lag in use (ms)
let extra = 0; // how much later than the browser's word the music is shown: the menu, and the follower's gliding
let knockExtra = 0; // and the knocks: the menu only, so each lands where the browser says it will be heard
let drawnAt = 0; // the time of the frame being drawn
function lagMs() {
  return Math.round(lagNow);
}
// a sound sent ahead of its touch (`early` ms ahead): to be played so that it is heard as the touch is seen. The touch
// falls somewhere in a frame and is seen when the next is drawn, half a frame later on average; and a sound before
// its sight is noticed far sooner than one after it (broadcasters' tests: 45 ms early against 125 ms late), so where
// in doubt the sound is put later, not earlier.
function timed(f) {
  if (typeof f.early !== 'number' || !clock.ready) return f;
  return { ...f, at: clock.playAt(drawnAt + f.early + shown.shown + shown.ms / 2, knockExtra) };
}
const heard = []; // what the wall heard, waiting until it is heard in the room
function hear(m) {
  heard.push({ at: performance.now(), m });
}
// when a report from the wall should be shown: as what it heard comes out, less the time a frame takes to be seen
function showAt(h) {
  if (typeof h.m.heard === 'number' && clock.ready) return clock.heardAt(h.m.heard, extra) - shown.shown;
  return h.at + lagNow;
}
function catchUp(now) {
  while (heard.length && now >= showAt(heard[0])) game.hear(heard.shift().m);
  if (heard.length > 200) heard.splice(0, heard.length - 200);
}

function timing(now, ms) {
  const c = door.ctx, running = c && c.state === 'running';
  shown.see(ms);
  if (running) {
    let ts = null;
    try { if (c.getOutputTimestamp) ts = c.getOutputTimestamp(); } catch (e) { /* not here */ }
    clock.see(c.currentTime, now, ts, lagSeen());
  }
  const seen = clock.ready ? clock.lag : lagSeen();
  const set = lagSetting(game.settings.lag);
  if (!follow.started && running) follow.begin(seen); // the sound has just come on
  if (set.auto) lagNow = follow.step(seen, ms / 1000) + set.ms;
  else lagNow = follow.step(seen, ms / 1000, set.ms);
  extra = lagNow - seen;
  knockExtra = set.auto ? set.ms : set.ms - seen;
  game.setLag(lagMs(), 2 * shown.ms + 10); // enough to send each knock before its sample is made
}

function frame(now) {
  const ms = now - last;
  last = now;
  game.setSound(soundState());
  drawnAt = now;
  timing(now, ms);
  catchUp(now);
  game.step(ms, input.take(Math.min(ms, 120)));
  carryOut(game.takeEffects());
  renderer.draw(game);
  view.putImageData(image, 0, 0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// visits are counted, unless the player or the browser says not (see privacy.html)
game.notTracked = notTracked();
count(game.settings);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// for the tests: a window onto the game
window.partyWall = { game, door, input, toGame, lagMs, lagSeen, follow, heard, clock, shown, get renderer() { return renderer; },
  layout: Object.assign(layout, { ox: () => renderer.ox, oy: () => renderer.oy }) };
