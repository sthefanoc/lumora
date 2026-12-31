import { expect, test, type Page } from '@playwright/test';
import {
  createTenant,
  createVenue,
  inHours,
  publishNotice,
  signIn,
  venueBody,
  type Tenant,
} from '../src/client.ts';
import { card, signInAs, textsIn } from '../src/console.ts';
import { SimulatedDevice } from '../src/device.ts';

// T04 through the console. The API tests cover every route; these show that
// the console neither offers nor reveals what a person has no access to.

const t = textsIn('en');
let own: Tenant;
let other: Tenant;
let assigned: { id: string; screenIds: string[] };
let unassigned: string;
let foreign: { venue: string; notice: string; publication: string };

test.describe.configure({ mode: 'default' });

test.beforeAll(async () => {
  own = await createTenant('access');
  other = await createTenant('other');
  assigned = await createVenue(own, venueBody('Shown venue'), ['Lobby']);
  const { id } = await own.administrator.json<{ id: string }>(
    'POST',
    '/venues',
    venueBody('Hidden venue'),
  );
  unassigned = id;
  const venue = await createVenue(other, venueBody('Foreign venue'), ['Hall']);
  const { id: publication, noticeId } = await publishNotice(
    other.administrator,
    venue.id,
    venue.screenIds,
    { title: 'Foreign secret' },
  );
  foreign = { venue: venue.id, notice: noticeId, publication };
});

/** Opens an address inside the page. Every request is answered by the API. */
async function visit(page: Page, address: string): Promise<void> {
  await page.evaluate((next) => {
    history.pushState(null, '', next);
    dispatchEvent(new PopStateEvent('popstate'));
  }, address);
}

async function expectNothing(page: Page): Promise<void> {
  await expect(
    page
      .getByRole('heading', { name: t('notFound.title') })
      .or(page.getByRole('alert').filter({ hasText: t('error.not_found') })),
  ).toBeVisible();
  await expect(page.getByText('Foreign')).toHaveCount(0);
  await expect(page.getByText('Hidden')).toHaveCount(0);
}

test('an editor sees only assigned venues and no administration', async ({
  page,
}) => {
  await signInAs(page, 'access-editor');
  await expect(page.getByRole('link', { name: 'Shown venue' })).toBeVisible();
  await expect(page.getByText('Hidden')).toHaveCount(0);
  await expect(
    page.getByRole('navigation', { name: t('nav.label') }).getByRole('link'),
  ).toHaveText([t('nav.venues'), t('nav.campaigns')]);

  const base = `/organizations/${own.id}`;
  for (const route of [
    `/venues/${unassigned}`,
    `/venues/${unassigned}/screens`,
    `/venues/${foreign.venue}`,
    `/notices/${foreign.notice}`,
    `/notices/${foreign.notice}/publish`,
    `/publications/${foreign.publication}`,
    `/venues/${assigned.id}/settings`,
    '/venues/new',
    '/campaigns/new',
    '/media',
    '/members',
    '/history',
  ]) {
    await visit(page, `${base}${route}`);
    await expectNothing(page);
    await visit(page, base);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      t('nav.venues'),
    );
  }
  await visit(page, `/organizations/${other.id}/venues/${foreign.venue}`);
  await expectNothing(page);
});

test('an administrator cannot open drafts of another organization', async ({
  page,
}) => {
  await signInAs(page, 'access-administrator', { mfa: true });
  await expect(page.getByRole('link', { name: 'Shown venue' })).toBeVisible();
  for (const route of [
    `/organizations/${own.id}/notices/${foreign.notice}`,
    `/organizations/${other.id}/notices/${foreign.notice}`,
  ]) {
    await visit(page, route);
    await expectNothing(page);
  }
});

test('an operator needs a grant and then only reads', async ({ page }) => {
  const operator = await signIn('operator', true);
  const { operator: self } = await operator.json<{ operator: { id: string } }>(
    'GET',
    '/me',
  );
  await signInAs(page, 'operator', { mfa: true });
  await expect(
    page.getByRole('heading', { name: t('operator.title') }),
  ).toBeVisible();
  await expect(page.getByText(self.id)).toBeVisible();
  await visit(page, `/organizations/${own.id}`);
  await expectNothing(page);

  const grant = await own.administrator.json<{ id: string }>(
    'POST',
    '/access-grants',
    { operatorId: self.id, expiresAt: inHours(1) },
  );
  await page.reload();
  // The page signs in again by itself, because the provider knows the person.
  await expect(page.getByText(t('operator.readOnly'))).toBeVisible();
  await page.getByRole('link', { name: 'Shown venue' }).click();
  await expect(
    page.getByRole('heading', { name: t('venue.notices') }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: t('notice.new') })).toHaveCount(
    0,
  );
  await own.administrator.fetch('DELETE', `/access-grants/${grant.id}`);
  await page.getByRole('link', { name: t('venue.screens') }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('Lobby')).toHaveCount(0);
});

test('pairing, replay of a code and revocation', async ({ page }) => {
  const [screenId] = assigned.screenIds;
  await signInAs(page, 'access-administrator', { mfa: true });
  await page.getByRole('link', { name: 'Shown venue' }).click();
  await page.getByRole('link', { name: t('venue.screens') }).click();
  await page.getByRole('link', { name: 'Lobby' }).click();
  await page.getByRole('button', { name: t('pairing.create') }).click();
  const shown = await page.locator('.pairing-code').innerText();
  const code = /[0-9A-Z]{5}-[0-9A-Z]{5}/.exec(shown)?.[0] ?? '';

  // The person confirms the fingerprint that the device shows.
  const device = new SimulatedDevice();
  await device.claim(code);
  await expect(page.locator('.fingerprint')).toHaveText(device.fingerprint);
  await expect(device.connect()).rejects.toThrow('binding_pending');
  await page.getByRole('button', { name: t('pairing.match') }).click();
  await expect(page.getByText(t('pairing.confirmed'))).toBeVisible();
  await device.connect();
  await device.heartbeat(await device.synchronize(() => true));

  await expect(new SimulatedDevice().claim(code)).rejects.toThrow('404');

  // Another device with a wrong fingerprint is refused.
  await page.getByRole('button', { name: t('pairing.create') }).click();
  await expect(page.locator('.pairing-code')).not.toHaveText(shown);
  const second = /[0-9A-Z]{5}-[0-9A-Z]{5}/.exec(
    await page.locator('.pairing-code').innerText(),
  )?.[0];
  const stranger = new SimulatedDevice();
  await stranger.claim(second ?? '');
  await page.getByRole('button', { name: t('pairing.noMatch') }).click();
  await expect(page.getByText(t('pairing.revoked'))).toBeVisible();
  await expect(stranger.connect()).rejects.toThrow('binding_revoked');

  await page.getByRole('button', { name: t('revoke.action') }).click();
  await page.getByLabel(t('revoke.compromised')).check();
  await page
    .getByRole('button', { name: t('revoke.confirm'), exact: true })
    .click();
  await expect(page.getByText(t('pairing.noDevice'))).toBeVisible();
  await expect(device.heartbeat(null)).rejects.toThrow('binding_revoked');

  const { items } = await own.administrator.json<{
    items: { revocationReason: string }[];
  }>('GET', `/screens/${screenId}/bindings`);
  expect(items.map(({ revocationReason }) => revocationReason).sort()).toEqual([
    'compromised',
    'other',
  ]);
  await page.getByRole('link', { name: t('nav.history') }).click();
  await expect(card(page, t('audit.binding.revoked'))).toHaveCount(2);
});
