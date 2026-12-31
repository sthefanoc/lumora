import { expect, test, type Locator, type Page } from '@playwright/test';
import { createTenant } from '../src/client.ts';
import { card, textsIn } from '../src/console.ts';
import { SimulatedDevice } from '../src/device.ts';
import { CONSOLE_URL } from '../src/stack.ts';

// The core journey with the keyboard alone: this file never clicks, fills or
// focuses anything by script. Every stop must show where the focus is.

const t = textsIn('en');

/** Moves forward with Tab until the element has the focus. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let step = 0; step < 120; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement))
      return expectVisibleFocus(page);
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab does not reach ${String(target)}`);
}

/** The focused element, or the label that stands for it, has an outline. */
async function expectVisibleFocus(page: Page): Promise<void> {
  // The page of the identity provider is not part of the console.
  if (!page.url().startsWith(CONSOLE_URL)) return;
  const outlines = await page.evaluate(() => {
    const element = document.activeElement!;
    return [element, element.nextElementSibling].map((candidate) => {
      if (!candidate) return 0;
      const { outlineStyle, outlineWidth } = getComputedStyle(candidate);
      return outlineStyle === 'none' ? 0 : parseFloat(outlineWidth);
    });
  });
  expect(Math.max(...outlines)).toBeGreaterThanOrEqual(2);
}

async function press(page: Page, name: string | RegExp): Promise<void> {
  await tabTo(page, page.getByRole('button', { name, exact: true }).first());
  await page.keyboard.press('Enter');
}

async function follow(page: Page, name: string): Promise<void> {
  await tabTo(page, page.getByRole('link', { name, exact: true }).first());
  await page.keyboard.press('Enter');
}

async function type(page: Page, label: string, text: string): Promise<void> {
  await tabTo(page, page.getByLabel(label, { exact: true }));
  await page.keyboard.type(text);
}

test('sets up a venue, publishes, corrects and withdraws', async ({ page }) => {
  test.setTimeout(180_000);
  await createTenant('keyboard');

  await page.goto('/');
  await press(page, t('signIn.action'));
  await tabTo(page, page.getByRole('checkbox'));
  await page.keyboard.press('Space');
  await press(page, 'keyboard-administrator');

  // A view starts at its heading, which is after the navigation. The skip link
  // helps whoever goes back to the top.
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText(t('nav.venues'));
  await expect(heading).toBeFocused();
  const skip = page.getByRole('link', { name: t('nav.skip') });
  for (let step = 0; step < 15; step += 1) {
    if (await skip.evaluate((link) => link === document.activeElement)) break;
    await page.keyboard.press('Shift+Tab');
  }
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();

  // An incomplete form takes the focus to the summary of the errors.
  await follow(page, t('venue.new'));
  await press(page, t('venue.create'));
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel(t('venue.name'))).toBeFocused();
  await expect(page.getByLabel(t('venue.name'))).toHaveAccessibleDescription(
    new RegExp(t('field.too_short')),
  );
  await page.keyboard.type('Keyboard venue');
  await type(page, t('venue.brandingName'), 'Keyboard');
  await tabTo(page, page.getByLabel(t('venue.timeZone')));
  await page.keyboard.type('Europe/Lisbon');
  await expect(page.getByLabel(t('venue.timeZone'))).toHaveValue(
    'Europe/Lisbon',
  );
  await press(page, t('venue.create'));

  // A dialog keeps the focus inside, closes with Escape and gives it back.
  await press(page, t('screen.new'));
  const dialog = page.getByRole('dialog', { name: t('screen.new') });
  await expect(dialog).toBeVisible();
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press('Tab');
    const isOutside = await page.evaluate(() => {
      const { activeElement } = document;
      return (
        activeElement !== document.body &&
        !activeElement?.closest('dialog, [role=dialog]')
      );
    });
    expect(isOutside).toBe(false);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: t('screen.new') }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await type(page, t('screen.placement'), 'Lobby');
  await page.keyboard.press('Enter');

  // Pairing.
  await follow(page, 'Lobby');
  await press(page, t('pairing.create'));
  await expect(page.locator('.pairing-code')).toBeVisible();
  const code = /[0-9A-Z]{5}-[0-9A-Z]{5}/.exec(
    await page.locator('.pairing-code').innerText(),
  )?.[0];
  const device = new SimulatedDevice();
  await device.claim(code ?? '');
  await expect(page.locator('.fingerprint')).toHaveText(device.fingerprint);
  await press(page, t('pairing.match'));
  await expect(page.getByText(t('pairing.confirmed'))).toBeVisible();
  await device.connect();
  await device.heartbeat(await device.synchronize(() => true));

  // Writes and publishes a notice. The end is typed part by part.
  await follow(page, t('venue.notices'));
  await follow(page, t('notice.new'));
  await type(page, t('notice.title'), 'Typed notice');
  await type(page, t('notice.body'), 'Written without a mouse.');
  const ends = page.getByLabel(t('time.ends'));
  await tabTo(page, ends);
  await page.keyboard.type('010120991000AM');
  await expect(ends).toHaveValue('2099-01-01T10:00');
  await press(page, t('notice.continue'));
  await tabTo(page, page.getByLabel('Lobby'));
  await page.keyboard.press('Space');
  await press(page, t('publish.review'));
  await expect(
    page.getByRole('heading', { name: t('publish.reviewTitle') }),
  ).toBeFocused();
  await press(page, t('publish.confirm', { count: 1 }));
  const first = await device.synchronize(({ items }) => items.length === 1);
  await device.heartbeat(first);
  await expect(card(page, 'Lobby')).toContainText(t('delivery.active'));

  // Corrects it.
  await follow(page, t('publication.correct'));
  await tabTo(page, page.getByLabel(t('notice.title')));
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Corrected notice');
  await press(page, t('notice.continue'));
  await press(page, t('publish.review'));
  await press(page, t('publish.confirm', { count: 1 }));
  await device.heartbeat(
    await device.synchronize(({ items }) =>
      items.some((item) => 'title' in item && item.title.startsWith('Corr')),
    ),
  );

  // Withdraws it.
  await press(page, t('withdraw.action'));
  await expect(
    page.getByRole('dialog', { name: t('withdraw.title') }),
  ).toBeVisible();
  await press(page, t('withdraw.confirm'));
  await device.heartbeat(
    await device.synchronize(({ items }) => items.length === 0),
  );
  await expect(card(page, 'Lobby')).toContainText(t('removal.active'));
});
