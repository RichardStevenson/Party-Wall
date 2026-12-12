// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Counting visits: only where the player has not said no.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayCount, TOKEN } from '../src/count.js';

const site = { protocol: 'https:' };
const phone = {};

test('a visit is counted only with a token, on the real site, and where no one has said no', { skip: !TOKEN && 'no token yet' }, () => {
  assert.equal(mayCount({}, phone, site), true);
  assert.equal(mayCount({ counted: true }, phone, site), true);
  assert.equal(mayCount({ counted: false }, phone, site), false, 'the menu says no');
  assert.equal(mayCount({}, { globalPrivacyControl: true }, site), false, 'the browser says no');
  assert.equal(mayCount({}, { doNotTrack: '1' }, site), false);
  assert.equal(mayCount({ counted: true }, { globalPrivacyControl: true }, site), true, 'unless the player says yes on the page');
  assert.equal(mayCount({ counted: false }, phone, site), false);
  assert.equal(mayCount({}, { webdriver: true }, site), false, 'a test machine');
  assert.equal(mayCount({}, phone, { protocol: 'http:' }), false, 'not the real site');
});

test('with no token, nothing is ever counted', () => {
  if (TOKEN) return;
  assert.equal(mayCount({}, phone, site), false);
});

test('saying no stops what is sent at once, even with the counter loaded; yes lets it through again', async () => {
  const { guard, setCounted, count, sending } = await import('../src/count.js');
  const sent = [];
  const w = {
    navigator: { sendBeacon: (url) => { sent.push(String(url)); return true; } },
    fetch: (url) => { sent.push(String(url)); return Promise.resolve({ status: 200 }); },
    Response: class { constructor(b, o) { this.status = o.status; } },
  };
  const doc = { createElement: () => ({ setAttribute() {} }), body: { appendChild() {} } };
  assert.equal(count({}, doc, phone, site, w), true, 'loaded');
  guard(w); // once only
  const RUM = 'https://cloudflareinsights.com/cdn-cgi/rum';
  w.navigator.sendBeacon(RUM); await w.fetch(RUM);
  assert.equal(sent.length, 2);
  setCounted({ counted: false }, doc, phone, site);
  assert.equal(sending(), false);
  w.navigator.sendBeacon(RUM); await w.fetch(RUM);
  w.navigator.sendBeacon('https://example.org/other'); // nothing else is touched
  assert.deepEqual(sent.slice(2), ['https://example.org/other']);
  setCounted({ counted: true }, doc, phone, site);
  w.navigator.sendBeacon(RUM);
  assert.equal(sent.length, 4);
  setCounted({}, doc, { globalPrivacyControl: true }, site);
  w.navigator.sendBeacon(RUM);
  assert.equal(sent.length, 4, 'nor when the browser says no');
});
