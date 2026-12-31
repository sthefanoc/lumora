import { expect, test, type Browser } from '@playwright/test';
import type { Locale } from '@lumora/contracts';
import {
  createTenant,
  createVenue,
  publishNotice,
  venueBody,
} from '../src/client.ts';
import { signInAs, textsIn } from '../src/console.ts';

const open = async (browser: Browser, locale: string) =>
  (await browser.newContext({ locale })).newPage();

test('first use follows the browser and falls back to Portuguese', async ({
  browser,
}) => {
  for (const [preferred, expected] of [
    ['fr-CA', 'fr'],
    ['es-AR', 'es'],
    ['en-GB', 'en'],
    ['pt-PT', 'pt-BR'],
    ['de-DE', 'pt-BR'],
  ] as [string, Locale][]) {
    const page = await open(browser, preferred);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', expected);
    await expect(
      page.getByRole('button', { name: textsIn(expected)('signIn.action') }),
    ).toBeVisible();
    await page.context().close();
  }
});

test('the choice belongs to the person and not to the venue', async ({
  browser,
}) => {
  const tenant = await createTenant('language');
  const { id, screenIds } = await createVenue(
    tenant,
    venueBody('Language venue', { locale: 'es' }),
    ['Lobby'],
  );
  const { id: publicationId } = await publishNotice(
    tenant.editor,
    id,
    screenIds,
    { title: 'Texto autorizado' },
  );

  const first = await open(browser, 'en-US');
  await signInAs(first, 'language-editor');
  await expect(
    first.getByRole('link', { name: 'Language venue' }),
  ).toBeVisible();
  await first.getByRole('combobox').selectOption('fr');
  await expect(
    first.getByRole('heading', { name: textsIn('fr')('nav.venues') }),
  ).toBeVisible();
  await first.reload();
  await expect(
    first.getByRole('heading', { name: textsIn('fr')('nav.venues') }),
  ).toBeVisible();

  // Another browser of the same person, with another preferred language.
  const second = await open(browser, 'en-US');
  await signInAs(second, 'language-editor', {
    path: `/organizations/${tenant.id}/publications/${publicationId}`,
  });
  await expect(second.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(
    second.getByRole('heading', { name: 'Texto autorizado' }),
  ).toBeVisible();
  const venue = await tenant.editor.json<{ locale: string }>(
    'GET',
    `/venues/${id}`,
  );
  expect(venue.locale).toBe('es');
  // Someone else keeps their own language.
  const me = await tenant.administrator.json<{ consoleLanguage: string }>(
    'GET',
    '/me',
  );
  expect(me.consoleLanguage).not.toBe('fr');
  await Promise.all([first.context().close(), second.context().close()]);
});
