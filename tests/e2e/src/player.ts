import {
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { FakeAgent } from '../../../apps/renderer/browser/fake-agent.ts';
import type { SimulatedDevice } from './device.ts';

/** Text and structure of the template, without addresses of files. */
const structureOf = (page: Page) =>
  page.locator('.lumora-display').evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement;
    for (const media of copy.querySelectorAll('img, video')) {
      for (const { name } of [...media.attributes]) media.removeAttribute(name);
    }
    return copy.outerHTML;
  });

/** The largest difference of any color channel of any pixel. */
async function largestDifference(
  context: BrowserContext,
  ...pictures: [Buffer, Buffer]
): Promise<number> {
  const [first, second] = pictures;
  if (first.equals(second)) return 0;
  const page = await context.newPage();
  return page.evaluate(
    async (encoded) => {
      const [a, b] = await Promise.all(
        encoded.map(async (data) => {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes]));
          const { width, height } = bitmap;
          const canvas = new OffscreenCanvas(width, height);
          const context2d = canvas.getContext('2d')!;
          context2d.drawImage(bitmap, 0, 0);
          return context2d.getImageData(0, 0, width, height).data;
        }),
      );
      if (a!.length !== b!.length) return 255;
      return a!.reduce(
        (largest, value, index) =>
          Math.max(largest, Math.abs(value - b![index]!)),
        0,
      );
    },
    [first.toString('base64'), second.toString('base64')],
  );
}

/**
 * Compares the preview with the built renderer of the player. The renderer
 * gets what the simulated device received, at the instant of the preview.
 */
export async function expectPreviewMatchesPlayer(
  page: Page,
  browser: Browser,
  device: SimulatedDevice,
  instant: number,
): Promise<void> {
  const agent = new FakeAgent();
  await agent.start();
  const context = await browser.newContext({
    viewport: { width: 1080, height: 1920 },
  });
  const viewport = page.viewportSize()!;
  const setWidth = (width: string) =>
    page.locator('.preview-frame').evaluate((frame, value) => {
      (frame as HTMLElement).style.maxWidth = value ? 'none' : '';
      (frame as HTMLElement).style.width = value;
      (frame as HTMLElement).style.border = value ? '0' : '';
    }, width);
  try {
    const player = await context.newPage();
    await player.goto(agent.origin);
    device.show(agent, instant);
    await expect(player.locator('.lumora-display:not(.slate)')).toBeVisible();

    // The same size as the screen. Otherwise the pixels could not be equal.
    await page.setViewportSize({ width: 2400, height: 2400 });
    await setWidth('1080px');
    await expect(page.locator('.preview-canvas')).toHaveCSS(
      'transform',
      'matrix(1, 0, 0, 1, 0, 0)',
    );
    for (const view of [page, player]) {
      await view.evaluate(async () => {
        await document.fonts.ready;
        const images = [
          ...document.querySelectorAll<HTMLImageElement>('.lumora-display img'),
        ];
        await Promise.all(images.map((image) => image.decode()));
      });
    }
    expect(await structureOf(page)).toBe(await structureOf(player));
    const [preview, screen] = await Promise.all([
      page.locator('.preview-canvas').screenshot(),
      player.screenshot(),
    ]);
    // Text must be identical. Chromium does not resample a picture equally in
    // every tile, which changes the pixels of an edge slightly. A picture that
    // is one pixel off differs much more, because the test pictures have a
    // white area.
    const hasPicture = (await page.locator('.preview-canvas img').count()) > 0;
    expect(
      await largestDifference(context, preview, screen),
      'Largest difference of a color channel, of 255',
    ).toBeLessThanOrEqual(hasPicture ? 16 : 0);
  } finally {
    await setWidth('');
    await page.setViewportSize(viewport);
    await context.close();
    await agent.stop();
  }
}
