import { expect, test } from '@playwright/test';
import {
  createTenant,
  createVenue,
  publishNotice,
  venueBody,
  type Tenant,
} from '../src/client.ts';
import { card, signInAs, textsIn } from '../src/console.ts';

test.describe.configure({ mode: 'default' });

const t = textsIn('en');
let tenant: Tenant;

test.beforeAll(async () => {
  tenant = await createTenant('time');
});

test('local times that happen twice or never', async ({ page }) => {
  // New York turns the clock back on 1 November and forward on 14 March.
  const { id } = await createVenue(
    tenant,
    venueBody('New York venue', { timeZone: 'America/New_York' }),
    ['Lobby'],
  );
  await signInAs(page, 'time-editor', {
    path: `/organizations/${tenant.id}/venues/${id}/notices/new`,
  });
  await page.getByLabel(t('notice.title')).fill('Clock change');
  await page.getByLabel(t('notice.body'), { exact: true }).fill('Text');
  const starts = page.getByLabel(t('time.starts'));
  const ends = page.getByLabel(t('time.ends'));
  const save = page.getByRole('button', { name: t('notice.save') });

  await starts.fill('2027-03-14T02:30');
  await ends.fill('2027-11-07T01:30');
  await save.click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText(t('field.time_skipped'));
  await expect(alert).toContainText(t('field.time_ambiguous'));

  await starts.fill('2027-03-14T03:30');
  const choice = page.getByRole('group', { name: t('time.repeated') });
  await choice.getByLabel(t('time.second', { offset: 'EST' })).check();
  await save.click();
  await expect(page.locator('.message.success')).toBeVisible();
  const noticeId = page.url().split('/').at(-1);
  const saved = () =>
    tenant.editor.json<{ revision: { startsAt: string; endsAt: string } }>(
      'GET',
      `/notices/${noticeId}`,
    );
  expect((await saved()).revision).toMatchObject({
    startsAt: '2027-03-14T07:30:00.000Z',
    endsAt: '2027-11-07T06:30:00.000Z',
  });

  await choice.getByLabel(t('time.first', { offset: 'EDT' })).check();
  await save.click();
  await expect
    .poll(async () => (await saved()).revision.endsAt)
    .toBe('2027-11-07T05:30:00.000Z');
});

test('a new venue zone warns about current publications', async ({ page }) => {
  const { id, screenIds } = await createVenue(
    tenant,
    venueBody('Moving venue'),
    ['Lobby'],
  );
  await publishNotice(tenant.administrator, id, screenIds, {
    title: 'Moves along',
  });
  await signInAs(page, 'time-administrator', {
    mfa: true,
    path: `/organizations/${tenant.id}/venues/${id}/settings`,
  });
  await page.getByLabel(t('venue.timeZone')).selectOption('Europe/Paris');
  await expect(page.getByText(t('venue.zoneChange'))).toBeVisible();
  await expect(page.getByText(/^Moves along: starts .+ GMT\+1$/)).toBeVisible();
});

test('review shows conflicts, offline screens and a changed group', async ({
  page,
}) => {
  const { id, screenIds } = await createVenue(
    tenant,
    venueBody('Group venue'),
    ['Lobby', 'Garage'],
  );
  const [lobby, garage] = screenIds as [string, string];
  await publishNotice(tenant.administrator, id, [lobby], {
    title: 'Already there',
  });
  const group = await tenant.administrator.json<{
    id: string;
    version: number;
  }>('POST', `/venues/${id}/groups`, { name: 'Some', screenIds: [lobby] });
  const draft = await tenant.editor.json<{ id: string }>(
    'POST',
    `/venues/${id}/notices`,
    {
      title: 'For the group',
      body: 'Text',
      priority: 'normal',
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    },
  );
  await signInAs(page, 'time-editor', {
    path: `/organizations/${tenant.id}/notices/${draft.id}/publish`,
  });
  const choose = page.getByLabel(t('publish.group'));
  const review = page.getByRole('button', { name: t('publish.review') });
  await choose.selectOption('Some');
  await review.click();
  await expect(card(page, 'Lobby')).toContainText('Already there');
  await expect(
    page.getByText(t('publish.offline', { count: 1, screens: 'Lobby' })),
  ).toBeVisible();

  // Someone else changes the group during the review.
  await tenant.administrator.fetch(
    'PATCH',
    `/groups/${group.id}`,
    { screenIds: [lobby, garage] },
    { 'If-Match': `"${group.version}"` },
  );
  await page
    .getByRole('button', { name: t('publish.confirm', { count: 1 }) })
    .click();
  await expect(page.getByRole('alert')).toContainText(
    t('error.target_group_changed'),
  );
  await choose.selectOption('Some');
  await expect(page.getByLabel('Garage')).toBeChecked();
  await review.click();
  await page
    .getByRole('button', { name: t('publish.confirm', { count: 2 }) })
    .click();
  await expect(card(page, 'Garage')).toContainText(t('delivery.pending'));
});
