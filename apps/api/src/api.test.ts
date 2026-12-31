import pg from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  acceptInvitation,
  invitationToken,
  TestService,
  unknownId,
  venueBody,
  type Client,
  type RequestOptions,
  type Tenant,
} from './testing.ts';
import { TestDevice } from './devices/testing.ts';

let service: TestService;
/** Superuser connection that only moves time and inspects results. */
let admin: pg.Client;
let operator: Client;
let operatorId: string;
let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  service = await TestService.start();
  admin = new pg.Client({ connectionString: service.database.adminUrl });
  await admin.connect();
  operatorId = await service.addOperator('operator');
  operator = service.client('operator');
  a = await service.createTenant(operator, 'a');
  b = await service.createTenant(operator, 'b');
}, 60_000);

afterAll(async () => {
  await admin.end();
  await service.stop();
});

const inHours = (hours: number) =>
  new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

const notFound = {
  status: 404,
  body: { code: 'not_found', fieldErrors: [] },
};
const forbidden = { status: 403, body: { code: 'forbidden' } };
const mfaRequired = { status: 403, body: { code: 'mfa_required' } };
const invalid = (path: string, code: string) => ({
  status: 422,
  body: { code: 'invalid_request', fieldErrors: [{ path, code }] },
});

const ids = (page: { items: { id: string }[] }) =>
  page.items.map(({ id }) => id);

/** All requests that address one tenant resource by ID. */
const resourceRequests = (
  tenant: Tenant,
  index: 0 | 1,
): [string, string, RequestOptions?][] => {
  const match = { headers: { 'if-match': '"1"' } };
  const venue = `/venues/${tenant.venues[index]}`;
  const screen = `/screens/${tenant.screens[index]}`;
  const group = `/groups/${tenant.groups[index]}`;
  return [
    ['GET', venue],
    ['PATCH', venue, { body: { name: 'x' }, ...match }],
    ['GET', `${venue}/screens`],
    [
      'POST',
      `${venue}/screens`,
      { body: { placement: 'x', orientation: 'portrait' } },
    ],
    ['GET', `${venue}/groups`],
    ['POST', `${venue}/groups`, { body: { name: 'x', screenIds: [] } }],
    ['GET', screen],
    ['PATCH', screen, { body: { placement: 'x' }, ...match }],
    ['PATCH', group, { body: { name: 'x' }, ...match }],
    ['DELETE', group, match],
  ];
};

const administrationRequests = (
  tenant: Tenant,
): [string, string, RequestOptions?][] => [
  [
    'PATCH',
    `/memberships/${tenant.editorMembershipId}`,
    { body: { role: 'editor' } },
  ],
  ['DELETE', `/memberships/${tenant.editorMembershipId}`],
];

describe('isolation between organizations', () => {
  it('answers 404 for every resource of another organization', async () => {
    for (const client of [a.administrator, a.editor]) {
      for (const [method, route, options] of resourceRequests(b, 0)) {
        for (const organization of [a.id, b.id]) {
          expect([
            method,
            route,
            await client.request(method, route, { ...options, organization }),
          ]).toMatchObject([method, route, notFound]);
        }
      }
    }
    for (const [method, route, options] of administrationRequests(b)) {
      expect(
        await a.administrator.request(method, route, options),
      ).toMatchObject(notFound);
    }
  });

  it('answers a forged organization like an unknown one', async () => {
    for (const route of [
      '/venues',
      '/memberships',
      '/access-grants',
      '/audit-events',
    ]) {
      for (const organization of [b.id, unknownId]) {
        expect(
          await a.administrator.request('GET', route, { organization }),
        ).toMatchObject(notFound);
      }
    }
    expect(
      await a.administrator.request('POST', '/venues', {
        body: venueBody('x'),
        organization: b.id,
      }),
    ).toMatchObject(notFound);
  });

  it('does not accept references to another organization', async () => {
    expect(
      await a.administrator.request('POST', '/memberships', {
        body: { name: 'x', role: 'editor', venueIds: [b.venues[0]] },
      }),
    ).toMatchObject(invalid('venueIds', 'reference_not_found'));
    expect(
      await a.administrator.request('POST', `/venues/${a.venues[0]}/groups`, {
        body: { name: 'x', screenIds: [b.screens[0]] },
      }),
    ).toMatchObject(invalid('screenIds', 'reference_not_found'));
  });

  it('left the other organization unchanged', async () => {
    for (const index of [0, 1] as const) {
      const venue = await b.administrator.expect(
        'GET',
        `/venues/${b.venues[index]}`,
      );
      expect(venue.version).toBe(1);
      const screens = await b.administrator.expect(
        'GET',
        `/venues/${b.venues[index]}/screens`,
      );
      expect(ids(screens)).toEqual([b.screens[index]]);
      const groups = await b.administrator.expect(
        'GET',
        `/venues/${b.venues[index]}/groups`,
      );
      expect(ids(groups)).toEqual([b.groups[index]]);
    }
  });

  it('answers malformed and unknown IDs with 404', async () => {
    for (const id of [unknownId, 'x', "1'--"]) {
      expect(
        await a.administrator.request(
          'GET',
          `/venues/${encodeURIComponent(id)}`,
        ),
      ).toMatchObject(notFound);
    }
  });
});

describe('editor', () => {
  it('reads assigned venues only', async () => {
    expect(ids(await a.editor.expect('GET', '/venues'))).toEqual([a.venues[0]]);
    const venue = `/venues/${a.venues[0]}`;
    expect(ids(await a.editor.expect('GET', `${venue}/screens`))).toEqual([
      a.screens[0],
    ]);
    expect(ids(await a.editor.expect('GET', `${venue}/groups`))).toEqual([
      a.groups[0],
    ]);
    await a.editor.expect('GET', `/screens/${a.screens[0]}`);
  });

  it('gets 404 for an unassigned venue of the same organization', async () => {
    for (const [method, route, options] of resourceRequests(a, 1)) {
      expect([
        method,
        route,
        await a.editor.request(method, route, options),
      ]).toMatchObject([method, route, notFound]);
    }
  });

  it('gets 403 for changes to an assigned venue', async () => {
    for (const [method, route, options] of resourceRequests(a, 0)) {
      if (method === 'GET') continue;
      expect([
        method,
        route,
        await a.editor.request(method, route, options),
      ]).toMatchObject([method, route, forbidden]);
    }
  });

  it('cannot administer the organization', async () => {
    for (const [method, route, options] of [
      ['GET', '/memberships'],
      ['POST', '/memberships', { body: { name: 'x', role: 'administrator' } }],
      ...administrationRequests(a),
      ['GET', '/access-grants'],
      [
        'POST',
        '/access-grants',
        { body: { operatorId, expiresAt: inHours(1) } },
      ],
      ['DELETE', `/access-grants/${unknownId}`],
      ['POST', '/venues', { body: venueBody('x') }],
      ['GET', '/audit-events'],
      ['GET', '/organizations'],
    ] as [string, string, RequestOptions?][]) {
      expect([
        method,
        route,
        await a.editor.request(method, route, options),
      ]).toMatchObject([method, route, forbidden]);
    }
  });

  it('follows a changed assignment on the next request', async () => {
    const route = `/memberships/${b.editorMembershipId}`;
    const change = (body: object) =>
      b.administrator.expect('PATCH', route, { body });
    await change({ venueIds: [b.venues[1]] });
    expect(ids(await b.editor.expect('GET', '/venues'))).toEqual([b.venues[1]]);
    await change({ venueIds: [] });
    expect(ids(await b.editor.expect('GET', '/venues'))).toEqual([]);
    await change({ venueIds: [b.venues[0]] });
  });
});

describe('administrator without MFA', () => {
  it('is asked for it on every organization route', async () => {
    const weak = service.client('a-administrator', { mfa: false });
    for (const [method, route, options] of [
      ...resourceRequests(a, 0),
      ...administrationRequests(a),
      ['GET', '/memberships'],
      ['GET', '/audit-events'],
      ['POST', '/venues', { body: venueBody('x') }],
    ] as [string, string, RequestOptions?][]) {
      expect([
        method,
        route,
        await weak.request(method, route, options),
      ]).toMatchObject([method, route, mfaRequired]);
    }
    expect(await weak.expect('GET', '/me')).toMatchObject({ mfa: false });
  });
});

describe('choice of the organization', () => {
  it('uses the only membership, and asks when there are several', async () => {
    const person = service.client('consultant', { mfa: false });
    expect(await person.request('GET', '/venues')).toMatchObject(notFound);
    for (const tenant of [a, b]) {
      const { invitationLink } = await tenant.administrator.expect(
        'POST',
        '/memberships',
        { body: { name: 'x', role: 'editor', venueIds: [tenant.venues[0]] } },
      );
      await acceptInvitation(person, invitationLink);
      if (tenant === a) {
        expect(ids(await person.expect('GET', '/venues'))).toEqual([
          a.venues[0],
        ]);
      }
    }
    expect(await person.request('GET', '/venues')).toMatchObject({
      status: 422,
      body: {
        code: 'organization_required',
        fieldErrors: [{ path: 'X-Organization-Id', code: 'required' }],
      },
    });
    for (const tenant of [a, b]) {
      const page = await person.expect('GET', '/venues', {
        organization: tenant.id,
      });
      expect(ids(page)).toEqual([tenant.venues[0]]);
    }
    const profile = await person.expect('GET', '/me');
    expect(profile.memberships).toMatchObject([
      { organizationId: a.id, organizationName: 'Organization a' },
      { organizationId: b.id, organizationName: 'Organization b' },
    ]);
  });

  it('rejects a malformed header', async () => {
    expect(
      await a.administrator.request('GET', '/venues', {
        organization: `${a.id}, ${b.id}`,
      }),
    ).toMatchObject(invalid('X-Organization-Id', 'invalid_value'));
  });
});

describe('console language', () => {
  it('starts with the browser language and is then stored', async () => {
    const person = service.client('traveller', { mfa: false });
    const french = { headers: { 'accept-language': 'fr-CA,fr;q=0.9' } };
    const spanish = { headers: { 'accept-language': 'es' } };
    const read = async (options: RequestOptions) =>
      (await person.expect('GET', '/me', options)).consoleLanguage;
    expect(await read(french)).toBe('fr');
    expect(await read(spanish)).toBe('fr');
    const body = { consoleLanguage: 'en' };
    expect(await person.expect('PATCH', '/me', { body })).toMatchObject(body);
    expect(await read(french)).toBe('en');
  });

  it('accepts only supported languages and no other field', async () => {
    expect(
      await a.editor.request('PATCH', '/me', {
        body: { consoleLanguage: 'de' },
      }),
    ).toMatchObject(invalid('consoleLanguage', 'invalid_value'));
    expect(
      await a.editor.request('PATCH', '/me', {
        body: { consoleLanguage: 'en', role: 'administrator' },
      }),
    ).toMatchObject(invalid('role', 'unknown_field'));
  });
});

describe('invitations', () => {
  const invite = (body: object = { name: 'x', role: 'editor' }) =>
    a.administrator.expect('POST', '/memberships', { body });
  const accept = (client: Client, link: string) =>
    client.request('POST', '/invitations/accept', {
      body: { token: invitationToken(link) },
    });

  it('work once, for seven days', async () => {
    const invitation = await invite();
    expect(invitation.status).toBe('invited');
    expect(invitation.invitationLink).toMatch(
      /^http:\/\/localhost:5173\/invitations#token=[\w-]{43}$/,
    );
    const days =
      (Date.parse(invitation.invitationExpiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7.001);

    const first = service.client('invited-1', { mfa: false });
    const second = service.client('invited-2', { mfa: false });
    expect(await accept(first, invitation.invitationLink)).toMatchObject({
      status: 200,
      body: { id: invitation.id, organizationId: a.id, role: 'editor' },
    });
    expect(await accept(second, invitation.invitationLink)).toMatchObject(
      notFound,
    );
  });

  it('expire', async () => {
    const { id, invitationLink } = await invite();
    await admin.query(
      `UPDATE invitations SET expires_at = now() - interval '1 second'
       WHERE membership_id = $1`,
      [id],
    );
    expect(
      await accept(service.client('late', { mfa: false }), invitationLink),
    ).toMatchObject(notFound);
  });

  it('end when the administrator removes the membership', async () => {
    const { id, invitationLink } = await invite();
    await a.administrator.expect('DELETE', `/memberships/${id}`);
    expect(
      await accept(service.client('late', { mfa: false }), invitationLink),
    ).toMatchObject(notFound);
  });

  it('do not change an existing membership', async () => {
    const { invitationLink } = await invite({
      name: 'x',
      role: 'administrator',
    });
    expect(await accept(a.editor, invitationLink)).toMatchObject({
      status: 409,
      body: { code: 'already_member' },
    });
    expect(await a.editor.request('GET', '/memberships')).toMatchObject(
      forbidden,
    );
  });

  it('answer an unknown token with 404', async () => {
    expect(
      await accept(a.editor, 'http://localhost/#token=unknown'),
    ).toMatchObject(notFound);
  });
});

describe('memberships', () => {
  it('list roles, venues and state', async () => {
    const { items } = await a.administrator.expect('GET', '/memberships');
    expect(items.slice(0, 2)).toMatchObject([
      {
        id: a.administratorMembershipId,
        role: 'administrator',
        status: 'active',
      },
      {
        id: a.editorMembershipId,
        name: 'Second Person',
        role: 'editor',
        status: 'active',
        venueIds: [a.venues[0]],
        invitationExpiresAt: null,
      },
    ]);
  });

  it('can be renamed without another change', async () => {
    const route = `/memberships/${a.editorMembershipId}`;
    const rename = (name: string) =>
      a.administrator.request('PATCH', route, { body: { name } });
    expect(await rename('Corrected Name')).toMatchObject({
      status: 200,
      body: { name: 'Corrected Name', role: 'editor', venueIds: [a.venues[0]] },
    });
    expect(await rename(' ')).toMatchObject(invalid('name', 'too_short'));
    expect(await rename('Second Person')).toMatchObject({ status: 200 });
    expect(
      await b.administrator.request('PATCH', route, { body: { name: 'x' } }),
    ).toMatchObject(notFound);
    expect(
      await a.editor.request('PATCH', route, { body: { name: 'x' } }),
    ).toMatchObject(forbidden);
  });

  it('take effect on the next request after removal', async () => {
    const { id, invitationLink } = await a.administrator.expect(
      'POST',
      '/memberships',
      { body: { name: 'x', role: 'administrator' } },
    );
    const leaving = service.client('leaving');
    await acceptInvitation(leaving, invitationLink);
    await leaving.expect('GET', '/memberships');

    const route = `/memberships/${id}`;
    const venueIds = [a.venues[1]];
    await a.administrator.expect('PATCH', route, {
      body: { role: 'editor', venueIds },
    });
    expect(await leaving.request('GET', '/memberships')).toMatchObject(
      forbidden,
    );
    expect(ids(await leaving.expect('GET', '/venues'))).toEqual(venueIds);

    await a.administrator.expect('PATCH', route, {
      body: { role: 'administrator' },
    });
    await leaving.expect('GET', '/memberships');
    const { items } = await a.administrator.expect('GET', '/memberships');
    expect(items.find((item) => item.id === id)).toMatchObject({
      role: 'administrator',
      venueIds: [],
    });

    await a.administrator.expect('DELETE', route);
    for (const organization of [undefined, a.id]) {
      expect(
        await leaving.request('GET', '/venues', {
          ...(organization && { organization }),
        }),
      ).toMatchObject(notFound);
    }
  });

  it('do not assign venues to an administrator', async () => {
    expect(
      await a.administrator.request('POST', '/memberships', {
        body: { name: 'x', role: 'administrator', venueIds: [a.venues[0]] },
      }),
    ).toMatchObject(invalid('venueIds', 'administrator_has_all_venues'));
  });

  it('keep one active administrator', async () => {
    const route = `/memberships/${b.administratorMembershipId}`;
    await b.administrator.expect('POST', '/memberships', {
      body: { name: 'only invited', role: 'administrator' },
    });
    const refused = { status: 409, body: { code: 'last_administrator' } };
    expect(await b.administrator.request('DELETE', route)).toMatchObject(
      refused,
    );
    expect(
      await b.administrator.request('PATCH', route, {
        body: { role: 'editor' },
      }),
    ).toMatchObject(refused);
  });

  it('keep one administrator when two remove each other', async () => {
    const tenant = await service.createTenant(operator, 'c');
    const { id, invitationLink } = await tenant.administrator.expect(
      'POST',
      '/memberships',
      { body: { name: 'x', role: 'administrator' } },
    );
    const other = service.client('c-other');
    await acceptInvitation(other, invitationLink);
    const answers = await Promise.all([
      tenant.administrator.request('DELETE', `/memberships/${id}`),
      other.request(
        'DELETE',
        `/memberships/${tenant.administratorMembershipId}`,
      ),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 404]);
  });
});

describe('loss of the administrator role', () => {
  /** Adds an administrator who has an open invitation and an open grant. */
  async function delegate(name: string) {
    const tenant = await service.createTenant(operator, name);
    const other = service.client(`${name}-other`);
    const invited = await tenant.administrator.expect('POST', '/memberships', {
      body: { name: 'x', role: 'administrator' },
    });
    await acceptInvitation(other, invited.invitationLink);
    const pending = await other.expect('POST', '/memberships', {
      body: { name: 'x', role: 'administrator' },
    });
    expect(pending).toMatchObject({ invitedBy: invited.id });
    await other.expect('POST', '/access-grants', {
      body: { operatorId, expiresAt: inHours(1) },
    });
    return { tenant, other, id: invited.id, pending };
  }

  const removal = (client: Client, id: string) =>
    client.request('DELETE', `/memberships/${id}`);
  const demotion = (client: Client, id: string) =>
    client.request('PATCH', `/memberships/${id}`, { body: { role: 'editor' } });

  it.each([
    ['removal', removal],
    ['demotion', demotion],
  ])('by %s ends open invitations and grants', async (name, act) => {
    const { tenant, other, id, pending } = await delegate(`ends-${name}`);
    const read = () =>
      operator.request('GET', '/venues', { organization: tenant.id });
    expect((await read()).status).toBe(200);

    expect((await act(tenant.administrator, id)).status).toBeLessThan(300);
    expect(await read()).toMatchObject(notFound);
    for (const person of [other, service.client(`${name}-again`)]) {
      expect(
        await person.request('POST', '/invitations/accept', {
          body: { token: invitationToken(pending.invitationLink) },
        }),
      ).toMatchObject(notFound);
    }
    const events = async (action: string) =>
      (
        await tenant.administrator.expect(
          'GET',
          `/audit-events?action=${action}`,
        )
      ).items;
    expect(await events('access_grant.ended')).toHaveLength(1);
    expect(
      (await events('membership.removed')).map(({ targetId }) => targetId),
    ).toContain(pending.id);
  });

  it.each([
    ['removal', removal],
    ['demotion', demotion],
  ])('by %s works for the own membership', async (name, act) => {
    const { other, id } = await delegate(`own-${name}`);
    expect((await act(other, id)).status).toBeLessThan(300);
    expect((await other.request('GET', '/memberships')).status).toBe(
      name === 'removal' ? 404 : 403,
    );
  });

  /**
   * Sends a request of an administrator while their demotion is not committed.
   * The demotion has already ended what they had delegated before.
   */
  async function duringDemotion<T>(
    { tenant, id }: { tenant: Tenant; id: string },
    act: () => Promise<T>,
  ): Promise<T> {
    let answer;
    await admin.query('BEGIN');
    try {
      await admin.query(
        `SELECT pg_advisory_xact_lock(
           hashtextextended('memberships ' || $1::uuid::text, 0))`,
        [tenant.id],
      );
      await admin.query('DELETE FROM memberships WHERE invited_by = $1', [id]);
      await admin.query(
        `UPDATE access_grants SET ended_at = now()
         WHERE organization_id = $1 AND ended_at IS NULL`,
        [tenant.id],
      );
      await admin.query(
        `UPDATE memberships SET role = 'editor' WHERE id = $1`,
        [id],
      );
      answer = act();
      await Promise.race([
        answer,
        vi.waitFor(async () => {
          const { rows } = await admin.query<{ waiting: number }>(
            `SELECT count(DISTINCT l.pid)::int AS waiting
             FROM pg_locks l JOIN pg_stat_activity a USING (pid)
             WHERE NOT l.granted AND a.datname = current_database()`,
          );
          expect(rows[0]?.waiting).toBe(1);
        }),
      ]);
    } finally {
      await admin.query('COMMIT');
    }
    return answer;
  }

  const forbidden = { status: 403, body: { code: 'forbidden' } };
  const promote = (tenant: Tenant, id: string) =>
    tenant.administrator.expect('PATCH', `/memberships/${id}`, {
      body: { role: 'administrator' },
    });

  it('leaves no invitation that a later promotion could revive', async () => {
    const context = await delegate('revive');
    const { tenant, other, id } = context;
    const answer = await duringDemotion(context, () =>
      other.request('POST', '/memberships', {
        body: { name: 'late', role: 'administrator' },
      }),
    );
    await promote(tenant, id);
    const { items } = await tenant.administrator.expect('GET', '/memberships');
    expect(items.filter(({ status }) => status === 'invited')).toEqual([]);
    expect(answer).toMatchObject(forbidden);
  });

  it('leaves no operator grant that a later promotion could revive', async () => {
    const context = await delegate('revive-grant');
    const { tenant, other, id } = context;
    const answer = await duringDemotion(context, () =>
      other.request('POST', '/access-grants', {
        body: { operatorId, expiresAt: inHours(1) },
      }),
    );
    const read = () =>
      operator.request('GET', '/venues', { organization: tenant.id });
    expect(await read()).toMatchObject(notFound);
    await promote(tenant, id);
    expect(await read()).toMatchObject(notFound);
    expect(answer).toMatchObject(forbidden);
  });

  it('lets nobody promote a member during their own demotion', async () => {
    const context = await delegate('promote');
    const { tenant, other, id } = context;
    // Also not themselves, which would undo the demotion.
    expect(
      await duringDemotion(context, () =>
        other.request('PATCH', `/memberships/${id}`, {
          body: { role: 'administrator' },
        }),
      ),
    ).toMatchObject(notFound);
    const { items } = await tenant.administrator.expect('GET', '/memberships');
    expect(items.find((member) => member.id === id)).toMatchObject({
      role: 'editor',
    });
  });

  it('gives a demoted administrator no device', async () => {
    const context = await delegate('device');
    const { tenant, other, id } = context;
    const [screenId] = tenant.screens;
    const organization = tenant.id;
    // The code outlives the demotion like any earlier one. It only allows a
    // claim, and an administrator still has to confirm the device.
    const answer = await duringDemotion(context, () =>
      other.request('POST', `/screens/${screenId}/pairings`),
    );
    expect(answer.status).toBe(201);
    const device = new TestDevice(service);
    const { code } = answer.body as unknown as { code: string };
    expect((await device.claim(code)).status).toBe(201);
    const confirmation = (client: Client) =>
      client.request('POST', `/bindings/${device.bindingId}/confirm`, {
        body: { fingerprint: device.fingerprint },
        organization,
      });
    expect((await confirmation(other)).status).toBe(404);
    expect((await device.authenticate()).status).toBe(403);

    // A confirmation that passed its checks before the demotion, but waits.
    await promote(tenant, id);
    await admin.query('BEGIN');
    let waiting;
    try {
      await admin.query(
        `SELECT pg_advisory_xact_lock(
           hashtextextended('bindings ' || $1, 0))`,
        [screenId],
      );
      waiting = confirmation(other);
      await vi.waitFor(async () => {
        const { rows } = await admin.query<{ waiting: number }>(
          `SELECT count(DISTINCT l.pid)::int AS waiting
           FROM pg_locks l JOIN pg_stat_activity a USING (pid)
           WHERE NOT l.granted AND a.datname = current_database()`,
        );
        expect(rows[0]?.waiting).toBe(1);
      });
      await admin.query(
        `UPDATE memberships SET role = 'editor' WHERE id = $1`,
        [id],
      );
    } finally {
      await admin.query('COMMIT');
    }
    expect((await waiting).status).toBe(409);
    expect((await device.authenticate()).status).toBe(403);
    expect((await confirmation(tenant.administrator)).status).toBe(200);
  });

  it('leaves one administrator, however the organization ID is typed', async () => {
    const { tenant, other, id } = await delegate('spelling');
    // Holding both rows lets each request pass its checks before either one
    // can delete, unless the first request makes the second one wait.
    await admin.query('BEGIN');
    let answers;
    try {
      await admin.query(
        'SELECT FROM memberships WHERE organization_id = $1 FOR UPDATE',
        [tenant.id],
      );
      answers = Promise.all([
        tenant.administrator.request('DELETE', `/memberships/${id}`, {
          organization: tenant.id,
        }),
        other.request(
          'DELETE',
          `/memberships/${tenant.administratorMembershipId.toUpperCase()}`,
          { organization: tenant.id.toUpperCase() },
        ),
      ]);
      await vi.waitFor(async () => {
        const { rows } = await admin.query<{ waiting: number }>(
          `SELECT count(DISTINCT l.pid)::int AS waiting
           FROM pg_locks l JOIN pg_stat_activity a USING (pid)
           WHERE NOT l.granted AND a.datname = current_database()`,
        );
        expect(rows[0]?.waiting).toBe(2);
      });
    } finally {
      await admin.query('COMMIT');
    }
    const statuses = (await answers).map(({ status }) => status);
    const { rowCount } = await admin.query(
      `SELECT FROM memberships WHERE organization_id = $1
         AND role = 'administrator' AND user_id IS NOT NULL`,
      [tenant.id],
    );
    expect(rowCount).toBe(1);
    expect(statuses.sort()).toEqual([204, 404]);
  });
});

describe('platform operator', () => {
  it('replaces an expired first invitation while nobody has joined', async () => {
    const created = await operator.expect('POST', '/organizations', {
      body: { name: 'x', administratorName: 'x' },
    });
    const route = `/organizations/${created.id}/administrator-invitation`;
    expect(await operator.request('POST', route)).toMatchObject({
      status: 409,
      body: { code: 'invitation_not_expired' },
    });
    await admin.query(
      `UPDATE invitations SET expires_at = now() - interval '1 second'
       WHERE organization_id = $1`,
      [created.id],
    );
    for (const [client, answer] of [
      [service.client('operator', { mfa: false }), mfaRequired],
      [a.administrator, forbidden],
    ] as const) {
      expect(await client.request('POST', route)).toMatchObject(answer);
    }
    const { link } = (await operator.expect('POST', route)) as unknown as {
      link: string;
    };
    const first = service.client('reissued-administrator');
    const accept = (token: string) =>
      first.request('POST', '/invitations/accept', { body: { token } });
    expect(
      await accept(invitationToken(created.administratorInvitation.link)),
    ).toMatchObject(notFound);
    expect(await accept(invitationToken(link))).toMatchObject({
      status: 200,
      body: { organizationId: created.id, role: 'administrator' },
    });
    expect(await operator.request('POST', route)).toMatchObject({
      status: 409,
      body: { code: 'organization_has_member' },
    });
    expect(
      await operator.request(
        'POST',
        `/organizations/${unknownId}/administrator-invitation`,
      ),
    ).toMatchObject(notFound);
  });

  it('creates and lists organizations without their content', async () => {
    const page = await operator.expect('GET', '/organizations?limit=2');
    expect(page.items).toEqual([
      {
        id: a.id,
        name: 'Organization a',
        createdAt: expect.any(String) as string,
      },
      {
        id: b.id,
        name: 'Organization b',
        createdAt: expect.any(String) as string,
      },
    ]);
    const next = await operator.expect(
      'GET',
      `/organizations?limit=100&cursor=${page.nextCursor}`,
    );
    expect(next.items).not.toHaveLength(0);
    expect(ids(next)).not.toContain(b.id);
    expect(next.nextCursor).toBeNull();
  });

  it('needs MFA', async () => {
    const weak = service.client('operator', { mfa: false });
    expect(await weak.request('GET', '/organizations')).toMatchObject(
      mfaRequired,
    );
    expect(
      await weak.request('POST', '/organizations', {
        body: { name: 'x', administratorName: 'x' },
      }),
    ).toMatchObject(mfaRequired);
  });

  it('is not an organization administrator', async () => {
    expect(
      await a.administrator.request('GET', '/organizations'),
    ).toMatchObject(forbidden);
    expect(
      await a.administrator.request('POST', '/organizations', {
        body: { name: 'x', administratorName: 'x' },
      }),
    ).toMatchObject(forbidden);
  });
});

describe('access grant', () => {
  const read = (route: string, organization = a.id) =>
    operator.request('GET', route, { organization });
  const grant = async (hours = 1) =>
    (await a.administrator.expect('POST', '/access-grants', {
      body: { operatorId, expiresAt: inHours(hours) },
    })) as { id: string };

  beforeEach(async () => {
    await admin.query('UPDATE access_grants SET ended_at = now()');
  });

  it('is required for tenant content', async () => {
    for (const [method, route, options] of resourceRequests(a, 0)) {
      expect(
        await operator.request(method, route, {
          ...options,
          organization: a.id,
        }),
      ).toMatchObject(notFound);
    }
  });

  it('allows reading one organization, and audits each use', async () => {
    const { id } = await grant();
    expect(ids((await read('/venues')).body)).toEqual(a.venues);
    expect((await read(`/screens/${a.screens[1]}`)).status).toBe(200);
    expect((await read('/memberships')).status).toBe(200);
    expect(await read('/venues', b.id)).toMatchObject(notFound);

    const { items } = await a.administrator.expect(
      'GET',
      `/audit-events?targetId=${id}`,
    );
    expect(items).toMatchObject([
      { action: 'access_grant.used', details: { route: '/v1/memberships' } },
      {
        action: 'access_grant.used',
        actorType: 'operator',
        actorId: operatorId,
        details: {
          method: 'GET',
          route: '/v1/screens/:id',
          resourceId: a.screens[1],
        },
      },
      { action: 'access_grant.used', details: { route: '/v1/venues' } },
      { action: 'access_grant.created', actorType: 'member' },
    ]);
  });

  it('never allows a change', async () => {
    await grant();
    for (const [method, route, options] of [
      ...resourceRequests(a, 0),
      ...administrationRequests(a),
      ['POST', '/venues', { body: venueBody('x') }],
      [
        'POST',
        '/access-grants',
        { body: { operatorId, expiresAt: inHours(1) } },
      ],
    ] as [string, string, RequestOptions?][]) {
      if (method === 'GET') continue;
      expect([
        method,
        route,
        await operator.request(method, route, {
          ...options,
          organization: a.id,
        }),
      ]).toMatchObject([method, route, forbidden]);
    }
  });

  it('needs MFA', async () => {
    await grant();
    expect(
      await service
        .client('operator', { mfa: false })
        .request('GET', '/venues', { organization: a.id }),
    ).toMatchObject(mfaRequired);
  });

  it('ends at its expiry', async () => {
    const { id } = await grant();
    expect((await read('/venues')).status).toBe(200);
    await admin.query(
      `UPDATE access_grants SET created_at = now() - interval '2 hours',
         expires_at = now() - interval '1 second' WHERE id = $1`,
      [id],
    );
    expect(await read('/venues')).toMatchObject(notFound);
  });

  it('ends when an administrator revokes it', async () => {
    const { id } = await grant();
    expect((await operator.expect('GET', '/me')).operator).toMatchObject({
      id: operatorId,
      accessGrants: [{ id, organizationId: a.id }],
    });
    const route = `/access-grants/${id}`;
    expect(await b.administrator.request('DELETE', route)).toMatchObject(
      notFound,
    );
    await a.administrator.expect('DELETE', route);
    expect(await read('/venues')).toMatchObject(notFound);
    expect((await a.administrator.request('DELETE', route)).status).toBe(204);
  });

  it('names the operator in the log when a request is denied', async () => {
    const denials = () =>
      service.logs
        .map((line) => JSON.parse(line) as { denied?: object })
        .flatMap(({ denied }) => denied ?? []);
    const route = `/screens/${a.screens[0]}`;
    const denial = {
      operatorId,
      organizationId: a.id,
      method: 'GET',
      route: '/v1/screens/:id',
      resourceId: a.screens[0],
    };
    await read(route);
    expect(denials().at(-1)).toEqual({
      ...denial,
      grantId: null,
      code: 'not_found',
    });

    const { id } = await grant();
    await read(`/screens/${b.screens[0]}`);
    expect(denials().at(-1)).toEqual({
      ...denial,
      resourceId: b.screens[0],
      grantId: id,
      code: 'not_found',
    });
    await service
      .client('operator', { mfa: false })
      .request('GET', route, { organization: a.id });
    expect(denials().at(-1)).toEqual({
      ...denial,
      grantId: id,
      code: 'mfa_required',
    });

    const count = denials().length;
    await a.editor.request('GET', '/memberships');
    await b.administrator.request('GET', route, { organization: a.id });
    expect(denials()).toHaveLength(count);
  });

  it('lasts at most 24 hours', async () => {
    const request = (body: object) =>
      a.administrator.request('POST', '/access-grants', { body });
    await grant(23.9);
    expect(
      await request({ operatorId, expiresAt: inHours(24.1) }),
    ).toMatchObject(invalid('expiresAt', 'exceeds_24_hours'));
    expect(await request({ operatorId, expiresAt: inHours(-1) })).toMatchObject(
      invalid('expiresAt', 'must_be_future'),
    );
    expect(
      await request({ operatorId, expiresAt: '2030-01-01T00:00:00' }),
    ).toMatchObject(invalid('expiresAt', 'invalid_value'));
    expect(
      await request({ operatorId: unknownId, expiresAt: inHours(1) }),
    ).toMatchObject(invalid('operatorId', 'reference_not_found'));
  });
});

describe('venues, screens and groups', () => {
  it('store the fields of a venue', async () => {
    const body = {
      ...venueBody('Edifício Água'),
      locale: 'fr',
      hours: 'always',
    };
    const created = await a.administrator.request('POST', '/venues', { body });
    expect(created).toMatchObject({
      status: 201,
      headers: { etag: '"1"' },
      body: { ...body, version: 1 },
    });
    const { id } = created.body;
    expect(await a.administrator.expect('GET', `/venues/${id}`)).toMatchObject(
      body,
    );
  });

  it('report every invalid field with a stable code', async () => {
    const { status, body } = await a.administrator.request('POST', '/venues', {
      body: {
        name: 'x'.repeat(61),
        timeZone: '-03:00',
        locale: 'de',
        hours: 'always',
        branding: { name: '', logoDigest: null },
        organizationId: b.id,
      },
    });
    expect(status).toBe(422);
    expect(body).toEqual({
      code: 'invalid_request',
      fieldErrors: expect.arrayContaining([
        { path: 'name', code: 'too_long' },
        { path: 'timeZone', code: 'invalid_value' },
        { path: 'locale', code: 'invalid_value' },
        { path: 'branding.name', code: 'too_short' },
        { path: 'organizationId', code: 'unknown_field' },
      ]) as unknown,
      requestId: expect.any(String) as string,
    });
    expect(
      await a.administrator.request('POST', '/venues', { body: {} }),
    ).toMatchObject({
      body: {
        fieldErrors: expect.arrayContaining([
          { path: 'name', code: 'required' },
        ]) as unknown,
      },
    });
  });

  it.each([
    ['venue', () => `/venues/${a.venues[1]}`, { name: 'Renamed' }],
    ['screen', () => `/screens/${a.screens[1]}`, { placement: 'Moved' }],
    ['group', () => `/groups/${a.groups[1]}`, { name: 'Renamed' }],
  ])('reject a stale edit of a %s', async (_, route, body) => {
    const patch = (headers: Record<string, string>) =>
      a.administrator.request('PATCH', route(), { body, headers });
    expect(await patch({})).toMatchObject({
      status: 428,
      body: { code: 'if_match_required' },
    });
    const answers = await Promise.all([
      patch({ 'if-match': '"1"' }),
      patch({ 'if-match': '"1"' }),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 412]);
    expect(answers.find(({ status }) => status === 200)).toMatchObject({
      headers: { etag: '"2"' },
      body: { ...body, version: 2 },
    });
    for (const tag of ['"1"', 'W/"2"', '2', '*', '"x"']) {
      expect(await patch({ 'if-match': tag })).toMatchObject({
        status: 412,
        body: { code: 'version_mismatch' },
      });
    }
  });

  it('keep landscape screens out until the template exists', async () => {
    expect(
      await a.administrator.request('POST', `/venues/${a.venues[0]}/screens`, {
        body: { placement: 'x', orientation: 'landscape' },
      }),
    ).toMatchObject(invalid('orientation', 'orientation_not_available'));
  });

  it('limit a group to screens of its venue', async () => {
    const route = `/venues/${a.venues[0]}/groups`;
    const create = (screenIds: unknown[]) =>
      a.administrator.request('POST', route, {
        body: { name: 'x', screenIds },
      });
    expect(await create([a.screens[1]])).toMatchObject(
      invalid('screenIds', 'reference_not_found'),
    );
    expect(await create([a.screens[0], a.screens[0]])).toMatchObject(
      invalid('screenIds.1', 'duplicate_value'),
    );
    const { status, body } = await create([a.screens[0]]);
    expect(status).toBe(201);
    const group = `/groups/${body.id}`;
    const changed = await a.administrator.request('PATCH', group, {
      body: { screenIds: [] },
      headers: { 'if-match': '"1"' },
    });
    expect(changed.body).toMatchObject({ screenIds: [], version: 2 });
    const remove = (version: string) =>
      a.administrator.request('DELETE', group, {
        headers: { 'if-match': version },
      });
    expect((await remove('"1"')).status).toBe(412);
    expect((await remove('"2"')).status).toBe(204);
    expect((await remove('"2"')).status).toBe(404);
  });

  it('page through a collection', async () => {
    const all = await a.administrator.expect('GET', '/venues');
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await a.administrator.expect(
        'GET',
        `/venues?limit=1${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...ids(page));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(ids(all));
    const oldCursor = Buffer.from(
      JSON.stringify(['0000-01-01T00:00:00Z', unknownId]),
    ).toString('base64url');
    for (const query of [
      'cursor=x',
      `cursor=${oldCursor}`,
      'limit=0',
      'limit=101',
      'other=1',
    ]) {
      expect(
        (await a.administrator.request('GET', `/venues?${query}`)).status,
      ).toBe(422);
    }
  });
});

describe('audit history', () => {
  it('attributes each administrative action', async () => {
    const profile = await b.administrator.expect('GET', '/me');
    const { items } = await b.administrator.expect(
      'GET',
      '/audit-events?limit=100',
    );
    const actions = items.map((item) => item.action);
    for (const action of [
      'organization.created',
      'invitation.accepted',
      'venue.created',
      'screen.created',
      'group.created',
      'membership.created',
      'membership.updated',
    ]) {
      expect(actions).toContain(action);
    }
    expect(items.find((item) => item.action === 'venue.created')).toMatchObject(
      { actorType: 'member', actorId: profile.id },
    );
    expect(items.at(-1)).toMatchObject({
      action: 'organization.created',
      actorType: 'operator',
      actorId: operatorId,
      targetId: b.id,
    });
  });

  it('filters by action, actor, target and time', async () => {
    const list = async (query: string) =>
      (await b.administrator.expect('GET', `/audit-events?${query}`)).items as {
        action: string;
        targetId: string;
        occurredAt: string;
      }[];
    expect(await list('action=venue.created')).toHaveLength(2);
    expect(await list(`actorId=${operatorId}`)).toHaveLength(1);
    const [event] = await list(`targetId=${b.venues[0]}`);
    expect(event).toMatchObject({ targetId: b.venues[0] });
    const time = encodeURIComponent(event!.occurredAt);
    expect(
      (await list(`from=${time}&limit=100`)).map(({ targetId }) => targetId),
    ).toContain(b.venues[0]);
    expect(
      (await list(`to=${time}&limit=100`)).map(({ targetId }) => targetId),
    ).not.toContain(b.venues[0]);
  });

  it.each([
    'action=%00',
    'action=x%27',
    'from=0000-01-01T00:00:00Z',
    'to=9999-12-31T23:59:59-10:00',
    'actorId=x',
  ])('rejects the filter %s', async (query) => {
    expect(
      await a.administrator.request('GET', `/audit-events?${query}`),
    ).toMatchObject({ status: 422, body: { code: 'invalid_request' } });
  });

  it('exports CSV with the cursor in a header', async () => {
    const { text, headers } = await b.administrator.request(
      'GET',
      '/audit-events?format=csv&limit=2',
    );
    expect(headers['content-type']).toBe('text/csv; charset=utf-8');
    const lines = text.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('"id","occurredAt","actorType"');
    const next = await b.administrator.expect(
      'GET',
      `/audit-events?limit=1&cursor=${String(headers['x-next-cursor'])}`,
    );
    expect(text).not.toContain(next.items[0]?.id);
  });

  it('is written to the log after the commit', () => {
    const events = service.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter(({ audit }) => audit !== undefined);
    expect(events).toContainEqual(
      expect.objectContaining({
        requestId: expect.any(String) as string,
        audit: expect.objectContaining({
          organizationId: a.id,
          action: 'screen.created',
          targetId: a.screens[0],
          details: { venueId: a.venues[0] },
        }) as unknown,
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        audit: expect.objectContaining({
          action: 'organization.created',
          targetId: b.id,
          actorOperatorId: operatorId,
        }) as unknown,
      }),
    );
  });

  it('matches the database', async () => {
    const { rows } = await admin.query<{ count: string }>(
      `SELECT (SELECT count(*) FROM audit_events)
         + (SELECT count(*) FROM platform_audit_events
            WHERE action = 'organizations.listed') AS count`,
    );
    const logged = service.logs.filter((line) => line.includes('"audit":{'));
    expect(logged).toHaveLength(Number(rows[0]?.count));
  });
});

describe('errors and logs', () => {
  it('use stable codes for malformed requests', async () => {
    const send = (payload: string, type = 'application/json') =>
      service.app.inject({
        method: 'POST',
        url: '/v1/venues',
        payload,
        headers: {
          authorization: `Bearer ${a.administrator.token}`,
          'content-type': type,
        },
      });
    for (const [answer, status, code] of [
      [await send('{"private-text'), 400, 'malformed_request'],
      [await send('private-text', 'text/xml'), 415, 'unsupported_media_type'],
      [await send(`"${'x'.repeat(1_100_000)}"`), 413, 'payload_too_large'],
      [await service.app.inject('/v1/private-text'), 404, 'not_found'],
    ] as const) {
      expect(answer.statusCode).toBe(status);
      expect(answer.json()).toEqual({
        code,
        fieldErrors: [],
        requestId: answer.headers['x-request-id'],
      });
    }
  });

  it('hide the reason of an unexpected failure', async () => {
    await admin.query('ALTER TABLE venues RENAME TO venues_away');
    try {
      const answer = await a.administrator.request('POST', '/venues', {
        body: venueBody('Private name'),
      });
      expect(answer.status).toBe(500);
      expect(answer.body).toEqual({
        code: 'internal_error',
        fieldErrors: [],
        requestId: answer.headers['x-request-id'],
      });
      const line = service.logs.find((entry) =>
        entry.includes('internal_error'),
      );
      expect(line).toContain(answer.body.requestId);
      expect(line).not.toMatch(/Private name|venues_away|does not exist/);
    } finally {
      await admin.query('ALTER TABLE venues_away RENAME TO venues');
    }
  });

  it('never log tokens, names or request content', () => {
    const text = service.logs.join('');
    expect(service.logs.length).toBeGreaterThan(100);
    for (const secret of [
      a.administrator.token,
      operator.token,
      a.administrator.token.split('.')[2]!,
      '#token=',
      'Bearer',
      'Organization a',
      'First Person',
      'Second Person',
      'First venue',
      'First lobby',
      'a-administrator',
      'private-text',
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});
