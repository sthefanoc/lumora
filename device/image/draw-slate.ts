import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';

/**
 * Draws slate.png, the picture behind the browser, with the slate of the
 * renderer in all four languages. Run it after a change of that slate:
 * `pnpm --filter @lumora/device draw-slate`.
 */
const root = fileURLToPath(new URL('../../apps/renderer', import.meta.url));
await build({ root, logLevel: 'error' });
const server = await preview({
  root,
  preview: { port: 0, host: '127.0.0.1' },
  logLevel: 'error',
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1080, height: 1920 },
  });
  // Without an agent the page shows its own slate.
  await page.goto(server.resolvedUrls!.local[0]!);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1_000);
  await page.screenshot({
    path: fileURLToPath(new URL('slate.png', import.meta.url)),
  });
} finally {
  await browser.close();
  await server.close();
}
