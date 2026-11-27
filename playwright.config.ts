// ─────────────────────────────────────────────────────────────────────────────
// playwright.config.ts
// Playwright settings for TestSherlock.
// Docs: https://playwright.dev/docs/test-configuration
// ─────────────────────────────────────────────────────────────────────────────

import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.DEMO_PORT ?? 3210);

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,

  // Retry every failed test once. TestSherlock needs this: a test that fails
  // and then passes on retry is FLAKY (that's how flaky tests are detected).
  retries: 1,
  workers: process.env.CI ? 2 : undefined,

  timeout: 20_000, // max time for one test
  expect: { timeout: 5_000 }, // max time an expect() waits

  reporter: [
    ['list'], // prints each test in the terminal
    ['html', { open: 'never' }], // Playwright's own report in playwright-report/
    ['./src/reporter/evidence-reporter.ts'], // ← TestSherlock: collects evidence for failed tests
  ],

  use: {
    baseURL: `http://localhost:${PORT}`,
    actionTimeout: 5_000, // max time for one click/fill
    trace: 'retain-on-failure', // keep the trace.zip only for failed attempts
    screenshot: 'only-on-failure',
  },

  projects: [
    // UI tests run in Chromium
    { name: 'ui', testDir: './tests/ui', use: { ...devices['Desktop Chrome'] } },
    // API tests don't need a browser
    { name: 'api', testDir: './tests/api' },
  ],

  // Starts the DemoMart demo app before the tests and stops it afterwards.
  webServer: {
    command: 'npx tsx demo-app/server.ts',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(PORT) },
    timeout: 60_000,
  },
});
