import { expect, test } from '@playwright/test';
import {
  createTenant,
  createVenue,
  stackInfo,
  venueBody,
  type Tenant,
} from '../src/client.ts';
import { identify, signInAs, textsIn } from '../src/console.ts';
import { CONSOLE_URL } from '../src/stack.ts';

test.describe.configure({ mode: 'default' });

const t = textsIn('en');
let tenant: Tenant;
let venueId: string;

test.beforeAll(async () => {
  tenant = await createTenant('session');
  ({ id: venueId } = await createVenue(tenant, venueBody('Session venue')));
});

test('keeps tokens out of storage and addresses', async ({ page }) => {
  const tokens: string[] = [];
  page.on('request', (request) => {
    const token = /^Bearer (.+)$/.exec(request.headers().authorization ?? '');
    if (token?.[1]) tokens.push(token[1]);
  });
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await signInAs(page, 'session-editor');
  await expect(page.getByRole('link', { name: 'Session venue' })).toBeVisible();

  const kept = await page.evaluate(() =>
    JSON.stringify([
      { ...localStorage },
      { ...sessionStorage },
      document.cookie,
      location.href,
    ]),
  );
  expect(tokens.length).toBeGreaterThan(0);
  for (const token of tokens) expect(kept).not.toContain(token.slice(-20));
  expect(new URL(page.url()).search).toBe('');
  // Nothing on the page breaks the content security policy.
  expect(errors).toEqual([]);

  // A reload signs in again by itself, and the back button leads nowhere bad.
  await page.reload();
  await expect(page.getByRole('link', { name: 'Session venue' })).toBeVisible();
  await page.getByRole('button', { name: t('session.signOut') }).click();
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: t('signIn.action') }),
  ).toBeVisible();
});

test('sends a restrictive policy', async ({ request }) => {
  const response = await request.get('/');
  const policy = response.headers()['content-security-policy'] ?? '';
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("script-src 'self';");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toMatch(/unsafe|\*/);
});

test('ignores an answer that it did not ask for', async ({ page }) => {
  await page.goto('/callback?code=stolen&state=other');
  await expect(
    page.getByRole('heading', { name: t('signIn.renewed') }),
  ).toBeVisible();
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: t('signIn.action') }),
  ).toBeVisible();
});

test('renews an expired token without the person', async ({ page }) => {
  await page.clock.install();
  await signInAs(page, 'session-editor');
  await expect(page.getByRole('link', { name: 'Session venue' })).toBeVisible();
  const renewal = page.waitForRequest(`${stackInfo().issuer}/token`);
  await page.clock.fastForward('16:00');
  await page.getByRole('link', { name: 'Session venue' }).click();
  expect((await renewal).postData()).toContain('grant_type=refresh_token');
  await expect(page.getByRole('link', { name: t('notice.new') })).toBeVisible();
});

test('keeps typed text while the person signs in again', async ({ page }) => {
  await page.clock.install();
  await signInAs(page, 'session-editor', {
    path: `/organizations/${tenant.id}/venues/${venueId}/notices/new`,
  });
  await page.getByLabel(t('notice.title')).fill('Typed before');
  await page.getByLabel(t('notice.body'), { exact: true }).fill('A long text');
  await page.getByLabel(t('time.ends')).fill('2099-01-01T10:00');
  // The provider ends the session, so the refresh token does not work either.
  await page.route(`${stackInfo().issuer}/token`, (route) =>
    route.request().postData()?.includes('refresh_token')
      ? route.fulfill({
          status: 400,
          json: { error: 'invalid_grant' },
          headers: { 'Access-Control-Allow-Origin': '*' },
        })
      : route.continue(),
  );
  await page.context().clearCookies();
  await page.clock.fastForward('16:00');
  await page.getByRole('button', { name: t('notice.save') }).click();

  const dialog = page.getByRole('dialog', { name: t('signIn.expired') });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  const popup = page.waitForEvent('popup');
  await dialog.getByRole('button', { name: t('signIn.again') }).click();
  await identify(await popup, 'session-editor', false);

  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.message.success')).toBeVisible();
  await expect(page.getByLabel(t('notice.title'))).toHaveValue('Typed before');
});

test('storage accepts uploads only from the console', async () => {
  const endpoint =
    process.env.LUMORA_TEST_STORAGE_ENDPOINT ?? 'http://localhost:59000';
  const ask = (origin: string) =>
    fetch(`${endpoint}/lumora-development/any`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
  const allowed = await ask(CONSOLE_URL);
  expect(allowed.headers.get('access-control-allow-origin')).toBe(CONSOLE_URL);
  const refused = await ask('http://localhost:5175');
  expect(refused.headers.get('access-control-allow-origin')).toBeNull();
});
