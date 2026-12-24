import { defineConfig, devices } from '@playwright/test'

// ASTREINTE_CHROMIUM : chemin d'un Chromium déjà installé. ASTREINTE_ALL=1 : ajoute Firefox et WebKit.
const launchOptions = process.env.ASTREINTE_CHROMIUM ? { executablePath: process.env.ASTREINTE_CHROMIUM } : {}
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 2,
  timeout: 60_000,
  reporter: [['list']],
  snapshotPathTemplate: '{testDir}/images/{projectName}-{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled' } },
  use: { locale: 'fr-FR', actionTimeout: 15_000, baseURL: 'http://localhost:4173', trace: 'retain-on-failure' },
  webServer: { command: 'node node_modules/vite/bin/vite.js preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'telephone', use: { ...devices['Pixel 7'], launchOptions } },
    { name: 'pc', use: { ...devices['Desktop Chrome'], launchOptions } },
    ...(process.env.ASTREINTE_ALL ? [
      { name: 'firefox', use: devices['Desktop Firefox'], testIgnore: /visuel|horsligne/ },
      { name: 'iphone', use: devices['iPhone 14'], testIgnore: /visuel|horsligne/ },
    ] : []),
  ],
})
