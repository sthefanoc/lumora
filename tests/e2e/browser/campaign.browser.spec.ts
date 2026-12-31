import { expect, test } from '@playwright/test';
import { clip, pattern } from '../src/media.ts';
import { createTenant, createVenue, venueBody } from '../src/client.ts';
import {
  card,
  fillTime,
  readTimeField,
  signInAs,
  textsIn,
} from '../src/console.ts';
import { SimulatedDevice } from '../src/device.ts';
import { expectPreviewMatchesPlayer } from '../src/player.ts';

const t = textsIn('en');
/** Campaigns use the zone of the browser (playwright.config.ts). */
const browserZone = 'Asia/Tokyo';
const day = 24 * 60 * 60 * 1000;

test('media, campaign approval, logo and publishing', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const tenant = await createTenant('campaign');
  const venue = await createVenue(tenant, venueBody('Campaign venue'), [
    'Lobby',
  ]);
  const device = new SimulatedDevice();
  await device.pair(tenant, venue.screenIds[0]!);
  await device.heartbeat(await device.synchronize(() => true));
  const refused: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/.test(message.text())) {
      refused.push(message.text());
    }
  });

  await signInAs(page, 'campaign-administrator', { mfa: true });
  await page.getByRole('link', { name: t('nav.media') }).click();

  // The browser checks what it can before it sends anything.
  const file = page.locator('input[type=file]');
  const upload = page.getByRole('button', { name: t('media.uploadAction') });
  await file.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('text'),
  });
  await upload.click();
  await expect(page.getByRole('alert')).toContainText(
    t('field.file_type_not_allowed'),
  );
  await expect(page.getByRole('alert')).toContainText(t('field.choose_one'));

  // The worker finds out that this is no picture.
  await page.getByLabel(t('media.rightsNone')).check();
  await file.setInputFiles({
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not a picture'),
  });
  await upload.click();
  await expect(page.getByText(t('media.uploaded'))).toBeVisible();
  await expect(page.getByText(t('media.state.failed'))).toBeVisible();
  await expect(page.getByText(t('mediaError.type_mismatch'))).toBeVisible();

  // A picture whose rights end, a logo without an end and a clip.
  const rightsEnd = Date.now() + 10 * day;
  await page.getByLabel(t('media.rightsUntil')).check();
  await fillTime(page.getByLabel(t('media.rightsEnd')), rightsEnd, browserZone);
  await file.setInputFiles({
    name: 'bakery.png',
    mimeType: 'image/png',
    // The logo and this picture have the size of their boxes. Others would be
    // resampled, which Chromium does not do equally in every tile.
    buffer: await pattern(page, 1080, 864),
  });
  await upload.click();
  await expect(
    page.locator('.badge', { hasText: t('media.state.ready') }),
  ).toHaveCount(1);
  await expect(
    page.getByRole('listitem').filter({ hasText: '1080 × 864' }),
  ).toBeVisible();
  for (const [name, mimeType, buffer] of [
    ['logo.png', 'image/png', await pattern(page, 720, 480)],
    ['clip.mp4', 'video/mp4', await clip()],
  ] as const) {
    await page.getByLabel(t('media.rightsNone')).check();
    await file.setInputFiles({ name, mimeType, buffer });
    await upload.click();
    await expect(page.getByText(t('media.uploaded'))).toBeVisible();
  }
  await expect(
    page.locator('.badge', { hasText: t('media.state.ready') }),
  ).toHaveCount(3, {
    timeout: 60_000,
  });

  // Logo of the venue.
  await page.getByRole('link', { name: t('nav.venues') }).click();
  await page.getByRole('link', { name: 'Campaign venue' }).click();
  await page.getByRole('link', { name: t('venue.settings') }).click();
  const logos = page.getByRole('radio', { name: /^Image from/ });
  // Clips are not offered. The newest image comes first.
  await expect(logos).toHaveCount(2);
  await logos.first().check();
  await page.getByRole('button', { name: t('common.save') }).click();
  await expect(page.getByText(t('venue.saved'))).toBeVisible();

  // A first campaign is rejected.
  await page.getByRole('link', { name: t('nav.campaigns') }).click();
  await page.getByRole('link', { name: t('campaign.new') }).click();
  // Without a campaign the screen shows the logo, here and on the player.
  await expect(page.locator('.preview-canvas .branding img')).toBeVisible();
  const preview = page.getByLabel(t('preview.time'));
  const venueZone = 'America/Sao_Paulo';
  await device.synchronize(({ branding }) => branding.logoDigest !== null);
  await expectPreviewMatchesPlayer(
    page,
    browser,
    device,
    await readTimeField(preview, venueZone),
  );
  await page.getByLabel(t('campaign.name')).fill('Bakery');
  await page
    .getByRole('radio', { name: /^Image from/ })
    .last()
    .check();
  const ends = page.getByLabel(t('time.ends'));
  await fillTime(ends, rightsEnd + day, browserZone);
  await page.getByRole('button', { name: t('campaign.save') }).click();
  await expect(page.getByText(t('campaign.saved'))).toBeVisible();
  await expect(
    page.getByRole('button', { name: t('notice.continue') }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: t('approval.reject'), exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('approval.reject') })
    .click();
  await expect(page.getByText(t('campaign.rejected'))).toBeVisible();

  // A new version needs a new decision, and this one is approved.
  await fillTime(ends, Date.now() + 5 * day, browserZone);
  await expect(page.locator('.preview-canvas .picture img')).toBeVisible();
  await page.getByRole('button', { name: t('campaign.save') }).click();
  await expect(page.getByText(t('approval.pending'))).toBeVisible();
  await page
    .getByRole('button', { name: t('approval.approve'), exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('approval.approve') })
    .click();
  await expect(page.getByText(t('campaign.approved'))).toBeVisible();
  const campaignUrl = page.url();

  // Publishes it. The player shows the same picture and logo.
  await page.getByRole('button', { name: t('notice.continue') }).click();
  await page
    .getByLabel(t('publish.venue'), { exact: true })
    .selectOption('Campaign venue');
  await page.getByLabel('Lobby').check();
  await page.getByRole('button', { name: t('publish.review') }).click();
  await page
    .getByRole('button', { name: t('publish.confirm', { count: 1 }) })
    .click();
  await expect(card(page, 'Lobby')).toContainText(t('delivery.pending'));
  const manifest = await device.synchronize(({ items }) => items.length === 1);
  await device.heartbeat(manifest);
  await expect(card(page, 'Lobby')).toContainText(t('delivery.active'));

  await page.goto(campaignUrl);
  await page
    .locator('.plain main button')
    .or(page.locator('header.top'))
    .first()
    .waitFor();
  const again = page.locator('.plain main button');
  if (await again.isVisible()) await again.click();
  await expect(page.locator('.preview-canvas .picture img')).toBeVisible();
  await expectPreviewMatchesPlayer(
    page,
    browser,
    device,
    await readTimeField(preview, venueZone),
  );

  // Removes the logo again.
  await page.getByRole('link', { name: t('nav.venues') }).click();
  await page.getByRole('link', { name: 'Campaign venue' }).click();
  await page.getByRole('link', { name: t('venue.settings') }).click();
  await page.getByLabel(t('venue.logoNone')).check();
  await page.getByRole('button', { name: t('common.save') }).click();
  await expect(page.getByText(t('venue.saved'))).toBeVisible();
  const without = await device.synchronize(
    ({ branding }) => branding.logoDigest === null,
  );
  expect(without.items).toHaveLength(1);
  expect(refused).toEqual([]);
});
