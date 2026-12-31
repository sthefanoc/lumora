import { expect, test } from '@playwright/test';
import type { Locale } from '@lumora/contracts';
import {
  createTenant,
  createVenue,
  venueBody,
  type Tenant,
} from '../src/client.ts';
import {
  card,
  fillTime,
  readTimeField,
  setLanguage,
  signInAs,
  textsIn,
} from '../src/console.ts';
import { SimulatedDevice } from '../src/device.ts';
import { expectPreviewMatchesPlayer } from '../src/player.ts';

// T05 through the console, in all 16 combinations of console and venue
// language. The devices are SIMULATED: see src/device.ts.

const locales: readonly Locale[] = ['pt-BR', 'en', 'es', 'fr'];
const zone = 'America/Sao_Paulo';
/** Authored text keeps its language, whatever the console and venue use. */
const notice = {
  title: 'Manutenção dos elevadores',
  body: 'Sábado, das 9h às 12h.\nUse a escada à direita.',
};

for (const consoleLocale of locales) {
  test.describe(`console in ${consoleLocale}`, () => {
    // One person cannot use two console languages at once.
    test.describe.configure({ mode: 'serial' });
    const name = `matrix-${consoleLocale}`;
    const t = textsIn(consoleLocale);
    let tenant: Tenant;

    test.beforeAll(async () => {
      tenant = await createTenant(name);
      await setLanguage(tenant.editor, consoleLocale);
    });

    for (const venueLocale of locales) {
      test(`T05 with screens in ${venueLocale}`, async ({ page, browser }) => {
        const venue = await createVenue(
          tenant,
          venueBody(`Edifício ${venueLocale}`, { locale: venueLocale }),
          ['Lobby', 'Garage'],
        );
        const [lobby, garage] = [new SimulatedDevice(), new SimulatedDevice()];
        for (const [index, device] of [lobby, garage].entries()) {
          await device.pair(tenant, venue.screenIds[index]!);
          await device.heartbeat(await device.synchronize(() => true));
        }

        await signInAs(page, `${name}-editor`);
        await expect(page.locator('html')).toHaveAttribute(
          'lang',
          consoleLocale,
        );
        await page
          .getByRole('link', { name: `Edifício ${venueLocale}` })
          .click();
        await page.getByRole('link', { name: t('notice.new') }).click();

        // Writes the notice and looks at the preview.
        await page.getByLabel(t('notice.title')).fill(notice.title);
        await page
          .getByLabel(t('notice.body'), { exact: true })
          .fill(notice.body);
        await fillTime(
          page.getByLabel(t('time.ends')),
          Date.now() + 24 * 60 * 60 * 1000,
          zone,
        );
        await expect(page.locator('.lumora-display')).toHaveAttribute(
          'lang',
          venueLocale,
        );
        await expect(page.getByRole('img')).toHaveAccessibleName(
          new RegExp(notice.title),
        );
        const instant = await readTimeField(
          page.getByLabel(t('preview.time')),
          zone,
        );

        // Saving a draft must not reach a device.
        await page.getByRole('button', { name: t('notice.save') }).click();
        await expect(page.locator('.message.success')).toBeVisible();
        const noticeUrl = page.url();

        // Publishes to one of two screens. The first answer gets lost.
        await page.getByRole('button', { name: t('notice.continue') }).click();
        await page.getByLabel('Lobby').check();
        await page.getByRole('button', { name: t('publish.review') }).click();
        await expect(
          page.getByRole('heading', { name: t('publish.reviewTitle') }),
        ).toBeFocused();
        await expect(card(page, 'Lobby')).toBeVisible();
        await expect(card(page, 'Garage')).toHaveCount(0);
        const publish = page.getByRole('button', {
          name: t('publish.confirm', { count: 1 }),
        });
        await page.route(
          '**/v1/publications',
          async (route) => {
            await route.fetch();
            await route.abort();
          },
          { times: 1 },
        );
        await publish.click();
        await expect(page.getByRole('alert')).toContainText(
          t('error.unreachable'),
        );
        await publish.click();
        await expect(
          page.getByRole('heading', { name: notice.title }),
        ).toBeVisible();
        const publicationUrl = page.url();
        await expect(card(page, 'Lobby')).toContainText(t('delivery.pending'));

        const id = noticeUrl.split('/').at(-1);
        const { items } = await tenant.editor.json<{ items: object[] }>(
          'GET',
          `/publications?noticeId=${id}`,
        );
        expect(items).toHaveLength(1);

        // The device activates it. Only then the console says so.
        const received = await lobby.synchronize(
          (manifest) => manifest.items.length === 1,
        );
        expect(received.items[0]).toMatchObject(notice);
        await lobby.heartbeat(received);
        await expect(card(page, 'Lobby')).toContainText(t('delivery.active'));
        const other = await garage.synchronize(() => true);
        expect(other.items).toEqual([]);

        // A stale edit in another window is refused and keeps the typed text.
        const stale = await page.context().newPage();
        await signInWithSession(stale, noticeUrl);
        const staleBody = stale.getByLabel(t('notice.body'), { exact: true });
        await expect(staleBody).toHaveValue(notice.body);
        await expectPreviewMatchesPlayer(stale, browser, lobby, instant);

        await page
          .getByRole('link', { name: t('publication.correct') })
          .click();
        await page
          .getByLabel(t('notice.body'), { exact: true })
          .fill('Domingo, das 9h às 12h.');
        await page.getByRole('button', { name: t('notice.save') }).click();
        await expect(
          page.getByText(t('notice.changesNotPublished')),
        ).toBeVisible();
        await staleBody.fill('Segunda-feira.');
        await stale.getByRole('button', { name: t('notice.save') }).click();
        await expect(stale.getByRole('alert')).toContainText(
          t('error.version_mismatch'),
        );
        await expect(staleBody).toHaveValue('Segunda-feira.');
        await stale.close();
        // The saved correction alone changes nothing on the screen.
        expect((await lobby.synchronize(() => true)).items).toMatchObject([
          notice,
        ]);

        // Withdraws while the device is offline.
        await page.clock.install();
        await page.goto(publicationUrl);
        await identifyAgain(page);
        await expect(card(page, 'Lobby')).toContainText(t('delivery.active'));
        await page.clock.fastForward('05:00');
        await expect(
          page.getByText(t('publication.disconnected', { count: 1 })),
        ).toBeVisible();
        await page.getByRole('button', { name: t('withdraw.action') }).click();
        await page.getByRole('button', { name: t('withdraw.confirm') }).click();
        await expect(card(page, 'Lobby')).toContainText(t('removal.pending'));
        await expect(card(page, 'Lobby')).toContainText(
          t('delivery.showsUntil'),
        );
        await expect(
          page.getByText(t('publication.disconnectedRemoval', { count: 1 })),
        ).toBeVisible();

        // It reconnects, and only its activation ends the pending state.
        const replacement = await lobby.synchronize(
          (manifest) => manifest.items.length === 0,
        );
        await expect(card(page, 'Lobby')).toContainText(t('removal.pending'));
        await lobby.heartbeat(replacement);
        await page.clock.fastForward('00:10');
        await expect(card(page, 'Lobby')).toContainText(t('removal.active'));
      });
    }
  });
}

/** The provider still knows the person, so one click signs in. */
async function signInWithSession(
  page: import('@playwright/test').Page,
  url: string,
): Promise<void> {
  await page.goto(url);
  await identifyAgain(page);
}

async function identifyAgain(page: import('@playwright/test').Page) {
  const signInButton = page.locator('.plain main button');
  const view = page.locator('header.top');
  await signInButton.or(view).first().waitFor();
  if (await signInButton.isVisible()) await signInButton.click();
  await view.waitFor();
}
