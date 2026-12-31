import { expect, type Locator, type Page } from '@playwright/test';
import type { Locale } from '@lumora/contracts';
import {
  consoleMessages,
  createTranslator,
  type ConsoleKey,
  type Translator,
} from '@lumora/i18n';
import { toInstants } from '../../../apps/console/src/time/local-time.ts';
import type { Client } from './client.ts';

export type { ConsoleKey };
export const textsIn = (locale: Locale): Translator<ConsoleKey> =>
  createTranslator(consoleMessages, locale);

/** Sets the console language that the person uses from now on. */
export const setLanguage = (person: Client, consoleLanguage: Locale) =>
  person.fetch('PATCH', '/me', { consoleLanguage });

/** Signs in on the page of the test issuer. */
export async function signInAs(
  page: Page,
  subject: string,
  { path = '/', mfa = false } = {},
): Promise<void> {
  await page.goto(path);
  // The only button before the sign-in.
  await page.getByRole('main').getByRole('button').click();
  await identify(page, subject, mfa);
}

export async function identify(page: Page, subject: string, mfa: boolean) {
  await page.getByRole('checkbox').setChecked(mfa);
  await page.getByRole('button', { name: subject, exact: true }).click();
}

/** Fills a date and time field with the local time of an instant. */
export async function fillTime(
  field: Locator,
  instant: string | number,
  timeZone: string,
): Promise<void> {
  const local = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(instant));
  await field.fill(local.replace(' ', 'T'));
}

/** The instant that a field holds. Fails when there is none or a choice. */
export async function readTimeField(
  field: Locator,
  timeZone: string,
): Promise<number> {
  const instants = toInstants(await field.inputValue(), timeZone) ?? [];
  expect(instants).toHaveLength(1);
  return instants[0]!;
}

/** The entry of a list that has this heading. */
export const card = (page: Page, name: string): Locator =>
  page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name, exact: true }),
  });
