// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Who might be playing next door, in the order they sit on the dial. Every live stream here answers cross-origin
// requests, so its sound can be put through the wall; the machines need no network at all.
import { MACHINE_NAMES } from './machine.js';

export const LIVE = [
  // London, from the art end of the dial through the old pirates to the clubs and the late shows
  { name: 'RESONANCE FM', url: 'https://stream.resonance.fm/resonance' },
  { name: 'RESONANCE EXTRA', url: 'https://stream.resonance.fm/resonance-extra' },
  { name: 'SOHO RADIO', url: 'https://sohoradiomusic.doughunt.co.uk:8010/128mp3' },
  { name: 'NETIL RADIO', url: 'https://netilradio.out.airtime.pro/netilradio_a' },
  { name: 'TOTALLY WIRED', url: 'https://totallywired.out.airtime.pro/totallywired_a' },
  { name: 'WORLDWIDE FM', url: 'https://worldwide-fm.radiocult.fm/stream' },
  { name: 'MI-SOUL', url: 'https://listen-misoul.sharp-stream.com/462_mi_soul_128_mp3' },
  { name: 'REPREZENT', url: 'https://radio.canstream.co.uk:8022/live.mp3' },
  { name: 'FLEX FM', url: 'https://a2.asurahosting.com:7400/radio.mp3' },
  { name: 'KISS 100', url: 'https://live-bauerkiss.sharp-stream.com/kiss100.mp3' },
  // further off, at night
  { name: 'BASSDRIVE', url: 'https://ice.bassdrive.net/stream' },
  { name: 'RINSE FRANCE', url: 'https://radio10.pro-fhi.net/radio/9041/stream' },
  { name: 'RADIO NOVA', url: 'https://novazz.ice.infomaniak.ch/novazz-128.mp3' },
  { name: 'KIOSK RADIO', url: 'https://kioskradiobxl.out.airtime.pro/kioskradiobxl_b' },
  { name: 'OPERATOR', url: 'https://origin.streamnerd.nl/operator/operator/icecast.audio' },
  { name: 'REFUGE WORLDWIDE', url: 'https://streaming.radio.co/s3699c5e49/listen' },
  { name: 'RADIO 80000', url: 'https://radio80k.out.airtime.pro:8000/radio80k_a' },
  { name: 'RADIO QUANTICA', url: 'https://libretime.radioquantica.com/main.mp3' },
  { name: 'DUBLAB', url: 'https://dublab.out.airtime.pro/dublab_a' },
  { name: 'FIP ELECTRO', url: 'https://icecast.radiofrance.fr/fipelectro-midfi.mp3' },
  // and a voice at the end of the dial
  { name: 'WORLD SERVICE', url: 'https://stream.live.vc.bbcmedia.co.uk/bbc_world_service' },
];

export const LONDON = 10; // the first this many are in London

export function stationList({ live = true } = {}) {
  const list = live ? LIVE.map((s, i) => ({ ...s, where: i < LONDON ? 'london' : 'far', ok: true })) : [];
  MACHINE_NAMES.forEach((name, i) => list.push({ name, machine: i, where: 'machine', ok: true }));
  return list;
}

// the next station from `from`, a step on or back, passing over any that would not play
export function nextStation(list, from, step) {
  const n = list.length;
  if (!n) return -1;
  let i = from < 0 ? (step > 0 ? -1 : 0) : from;
  for (let k = 0; k < n; k++) {
    i = (((i + (step < 0 ? -1 : 1)) % n) + n) % n;
    if (list[i].ok) return i;
  }
  return -1;
}
