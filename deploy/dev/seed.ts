import { expectSuccess, signIn } from './environment.ts';

/** Creates both organizations through the API, as their users would. */
export async function seed(): Promise<void> {
  const operator = await signIn('operator', true);
  const { items } = await expectSuccess<{ items: unknown[] }>(
    operator,
    'GET',
    '/organizations',
  );
  if (items.length > 0) {
    console.log('Organizations exist, nothing to seed');
    return;
  }
  await seedOrganization(operator, 'Aurora', 'aurora');
  await seedOrganization(operator, 'Horizonte', 'horizonte');
  console.log('Seeded the organizations Aurora and Horizonte');
}

async function seedOrganization(
  operator: string,
  name: string,
  prefix: string,
): Promise<void> {
  const administrator = await signIn(`${prefix}-administrator`, true);
  const editor = await signIn(`${prefix}-editor`, false);

  const organization = await expectSuccess<{
    administratorInvitation: { link: string };
  }>(operator, 'POST', '/organizations', {
    name,
    administratorName: `${name} administrator`,
  });
  await accept(administrator, organization.administratorInvitation.link);

  // The editor is assigned to the first venue only.
  const venueIds: string[] = [];
  for (const venueName of [`${name} Residence`, `${name} Offices`]) {
    const venue = await expectSuccess<{ id: string }>(
      administrator,
      'POST',
      '/venues',
      {
        name: venueName,
        timeZone: 'America/Sao_Paulo',
        locale: 'pt-BR',
        hours: 'always',
        branding: { name: venueName, logoDigest: null },
      },
    );
    venueIds.push(venue.id);
    const screenIds: string[] = [];
    for (const placement of ['Lobby', 'Elevator']) {
      const screen = await expectSuccess<{ id: string }>(
        administrator,
        'POST',
        `/venues/${venue.id}/screens`,
        { placement, orientation: 'portrait' },
      );
      screenIds.push(screen.id);
    }
    await expectSuccess(administrator, 'POST', `/venues/${venue.id}/groups`, {
      name: 'All screens',
      screenIds,
    });
  }
  const membership = await expectSuccess<{ invitationLink: string }>(
    administrator,
    'POST',
    '/memberships',
    { name: `${name} editor`, role: 'editor', venueIds: [venueIds[0]] },
  );
  await accept(editor, membership.invitationLink);
}

function accept(person: string, link: string): Promise<unknown> {
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get('token');
  return expectSuccess(person, 'POST', '/invitations/accept', { token });
}
