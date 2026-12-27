import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Collect tests anywhere, so a misplaced file cannot be skipped silently.
    // Keep in step with tools/workspace.ts.
    include: ['**/*.{test,spec}.?(c|m)[jt]s?(x)'],
    allowOnly: false,
  },
});
