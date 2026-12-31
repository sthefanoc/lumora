import { defineConfig } from '@playwright/test';

/**
 * Simulated T01–T03 (docs/player-operations.md). They take minutes, so
 * `pnpm check` does not run them. `pnpm simulate:player` does.
 */
export default defineConfig({
  testDir: 'simulation',
  testMatch: '**/*.simulation.ts',
  forbidOnly: true,
  fullyParallel: true,
  // Expiry is measured, so leave cores for the browsers.
  workers: 2,
  timeout: 15 * 60_000,
  reporter: 'list',
});
