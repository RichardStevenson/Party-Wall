# PARTY WALL

Next door's radio is on, and there is a wall in the way.

**Play: https://richardstevenson.github.io/party-wall/**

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
steady, a cloud when it does not. Below the wall is the room, lit only by what gets through.

## Hands

| | |
| --- | --- |
| drag anywhere | the paddle follows the drag (or, with the wall down, tunes the radio) |
| tap | serve; with the wall down, build it again |
| flick up / down, or tap the air | next door retunes |
| hold | the menu |
| keys | arrows, space, `[` `]`, escape |

Left alone, it plays itself.

## Next door

A handful of live stations whose streams can be heard through a browser, then three machines that need no network.
Add `?live=0` to the address for the machines alone. To change the list, edit `src/stations.js`. A stream must send
CORS headers, or the browser will not let the wall hear it.

## Building and testing

```
npm ci
npm test               # rules, filter, onsets, picture, input (node)
npm run build          # dist/
npm run serve          # http://localhost:8080
npx playwright test    # in emulated phones: Android (Chrome) and iPhone (WebKit)
E2E_LIVE=1 npx playwright test -g @live   # a real station, through the wall
```

On every push to `main`, the workflow in `.github/workflows/pages.yml` runs all of the tests and then publishes `dist/`
to GitHub Pages.

| File | What it is |
| --- | --- |
| `src/dsp.js` | the wall as a filter: 16 bands, onsets, the constellation, knocks |
| `src/machine.js` | the machine next door |
| `src/worklet.js` | the filter, run in the audio thread |
| `src/game.js` | the rules (pure: no DOM, no audio) |
| `src/render.js`, `src/font.js` | the picture, pixel by pixel |
| `src/input.js` | fingers, mouse and keys |
| `src/audio.js`, `src/stations.js` | next door's radio |
| `src/main.js` | the page |
| `test/` | node tests; `test/fixtures/reference-analysis.json` holds band levels and onsets from a fixed-point reference implementation, which the filter is checked against |
| `e2e/` | browser tests |
