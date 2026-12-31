import { expect, test, type Page } from '@playwright/test';
import { card, fillTime, identify, signInAs, textsIn } from '../src/console.ts';
import { SimulatedDevice } from '../src/device.ts';

// Everything from an empty platform to a withdrawn notice, only through the
// console. The devices are SIMULATED: see src/device.ts.

const t = textsIn('en');
const zone = 'America/Sao_Paulo';

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) =>
  page.getByRole('link', { name, exact: true });

/** The dialog with this name. */
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });

test('from a new organization to a withdrawn notice', async ({ browser }) => {
  test.setTimeout(180_000);
  const person = async () => (await browser.newContext()).newPage();

  // An operator creates the organization.
  const operator = await person();
  await signInAs(operator, 'operator', { mfa: true });
  await button(operator, t('operator.newOrganization')).click();
  const creation = dialog(operator, t('operator.newOrganization'));
  await creation
    .getByLabel(t('operator.organizationName'))
    .fill('Condomínio Aurora');
  await creation.getByLabel(t('operator.administratorName')).fill('Ana Lima');
  await creation.getByRole('button', { name: t('operator.create') }).click();
  const invitation = await operator
    .getByLabel(t('member.link'), { exact: true })
    .inputValue();

  // The administrator accepts without MFA, and is then led to it.
  const administrator = await person();
  await signInAs(administrator, 'onboarding-administrator', {
    path: invitation,
  });
  await button(administrator, t('invitation.accept')).click();
  await expect(
    administrator.getByRole('heading', { name: t('mfa.title') }),
  ).toBeVisible();
  await button(administrator, t('mfa.action')).click();
  await identify(administrator, 'onboarding-administrator', true);
  await expect(administrator.getByText(t('venue.none'))).toBeVisible();
  // The token of an invitation works once.
  const late = await person();
  await signInAs(late, 'other-editor', { path: invitation });
  await button(late, t('invitation.accept')).click();
  await expect(late.getByRole('alert')).toContainText(t('invitation.invalid'));

  // Venue, screens and a group.
  await link(administrator, t('venue.new')).click();
  await administrator.getByLabel(t('venue.name')).fill('Torre Norte');
  await administrator
    .getByLabel(t('venue.brandingName'))
    .fill('Residencial Aurora');
  await administrator.getByLabel(t('venue.timeZone')).selectOption(zone);
  await administrator.getByLabel(t('venue.locale')).selectOption('pt-BR');
  await button(administrator, t('venue.create')).click();
  for (const placement of ['Lobby', 'Garage']) {
    await button(administrator, t('screen.new')).click();
    const adding = dialog(administrator, t('screen.new'));
    await adding.getByLabel(t('screen.placement')).fill(placement);
    await adding.getByRole('button', { name: t('common.save') }).click();
    await expect(link(administrator, placement)).toBeVisible();
  }
  await button(administrator, t('group.new')).click();
  const group = dialog(administrator, t('group.new'));
  await group.getByLabel(t('group.name')).fill('Everywhere');
  await group.getByLabel('Lobby').check();
  await group.getByLabel('Garage').check();
  await group.getByRole('button', { name: t('common.save') }).click();
  await expect(card(administrator, 'Everywhere')).toContainText('Garage');

  // Pairs a device per screen and compares the fingerprint.
  const devices: SimulatedDevice[] = [];
  for (const placement of ['Lobby', 'Garage']) {
    await link(administrator, placement).click();
    await button(administrator, t('pairing.create')).click();
    const code = /[0-9A-Z]{5}-[0-9A-Z]{5}/.exec(
      await administrator.locator('.pairing-code').innerText(),
    )?.[0];
    const device = new SimulatedDevice();
    await device.claim(code ?? '');
    await expect(administrator.locator('.fingerprint')).toHaveText(
      device.fingerprint,
    );
    await button(administrator, t('pairing.match')).click();
    await expect(administrator.getByText(t('pairing.confirmed'))).toBeVisible();
    await device.connect();
    await device.heartbeat(await device.synchronize(() => true));
    devices.push(device);
    await link(administrator, t('venue.screens')).click();
  }

  // Invites an editor for this venue only.
  await link(administrator, t('nav.members')).click();
  await button(administrator, t('member.invite')).click();
  const invite = dialog(administrator, t('member.invite'));
  await invite.getByLabel(t('member.name'), { exact: true }).fill('Edu Souza');
  await invite.getByLabel('Torre Norte').check();
  await invite.getByRole('button', { name: t('member.createLink') }).click();
  const editorLink = await administrator
    .getByLabel(t('member.link'), { exact: true })
    .inputValue();
  const editor = await person();
  await signInAs(editor, 'onboarding-editor', { path: editorLink });
  await button(editor, t('invitation.accept')).click();
  await link(editor, 'Torre Norte').click();

  // Publishes a notice to the group.
  await link(editor, t('notice.new')).click();
  await editor.getByLabel(t('notice.title')).fill('Piscina fechada');
  await editor
    .getByLabel(t('notice.body'), { exact: true })
    .fill('Volta na sexta-feira.');
  await fillTime(
    editor.getByLabel(t('time.ends')),
    Date.now() + 48 * 60 * 60 * 1000,
    zone,
  );
  await button(editor, t('notice.continue')).click();
  await editor.getByLabel(t('publish.group')).selectOption('Everywhere');
  await expect(editor.getByLabel('Garage')).toBeChecked();
  await button(editor, t('publish.review')).click();
  await button(editor, t('publish.confirm', { count: 2 })).click();
  for (const device of devices) {
    const manifest = await device.synchronize(
      ({ items }) => items.length === 1,
    );
    expect(manifest.items[0]).toMatchObject({ title: 'Piscina fechada' });
    await device.heartbeat(manifest);
  }
  await expect(card(editor, 'Lobby')).toContainText(t('delivery.active'));
  await expect(card(editor, 'Garage')).toContainText(t('delivery.active'));

  // Corrects the text and takes it from one screen.
  await link(editor, t('publication.correct')).click();
  await editor
    .getByLabel(t('notice.body'), { exact: true })
    .fill('Volta no sábado.');
  await button(editor, t('notice.continue')).click();
  await editor.getByLabel('Garage').uncheck();
  await button(editor, t('publish.review')).click();
  await expect(editor.getByText(t('publish.replaces'))).toBeVisible();
  await expect(
    editor.getByText(t('publish.removed', { screens: 'Garage' })),
  ).toBeVisible();
  await button(editor, t('publish.confirm', { count: 1 })).click();
  const [lobby, garage] = devices as [SimulatedDevice, SimulatedDevice];
  const corrected = await lobby.synchronize(({ items }) =>
    items.some((item) => 'body' in item && item.body === 'Volta no sábado.'),
  );
  expect(corrected.items).toHaveLength(1);
  await lobby.heartbeat(corrected);
  await garage.heartbeat(
    await garage.synchronize(({ items }) => items.length === 0),
  );
  await expect(card(editor, 'Lobby')).toContainText(t('delivery.active'));

  // Withdraws it.
  await button(editor, t('withdraw.action')).click();
  const withdrawal = dialog(editor, t('withdraw.title'));
  await withdrawal.getByLabel(t('withdraw.outdated')).check();
  await withdrawal.getByRole('button', { name: t('withdraw.confirm') }).click();
  await lobby.heartbeat(
    await lobby.synchronize(({ items }) => items.length === 0),
  );
  await expect(card(editor, 'Lobby')).toContainText(t('removal.active'));

  // The history names the people and the actions.
  await link(administrator, t('nav.history')).click();
  await administrator
    .getByLabel(t('history.action'))
    .selectOption(t('audit.publication.withdrawn'));
  await button(administrator, t('history.apply')).click();
  await expect(
    card(administrator, t('audit.publication.withdrawn')),
  ).toContainText('Edu Souza');
  await expect(administrator.locator('.card')).toHaveCount(1);

  for (const page of [operator, administrator, late, editor]) {
    await page.context().close();
  }
});
