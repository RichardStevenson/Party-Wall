// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Richard Stevenson
import { defineConfig, devices } from '@playwright/test';

// Phones, emulated: Android in Chrome, an iPhone in WebKit. The live-radio tests run only with E2E_LIVE=1, the long
// soaks only with E2E_SOAK=1.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  grepInvert: new RegExp([!process.env.E2E_LIVE && '@live', !process.env.E2E_SOAK && '@soak'].filter(Boolean).join('|') || '^$'),
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure' },
  webServer: [
    { command: 'node tools/serve.mjs dist 4173', url: 'http://localhost:4173', reuseExistingServer: !process.env.CI },
    // a station that misbehaves to order, for the drop tests (e2e/fake-radio.mjs)
    { command: 'node e2e/fake-radio.mjs 4180', url: 'http://localhost:4180/ready',
      reuseExistingServer: !process.env.CI },
  ],
  projects: [
    { name: 'android', use: { ...devices['Pixel 7'], channel: process.env.PW_CHANNEL ?? 'chrome',
      launchOptions: { args: ['--autoplay-policy=user-gesture-required'] } } },
    { name: 'iphone', use: { ...devices['iPhone 14'] } },
    // the smallest phone still sold: the set has least room here
    { name: 'small', use: { ...devices['iPhone SE'] }, grepInvert: /@live|@soak|smoothly/ },
    // Firefox (Gecko): the stream, the worklet and first use. Its autoplay rules cannot be emulated by Playwright,
    // so sound is allowed; the null audio backend lets it run with no sound card.
    { name: 'firefox', testMatch: /first|drops|lag/, grepInvert: /@live|@soak/,
      use: { ...devices['Desktop Firefox'], launchOptions: { firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.cubeb.backend': 'null' } } } },
  ],
});
