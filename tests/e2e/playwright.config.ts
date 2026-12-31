import { defineConfig } from '@playwright/test';
import { CONSOLE_URL } from './src/stack.ts';

/**
 * Needs the services of `pnpm dev:up` and builds of the renderer, API, worker
 * and console: `pnpm test:browser` in the repository root makes them.
 */
export default defineConfig({
  testDir: 'browser',
  testMatch: '**/*.browser.spec.ts',
  globalSetup: './src/setup.ts',
  forbidOnly: true,
  fullyParallel: true,
  workers: 2,
  timeout: 90_000,
  // A change passes through the database, the worker and storage.
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: CONSOLE_URL,
    browserName: 'chromium',
    viewport: { width: 1280, height: 900 },
    // Not the zone of any venue, so that a mix-up of the two is noticed.
    timezoneId: 'Asia/Tokyo',
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
});
