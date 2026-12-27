import { defineConfig } from '@playwright/test';

/** Needs a build: `pnpm test:browser` in the repository root makes one. */
export default defineConfig({
  testDir: 'browser',
  testMatch: '**/*.browser.spec.ts',
  forbidOnly: true,
  fullyParallel: true,
  // Timing is part of the tests, so leave a core for the browsers.
  workers: 2,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    viewport: { width: 1080, height: 1920 },
    // The player must use the venue zone and locale, not those of the system.
    timezoneId: 'Asia/Tokyo',
    locale: 'de-DE',
    trace: 'retain-on-failure',
  },
});
