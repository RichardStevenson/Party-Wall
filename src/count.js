// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Counting visits: Cloudflare Web Analytics, which keeps nothing on the phone (no cookies, no storage) and follows
// no one from visit to visit. It is loaded only where the player has not said no. The switch is on privacy.html,
// kept with the game's settings as `counted`: true (yes), false (no), or unset, when the browser decides: no if it
// asks sites not to track it (Global Privacy Control, Do Not Track), else yes. Never on a test machine.

export const BEACON = 'https://static.cloudflareinsights.com/beacon.min.js';
export const TOKEN = 'eb9ff508ede549439115687d4ec6df3e'; // the site's Web Analytics token (public: it names the site, nothing more)

// whether the browser asks sites not to track it
export function notTracked(nav = globalThis.navigator) {
  return !!nav && (nav.globalPrivacyControl === true || nav.doNotTrack === '1' || nav.doNotTrack === 'yes');
}

// whether this visit may be counted
export function mayCount({ counted } = {}, nav = globalThis.navigator, loc = globalThis.location) {
  if (!TOKEN || counted === false || (counted !== true && notTracked(nav))) return false;
  if (globalThis.partyWallCountTest === true) return true; // a browser test of the counting itself (never sent)
  if (nav && nav.webdriver) return false; // a test, not a visit
  if (!loc || loc.protocol !== 'https:') return false; // only the real site
  return true;
}

// Saying no takes effect at once: the counter may already be loaded, so anything it would send from then on is
// dropped on the way out. Saying yes again lets it through, or loads it.
const TO = 'cloudflareinsights.com';
let added = false, stopped = false, guarded = false;
export function guard(w = globalThis) {
  if (guarded || !w) return;
  guarded = true;
  const toCounter = (url) => stopped && String(url && url.url ? url.url : url).includes(TO);
  const nav = w.navigator;
  if (nav && nav.sendBeacon) { const send = nav.sendBeacon.bind(nav); nav.sendBeacon = (url, data) => (toCounter(url) ? true : send(url, data)); }
  if (w.fetch) { const f = w.fetch.bind(w); w.fetch = (url, opts) => (toCounter(url) ? Promise.resolve(new w.Response(null, { status: 204 })) : f(url, opts)); }
  const X = w.XMLHttpRequest && w.XMLHttpRequest.prototype;
  if (X) {
    const open = X.open, send = X.send;
    X.open = function (m, url, ...rest) { this.toCounter = String(url).includes(TO); return open.call(this, m, url, ...rest); };
    X.send = function (body) { if (this.toCounter && stopped) return undefined; return send.call(this, body); };
  }
}

// the menu's VISITS, as it changes: no stops what is sent at once; yes starts it again
export function setCounted(settings, doc = globalThis.document, nav = globalThis.navigator, loc = globalThis.location) {
  stopped = !mayCount(settings, nav, loc);
  if (!stopped) count(settings, doc, nav, loc);
  return !stopped;
}

export function sending() {
  return added && !stopped;
}

// load the counter, once, if allowed
export function count(settings, doc = globalThis.document, nav = globalThis.navigator, loc = globalThis.location, w = globalThis) {
  if (added || !doc || !mayCount(settings, nav, loc)) return false;
  added = true;
  stopped = false;
  guard(w);
  const s = doc.createElement('script');
  s.defer = true;
  s.src = BEACON;
  s.setAttribute('data-cf-beacon', JSON.stringify({ token: TOKEN, spa: false }));
  doc.body.appendChild(s);
  return true;
}
