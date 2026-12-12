// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
// Builds the site into dist/: the game and the worklet bundled, the page, icons and service worker beside them.
//   node build.mjs
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';

let version = process.env.GITHUB_SHA ? process.env.GITHUB_SHA.slice(0, 8) : '';
if (!version) try { version = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { /* no git */ }
if (!version) version = Date.now().toString(36);

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
// every bundle says what it is and where its source is: minified, it is not the source (GPLv3 section 6)
const banner = { js: '/*! PARTY WALL. Copyright (C) 2026 Richard Stevenson. Licensed under the GNU GPL v3 or later; no warranty.' +
  ' Source: https://github.com/RichardStevenson/Party-Wall */' };
const common = { bundle: true, format: 'esm', minify: true, target: ['es2020', 'safari14'], logLevel: 'warning', banner };
await build({ ...common, entryPoints: ['src/main.js'], outfile: 'dist/app.js' });
await build({ ...common, entryPoints: ['src/worklet.js'], outfile: 'dist/worklet.js' });
for (const f of readdirSync('static')) {
  const body = readFileSync(`static/${f}`);
  writeFileSync(`dist/${f}`, /\.(html|js|webmanifest)$/.test(f) ? body.toString().replaceAll('__VERSION__', version) : body);
}
writeFileSync('dist/.nojekyll', '');
console.log(`built dist/ (${version})`);
