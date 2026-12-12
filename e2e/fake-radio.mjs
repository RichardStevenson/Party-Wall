// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// A radio station for the tests: an MP3 sent round and round at the speed it plays, with the headers a page needs
// to hear it, and faults to order. The path says how it behaves:
//   /ok              plays for ever
//   /cut/S           plays S seconds, then the connection is torn down (a phone changing networks)
//   /stall/S         plays S seconds, then sends nothing and keeps the connection open (a dead spot)
//   /end/S           plays S seconds, then ends the response cleanly (the server hangs up)
//   /flaky/N/S       the first N connections are cut after S seconds; after that it plays for ever
//   /slow/S          sends nothing for S seconds, then plays (a slow start)
//   /404             not there
//   /ready           an empty answer, to say the server is up
//   /nocors          plays, but without the cross-origin header
//   node e2e/fake-radio.mjs [PORT]
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

// the MP3, cut to whole frames so that going round again does not trip the decoder
const MP3 = (() => {
  const raw = readFileSync(new URL('./fixtures/station.mp3', import.meta.url));
  let at = 0, end = 0;
  while (at + 4 <= raw.length && raw[at] === 0xff && (raw[at + 1] & 0xe0) === 0xe0) {
    const kbps = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][raw[at + 2] >> 4];
    const hz = [44100, 48000, 32000][(raw[at + 2] >> 2) & 3];
    const size = Math.floor((144000 * kbps) / hz) + ((raw[at + 2] >> 1) & 1);
    if (!size || at + size > raw.length) break;
    at += size; end = at;
  }
  if (!end) throw new Error('station.mp3: no MPEG frames at its start');
  return raw.subarray(0, end);
})();
const RATE = 16000; // 128 kbit/s
const BURST = 65536; // as a real server does (Icecast's default burst): four seconds at once, so the player can start

export function fakeRadio(port = 4180) {
  const seen = new Map(); // path -> connections
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    const n = (seen.get(path) || 0) + 1;
    seen.set(path, n);
    const [, kind, a, b] = path.split('/');
    const head = { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-cache', 'icy-br': '128' };
    if (kind !== 'nocors') head['Access-Control-Allow-Origin'] = '*';
    if (req.method === 'OPTIONS') { res.writeHead(204, head); res.end(); return; }
    if (kind === 'ready') { res.writeHead(200, head); res.end(); return; } // for the test runner
    if (kind === '404') { res.writeHead(404, head); res.end(); return; }
    let limit = Infinity, after = 'none', wait = 0;
    if (kind === 'cut' || kind === 'stall' || kind === 'end') { limit = Number(a); after = kind; }
    if (kind === 'flaky' && n <= Number(a)) { limit = Number(b); after = 'cut'; }
    if (kind === 'slow') wait = Number(a);
    res.writeHead(200, head);
    let at = 0, sent = 0, timer = null;
    const t0 = Date.now() + wait * 1000;
    const send = (bytes) => {
      while (bytes > 0) {
        const k = Math.min(bytes, MP3.length - at);
        res.write(MP3.subarray(at, at + k));
        at = (at + k) % MP3.length;
        bytes -= k; sent += k;
      }
    };
    const tick = () => {
      const t = (Date.now() - t0) / 1000;
      if (t < 0) return;
      if (t >= limit) {
        clearInterval(timer);
        if (after === 'cut') req.socket.destroy();
        else if (after === 'end') res.end();
        return; // stall: say nothing more
      }
      const due = BURST + Math.floor(t * RATE);
      if (due > sent) send(due - sent);
    };
    timer = setInterval(tick, 50);
    tick();
    req.on('close', () => clearInterval(timer));
  });
  server.connections = (path) => seen.get(path) || 0;
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] || 4180);
  fakeRadio(port).then(() => console.log(`fake radio on http://localhost:${port}`));
}
