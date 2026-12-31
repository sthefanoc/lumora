import { expect, type Browser, type Page } from '@playwright/test';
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
    expect(preview.equals(screen), 'The pictures differ').toBe(true);
  } finally {
    await setWidth('');
    await page.setViewportSize(viewport);
    await context.close();
    await agent.stop();
  }
}
