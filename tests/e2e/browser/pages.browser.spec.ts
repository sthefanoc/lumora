import path from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { Locale } from '@lumora/contracts';
import {
  createTenant,
  createVenue,
  inHours,
  publishNotice,
  signIn,
  venueBody,
} from '../src/client.ts';
import { signInAs, textsIn, type ConsoleKey } from '../src/console.ts';
import { SimulatedDevice } from '../src/device.ts';
import { uploadPicture } from '../src/media.ts';

// Every page and dialog in every language: automated WCAG 2.2 AA rules, no
// scrolling sideways on a small phone, no message key on the page.

const locales: readonly Locale[] = ['pt-BR', 'en', 'es', 'fr'];

/** Set it to keep a picture of every page for a visual review. */
const pictures = process.env.E2E_PICTURES;

// One preparation for all tests of this file.
test.describe.configure({ mode: 'default' });

interface View {
  name: string;
  path: string;
  /** Opens a dialog or shows errors. */
  open?: (page: Page, t: ReturnType<typeof textsIn>) => Promise<void>;
}

let views: View[];
let organization: string;

const press =
  (key: ConsoleKey) => (page: Page, t: ReturnType<typeof textsIn>) =>
    page
      .getByRole('button', { name: t(key), exact: true })
      .first()
      .click();

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tenant = await createTenant('pages');
  const { administrator } = tenant;
  organization = `/organizations/${tenant.id}`;
  const picture = await uploadPicture(administrator, [1200, 960], inHours(500));
  const logo = await uploadPicture(administrator, [600, 300]);
  const venue = await createVenue(
    tenant,
    venueBody('Residencial Jardim das Acácias', {
      hours: [
        { day: 1, open: '08:00', close: '22:00' },
        { day: 6, open: '20:00', close: '02:00' },
      ],
    }),
    ['Elevador social do bloco A', 'Garagem', 'Portaria'],
  );
  const [first, second, third] = venue.screenIds as [string, string, string];
  await administrator.fetch('POST', `/venues/${venue.id}/groups`, {
    name: 'Bloco A',
    screenIds: [first, second],
  });
  const device = new SimulatedDevice();
  await device.pair(tenant, first);
  await device.heartbeat(await device.synchronize(() => true));
  // Another device waits for its confirmation.
  const { code } = await administrator.json<{ code: string }>(
    'POST',
    `/screens/${second}/pairings`,
    {},
  );
  await new SimulatedDevice().claim(code);

  const current = await publishNotice(administrator, venue.id, [first, third], {
    priority: 'priority',
  });
  const ended = await publishNotice(administrator, venue.id, [first, second]);
  await administrator.fetch(
    'POST',
    `/publications/${ended.id}/withdraw`,
    { reason: 'incorrect' },
    { 'Idempotency-Key': crypto.randomUUID() },
  );
  const campaigns: string[] = [];
  for (const name of ['Padaria do bairro', 'Academia']) {
    const { id, revision } = await administrator.json<{
      id: string;
      revision: { id: string };
    }>('POST', '/campaigns', {
      name,
      assetId: name === 'Academia' ? logo.id : picture.id,
      position: 1,
      startsAt: inHours(-1),
      endsAt: inHours(100),
    });
    campaigns.push(id);
    if (campaigns.length === 1) {
      await administrator.fetch('POST', `/campaigns/${id}/approve`, {
        revisionId: revision.id,
      });
    }
  }
  await administrator.fetch('POST', '/memberships', {
    name: 'Guilherme Convidado',
    role: 'editor',
    venueIds: [venue.id],
  });
  const operator = await signIn('operator', true);
  const { operator: self } = await operator.json<{ operator: { id: string } }>(
    'GET',
    '/me',
  );
  await administrator.fetch('POST', '/access-grants', {
    operatorId: self.id,
    expiresAt: inHours(2),
  });

  const venuePath = `/venues/${venue.id}`;
  views = [
    { name: 'venues', path: '' },
    { name: 'venue-new', path: '/venues/new' },
    {
      name: 'venue-new-errors',
      path: '/venues/new',
      open: async (page, t) => {
        await press('venue.create')(page, t);
        await expect(page.getByRole('alert')).toBeVisible();
      },
    },
    { name: 'notices', path: venuePath },
    { name: 'publications', path: `${venuePath}/publications` },
    { name: 'screens', path: `${venuePath}/screens` },
    {
      name: 'screen-new',
      path: `${venuePath}/screens`,
      open: press('screen.new'),
    },
    {
      name: 'group-new',
      path: `${venuePath}/screens`,
      open: press('group.new'),
    },
    { name: 'venue-settings', path: `${venuePath}/settings` },
    { name: 'notice-new', path: `${venuePath}/notices/new` },
    {
      name: 'notice-errors',
      path: `${venuePath}/notices/new`,
      open: async (page, t) => {
        await page.getByLabel(t('notice.title')).fill('<b>Oi</b>');
        await press('notice.save')(page, t);
        await expect(page.getByRole('alert')).toBeVisible();
      },
    },
    { name: 'notice', path: `/notices/${current.noticeId}` },
    {
      name: 'publish',
      path: `/notices/${current.noticeId}/publish`,
    },
    {
      name: 'publish-review',
      path: `/notices/${ended.noticeId}/publish`,
      open: async (page, t) => {
        await page.getByRole('checkbox').first().check();
        await page.getByRole('checkbox').last().check();
        await press('publish.review')(page, t);
        await expect(page.locator('#review-title')).toBeVisible();
      },
    },
    { name: 'publication', path: `/publications/${current.id}` },
    {
      name: 'withdraw',
      path: `/publications/${current.id}`,
      open: press('withdraw.action'),
    },
    { name: 'publication-ended', path: `/publications/${ended.id}` },
    { name: 'screen-paired', path: `/screens/${first}` },
    {
      name: 'screen-revoke',
      path: `/screens/${first}`,
      open: press('revoke.action'),
    },
    { name: 'screen-pending', path: `/screens/${second}` },
    {
      name: 'screen-code',
      path: `/screens/${third}`,
      open: async (page, t) => {
        await press('pairing.create')(page, t);
        await expect(page.locator('.pairing-code')).toBeVisible();
      },
    },
    { name: 'campaigns', path: '/campaigns' },
    { name: 'campaign-new', path: '/campaigns/new' },
    { name: 'campaign-approved', path: `/campaigns/${campaigns[0]}` },
    { name: 'campaign-pending', path: `/campaigns/${campaigns[1]}` },
    {
      name: 'campaign-approve',
      path: `/campaigns/${campaigns[1]}`,
      open: press('approval.approve'),
    },
    { name: 'campaign-publish', path: `/campaigns/${campaigns[0]}/publish` },
    { name: 'media', path: '/media' },
    { name: 'members', path: '/members' },
    { name: 'member-new', path: '/members', open: press('member.invite') },
    { name: 'grant-new', path: '/members', open: press('grant.new') },
    { name: 'history', path: '/history' },
    { name: 'not-found', path: '/nothing' },
  ];
});

/** Changes the address inside the page, which keeps the sign-in. */
async function open(page: Page, address: string): Promise<void> {
  await page.evaluate((next) => {
    history.pushState(null, '', next);
    dispatchEvent(new PopStateEvent('popstate'));
  }, address);
}

async function settle(page: Page): Promise<void> {
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('.loading')).toHaveCount(0);
}

/** Returns what is wrong, so that one run lists every page. */
async function inspect(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  // A key looks like `venue.new`. No authored text of the test does.
  const text = await page.locator('body').innerText();
  return [
    ...violations.flatMap(({ id, nodes }) =>
      nodes.map(({ target }) => `${id}: ${target.join(' ')}`),
    ),
    ...(text.match(/\b[a-z]+[A-Za-z]*\.[a-z][A-Za-z_]+\b/g) ?? []),
  ];
}

/** Content wider than a phone, except where it scrolls by design. */
const tooWide = (page: Page) =>
  page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    return [...document.querySelectorAll('body *')]
      .filter(
        (element) =>
          !element.closest(
            '.preview-frame, .visually-hidden, .skip-link, .language > span',
          ) &&
          (element.getBoundingClientRect().right > limit + 1 ||
            element.scrollWidth > element.clientWidth + 1) &&
          getComputedStyle(element).display !== 'inline' &&
          !element.matches('input, select, option'),
      )
      .map((element) => element.outerHTML.slice(0, 120));
  });

for (const locale of locales) {
  test(`every page of an administrator in ${locale}`, async ({ page }) => {
    test.setTimeout(300_000);
    const t = textsIn(locale);
    await signInAs(page, 'pages-administrator', { mfa: true });
    await page.getByRole('combobox').first().selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);

    // A form with changes asks before it is left.
    page.on('dialog', (dialog) => void dialog.accept());
    const problems: string[] = [];
    const note = (name: string, found: string[]) =>
      problems.push(...found.map((problem) => `${name}: ${problem}`));
    for (const { name, path: route, open: action } of views) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await open(page, `${organization}${route}`);
      await settle(page);
      await action?.(page, t);
      note(name, await inspect(page));
      await keep(page, `${name}.${locale}.desktop`);

      await page.setViewportSize({ width: 320, height: 640 });
      note(name, await tooWide(page));
      await keep(page, `${name}.${locale}.phone`);
      await open(page, organization);
      await settle(page);
    }
    expect(problems).toEqual([]);
  });
}

test('pages of an operator and before the sign-in', async ({ page }) => {
  for (const address of ['/', '/invitations#token=x']) {
    await page.goto(address);
    await settle(page);
    expect(await inspect(page), address).toEqual([]);
    await keep(page, address === '/' ? 'sign-in.en' : 'invitation-first.en');
  }
  await signInAs(page, 'operator', { mfa: false, path: '/operator' });
  await settle(page);
  expect(await inspect(page), 'multi-factor').toEqual([]);
  await keep(page, 'multi-factor.en');
  await page.getByRole('main').getByRole('button').click();
  await page.getByRole('button', { name: 'operator', exact: true }).click();
  await settle(page);
  await expect(page.getByText('Organization pages').first()).toBeVisible();
  expect(await inspect(page), 'operator').toEqual([]);
  await keep(page, 'operator.en');
  await open(page, '/invitations#token=x');
  await settle(page);
  expect(await inspect(page), 'invitation').toEqual([]);
  await keep(page, 'invitation.en');
});

async function keep(page: Page, name: string): Promise<void> {
  if (!pictures) return;
  // Pictures and media addresses arrive after the text.
  await page.waitForTimeout(400);
  await page.screenshot({
    path: path.join(pictures, `${name}.png`),
    fullPage: true,
  });
}
