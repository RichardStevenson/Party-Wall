// Who might be playing next door. Every live stream here answers cross-origin requests, so its sound can be put
// through the wall; the machines need no network at all.
import { MACHINE_NAMES } from './machine.js';

export const LIVE = [
  { name: 'NTS 1', url: 'https://stream-relay-geo.ntslive.net/stream' },
  { name: 'NTS 2', url: 'https://stream-relay-geo.ntslive.net/stream2' },
  { name: 'RESONANCE FM', url: 'https://stream.resonance.fm/resonance' },
  { name: 'FIP', url: 'https://icecast.radiofrance.fr/fip-midfi.mp3' },
  { name: 'FIP GROOVE', url: 'https://icecast.radiofrance.fr/fipgroove-midfi.mp3' },
  { name: 'FIP ELECTRO', url: 'https://icecast.radiofrance.fr/fipelectro-midfi.mp3' },
  { name: 'FRANCE CULTURE', url: 'https://icecast.radiofrance.fr/franceculture-midfi.mp3' },
  { name: 'WORLD SERVICE', url: 'https://stream.live.vc.bbcmedia.co.uk/bbc_world_service' },
  { name: 'RADIO PARADISE', url: 'https://stream.radioparadise.com/mp3-128' },
  { name: 'KEXP', url: 'https://kexp-mp3-128.streamguys1.com/kexp128.mp3' },
  { name: 'KCRW ECLECTIC', url: 'https://streams.kcrw.com/e24_mp3' },
  { name: 'WQXR', url: 'https://stream.wqxr.org/wqxr' },
];

export function stationList({ live = true } = {}) {
  const list = live ? LIVE.map((s) => ({ ...s, ok: true })) : [];
  MACHINE_NAMES.forEach((name, i) => list.push({ name, machine: i, ok: true }));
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
