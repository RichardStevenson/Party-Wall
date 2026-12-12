# PARTY WALL

Next door's radio is on, and there is a wall in the way.

**Play: https://richardstevenson.github.io/Party-Wall/**

Every column of bricks is one band of the sound, bass on the left to the top on the right. Each brick still standing
takes its band down a few decibels. With the wall whole you hear what comes through a party wall: a thump. Every brick
that goes is heard.

The broadcast decides which bricks the ball can break. When a band rises sharply (a drum, a consonant, a note
starting), the exposed brick of that column comes loose and glows for a moment, and the ball goes straight through it.
Every other brick is stone: the first hit cracks it and the second breaks it. A kick drum lights the left, cymbals and
S sounds the right, and a pause in speech leaves nothing loose at all.

A band left silent for eight seconds grows a brick back. A lost ball puts bricks back. A dropped stream turns bricks to
static, and static crumbles when the ball touches it. There are no lives and no score. When the wall is down, it is a
radio.

Above the wall is the air. Each band's level shows there, and so does a constellation: two lines when the sound holds
steady, a cloud when it does not. Below the wall is the room, lit only by what gets through, and below the room is the
set: a grille, a dial and a grip.

The dial is yours. The radio is theirs. Between stations there is only static and a whistle, and the wall muffles
those too.

## Hands

| | |
| --- | --- |
| drag | the paddle follows the drag, from anywhere but the dial |
| drag the dial | the tape slides under the needle; let go and it settles on a station |
| tap the dial | a station left or right |
| tap | serve; with the wall down, build it again |
| hold, with no ball in flight | the menu |
| with the wall down | a drag anywhere turns the dial |
| keys | arrows, space, `[` `]`, escape; a mouse wheel turns the dial |

Left alone, it plays itself.

## Next door

London first, then further off at night, then three machines that need no network. Add `?live=0` to the address for
the machines alone. To change the list, edit `src/stations.js`: the order there is the order on the dial. A stream must
send CORS headers, or the browser will not let the wall hear it, and streams move: the `@dial` test walks the whole
dial and says which stations still come through, and the workflow in `.github/workflows/stations.yml` runs it every
week.

## Building and testing

```
npm ci
npm test               # rules, filter, onsets, picture, input (node)
npm run build          # dist/
npm run serve          # http://localhost:8080
npx playwright test    # in emulated phones, Android (Chrome), iPhone and a small iPhone (WebKit), and in Firefox
E2E_LIVE=1 npx playwright test -g @live --project android   # real stations, through the wall
WEBKIT_AUDIO=1 npx playwright test   # with a sound server running (pulseaudio), WebKit plays the stations too
```

On every push to `main`, the workflow in `.github/workflows/pages.yml` runs all of the tests and then publishes `dist/`
to GitHub Pages.

| File | What it is |
| --- | --- |
| `src/dsp.js` | the wall as a filter: 16 bands, onsets, the constellation, knocks |
| `src/machine.js` | the machine next door |
| `src/tuner.js` | between stations: the static and the whistle |
| `src/worklet.js` | the tuner and the filter, run in the audio thread |
| `src/game.js` | the rules (pure: no DOM, no audio) |
| `src/render.js`, `src/font.js` | the picture, pixel by pixel |
| `src/input.js` | fingers, mouse and keys |
| `src/audio.js`, `src/stations.js` | next door's radio |
| `src/main.js` | the page |
| `test/` | node tests; `test/fixtures/known-analysis.json` holds band levels and onsets from a known-good analysis, which the filter is checked against |
| `e2e/` | browser tests |

## Slow speakers

Bluetooth headphones hear the sound a fifth of a second or more after it is made. The browser says when each sample
will be heard (`AudioContext.getOutputTimestamp()`, or failing that `outputLatency`), and with SOUND LAG on AUTO the
game sends a ghost of the ball ahead over the wall to find its touches, then has each knock played on the very sample
that will be heard as the touch is seen: a frame for the picture to reach the screen is allowed for, and where in
doubt the sound comes a touch late rather than early, since a sound before its sight is noticed far sooner. What the
music does to the wall is shown as the music is heard, each report stamped with the sample it came from. The figures
are followed smoothly as they drift or as the sound moves to another speaker, and a clock that stands still or runs
at the wrong speed is not believed (`src/lag.js`). Bluetooth delay reports are often a guess, so AUTO+30MS, AUTO+60MS
and AUTO-30MS take the browser's word and correct it; the menu can also set the lag outright, from NONE to 0.4 seconds.

## What is counted

Visits are counted with Cloudflare Web Analytics, which sets no cookie and keeps nothing on the phone
(`src/count.js`). PRIVACY, a small plate centred in the paddle's empty band while the menu is open, leads to `privacy.html`, which says what is
sent and to whom and has the switch: COUNTING THIS BROWSER ON or OFF, kept with the game's settings. A browser that
asks sites not to track it (Global Privacy Control, Do Not Track) is not counted unless its owner says so there.
Test browsers and copies off the real site are never counted. The figures are in the Cloudflare dashboard, under
Analytics & Logs, Web Analytics, richardstevenson.github.io. `e2e/privacy.spec.js` tests all of it, Cloudflare's own
counter included (where it can be reached).

## Licence

Copyright (C) 2026 Richard Stevenson.

PARTY WALL is free software: you can redistribute it and/or modify it under the terms of the GNU General Public
License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later
version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied
warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for the full terms.

The stations on the dial are named only so the game can tune to them; their broadcasts and names belong to them, and
no broadcast audio is in this repository. The tools used to build and test it (esbuild, pngjs, Playwright) are not
part of the game and keep their own licences.
