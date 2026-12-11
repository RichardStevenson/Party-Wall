import { defineConfig, devices } from '@playwright/test';

// Phones, emulated: Android in Chrome, an iPhone in WebKit. The live-radio test runs only with E2E_LIVE=1.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  grepInvert: process.env.E2E_LIVE ? undefined : /@live/,
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure' },
  webServer: { command: 'node tools/serve.mjs dist 4173', url: 'http://localhost:4173', reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'android', use: { ...devices['Pixel 7'], channel: process.env.PW_CHANNEL ?? 'chrome',
      launchOptions: { args: ['--autoplay-policy=user-gesture-required'] } } },
    { name: 'iphone', use: { ...devices['iPhone 14'] } },
    // the smallest phone still sold: the set has least room here
    { name: 'small', use: { ...devices['iPhone SE'] }, grepInvert: /@live|smoothly/ },
  ],
});
