import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatabase } from './client.ts';
import {
  withIdentity,
  withOrganization,
  type Identity,
  type Transaction,
} from './context.ts';
import { addOperator, listOperators, removeOperator } from './deploy.ts';
import {
  acceptInvitation,
  createOrganization,
  isLastAdministratorError,
  listOrganizations,
  reissueFirstInvitation,
} from './functions.ts';
import type { PrismaClient } from './generated/client.ts';
import { tables } from './tables.ts';
import { createTestDatabase, type TestDatabase } from './testing.ts';

// Every query here runs as the runtime role. The superuser connection only
// changes time and reads results.

const issuer = 'https://identity.test';
const person = (subject: string): Identity => ({ issuer, subject });
const hash = (token: string) => createHash('sha256').update(token).digest();

const operator = person('operator');
/** Every table that belongs to an organization, also those of later tasks. */
const tenantTables = Object.keys(tables).filter((name) =>
  ['venue', 'organization'].includes(tables[name]?.scope ?? ''),
);
const internalTables = Object.keys(tables).filter(
  (name) => tables[name]?.scope === 'internal',
);
const venueTables = tenantTables.filter(
  (name) => tables[name]?.scope === 'venue',
);

interface Tenant {
  id: string;
  administrator: Identity;
  editor: Identity;
  editorMembershipId: string;
  /** The editor is assigned to the first venue only. */
  venues: [string, string];
  screens: [string, string];
  groups: [string, string];
  /** Current devices of the screens. */
  devices: [Device, Device];
  /** Published in each venue. */
  content: [Content, Content];
}

interface Content {
  noticeId: string;
  noticeRevisionId: string;
  campaignId: string;
  campaignRevisionId: string;
  assetId: string;
  noticePublicationId: string;
  campaignPublicationId: string;
}

interface Device {
  bindingId: string;
  /** Settings of a transaction with the device's access token. */
  settings: Settings;
}

let test: TestDatabase;
let database: PrismaClient;
let admin: pg.Client;
let runtime: pg.Client;
let operatorId: string;
let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  test = await createTestDatabase();
  database = createDatabase({
    role: 'lumora_api',
    url: test.apiUrl,
    maxConnections: 4,
  });
  admin = new pg.Client({ connectionString: test.adminUrl });
  runtime = new pg.Client({ connectionString: test.apiUrl });
  await Promise.all([admin.connect(), runtime.connect()]);
  operatorId = await addOperator(test.ownerUrl, operator);
  a = await seedTenant('a');
  b = await seedTenant('b');
}, 60_000);

afterAll(async () => {
  await Promise.all([database.$disconnect(), admin.end(), runtime.end()]);
  await test.drop();
});

function signIn<T>(
  identity: Identity,
  work: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  return withIdentity(database, { identity }, async (transaction) => {
    await transaction.user.createMany({
      data: { ...identity, consoleLanguage: 'en' },
      skipDuplicates: true,
    });
    return work(transaction);
  });
}

async function inOrganization<T>(
  identity: Identity,
  organizationId: string,
  work: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  const result = await withOrganization(
    database,
    { identity, organizationId },
    work,
  );
  if (!result.accessible) throw new Error('No access');
  return result.value;
}

async function invite(
  administrator: Identity,
  organizationId: string,
  role: string,
  token: string,
): Promise<string> {
  return inOrganization(administrator, organizationId, async (transaction) => {
    const [inviter] = await transaction.$queryRaw<{ id: string }[]>`
      SELECT app.membership_id() AS id`;
    const membership = await transaction.membership.create({
      data: { organizationId, role, name: role, invitedBy: inviter!.id },
    });
    await transaction.invitation.createMany({
      data: {
        organizationId,
        membershipId: membership.id,
        tokenHash: hash(token),
      },
    });
    return membership.id;
  });
}

async function seedTenant(name: string): Promise<Tenant> {
  const administrator = person(`${name}-administrator`);
  const editor = person(`${name}-editor`);
  const { id } = await withIdentity(
    database,
    { identity: operator },
    (transaction) =>
      createOrganization(transaction, {
        name,
        administratorName: name,
        tokenHash: hash(`${name}-administrator`),
      }),
  );
  await signIn(administrator, (transaction) =>
    acceptInvitation(transaction, hash(`${name}-administrator`)),
  );
  const editorMembershipId = await invite(
    administrator,
    id,
    'editor',
    `${name}-editor`,
  );
  await signIn(editor, (transaction) =>
    acceptInvitation(transaction, hash(`${name}-editor`)),
  );

  const venues: string[] = [];
  const screens: string[] = [];
  const groups: string[] = [];
  await inOrganization(administrator, id, async (transaction) => {
    for (const label of ['first', 'second']) {
      const venue = await transaction.venue.create({
        data: {
          organizationId: id,
          name: label,
          timeZone: 'America/Sao_Paulo',
          locale: 'pt-BR',
          hours: 'always',
          brandingName: label,
        },
      });
      const scope = { organizationId: id, venueId: venue.id };
      const screen = await transaction.screen.create({
        data: { ...scope, placement: label, orientation: 'portrait' },
      });
      const group = await transaction.screenGroup.create({
        data: { ...scope, name: label },
      });
      await transaction.screenGroupMember.create({
        data: { ...scope, groupId: group.id, screenId: screen.id },
      });
      venues.push(venue.id);
      screens.push(screen.id);
      groups.push(group.id);
    }
    await transaction.membershipVenue.create({
      data: {
        organizationId: id,
        membershipId: editorMembershipId,
        venueId: venues[0]!,
      },
    });
  });
  // Rows that the other steps do not leave behind.
  await inOrganization(administrator, id, async (transaction) => {
    const asset = await transaction.asset.create({
      data: {
        organizationId: id,
        sourceMimeType: 'image/png',
        sourceLength: 1,
        sourceDigest: 'a'.repeat(64),
      },
    });
    await transaction.job.createMany({
      data: { organizationId: id, kind: 'asset.clean', subjectId: asset.id },
    });
  });
  const pending = await invite(administrator, id, 'editor', `${name}-pending`);
  await inOrganization(administrator, id, async (transaction) => {
    for (const venueId of venues) {
      await transaction.membershipVenue.create({
        data: { organizationId: id, membershipId: pending, venueId },
      });
    }
  });
  const devices = [
    await seedDevice(id, venues[0]!, screens[0]!),
    await seedDevice(id, venues[1]!, screens[1]!),
  ];
  const content = [
    await seedContent(administrator, id, venues[0]!, screens[0]!),
    await seedContent(administrator, id, venues[1]!, screens[1]!),
  ];
  await admin.query(
    `INSERT INTO access_grants (organization_id, operator_id, granted_by, expires_at, ended_at)
     SELECT $1, $2, id, now() + interval '1 hour', now() FROM users WHERE subject = $3`,
    [id, operatorId, administrator.subject],
  );
  return {
    id,
    administrator,
    editor,
    editorMembershipId,
    venues: venues as [string, string],
    screens: screens as [string, string],
    groups: groups as [string, string],
    devices: devices as [Device, Device],
    content: content as [Content, Content],
  };
}

const interval = {
  startsAt: new Date('2027-01-01T00:00:00Z'),
  endsAt: new Date('2027-02-01T00:00:00Z'),
};

/** A published notice and campaign, and a file in the manifest of the screen. */
async function seedContent(
  administrator: Identity,
  organizationId: string,
  venueId: string,
  screenId: string,
): Promise<Content> {
  const { rows } = await admin.query<{ id: string }>(
    `INSERT INTO assets (organization_id, state, source_mime_type, source_length,
       source_digest, digest, byte_length, mime_type, width, height, duration_ms)
     VALUES ($1, 'ready', 'image/png', 1, $2, $2, 1, 'image/png', 1, 1, 10000)
     RETURNING id`,
    [organizationId, 'c'.repeat(64)],
  );
  const assetId = rows[0]!.id;
  await admin.query(
    `INSERT INTO manifest_assets (organization_id, venue_id, screen_id,
       binding_id, generation, asset_id, digest)
     SELECT organization_id, venue_id, screen_id, binding_id, generation, $2, $3
     FROM manifests WHERE screen_id = $1`,
    [screenId, assetId, 'c'.repeat(64)],
  );
  return inOrganization(administrator, organizationId, async (transaction) => {
    const user = await userId(administrator);
    const scope = { organizationId, venueId };
    const notice = await transaction.notice.create({ data: scope });
    const noticeRevision = await transaction.noticeRevision.create({
      data: {
        ...scope,
        ...interval,
        noticeId: notice.id,
        number: 1,
        title: 'x',
        body: 'x',
        priority: 'normal',
        authorId: user,
      },
    });
    const campaign = await transaction.campaign.create({
      data: { organizationId },
    });
    const campaignRevision = await transaction.campaignRevision.create({
      data: {
        ...interval,
        organizationId,
        campaignId: campaign.id,
        number: 1,
        name: 'x',
        assetId,
        position: 0,
        authorId: user,
      },
    });
    await transaction.campaignDecision.create({
      data: {
        organizationId,
        revisionId: campaignRevision.id,
        decision: 'approved',
        decidedBy: user,
      },
    });
    const publish = async (item: object) => {
      const { id } = await transaction.publication.create({
        data: {
          ...scope,
          ...interval,
          ...item,
          screenIds: [screenId],
          publishedBy: user,
        },
      });
      return id;
    };
    const content = {
      noticeId: notice.id,
      noticeRevisionId: noticeRevision.id,
      campaignId: campaign.id,
      campaignRevisionId: campaignRevision.id,
    };
    const result = {
      ...content,
      assetId,
      noticePublicationId: await publish({
        noticeId: content.noticeId,
        noticeRevisionId: content.noticeRevisionId,
      }),
      campaignPublicationId: await publish({
        campaignId: content.campaignId,
        campaignRevisionId: content.campaignRevisionId,
      }),
    };
    await transaction.idempotencyKey.create({
      data: {
        organizationId,
        actorId: user,
        key: screenId,
        requestHash: hash('x'),
        response: {},
      },
    });
    return result;
  });
}

async function userId({ subject }: Identity): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    'SELECT id FROM users WHERE subject = $1',
    [subject],
  );
  return rows[0]!.id;
}

/** A current device with a token and a row in every table of devices. */
async function seedDevice(
  organizationId: string,
  venueId: string,
  screenId: string,
): Promise<Device> {
  const scope = [organizationId, venueId, screenId];
  const token = randomBytes(32);
  const { rows } = await admin.query<{ id: string }>(
    `INSERT INTO bindings
       (organization_id, venue_id, screen_id, public_key, status, confirmed_at)
     VALUES ($1, $2, $3, $4, 'current', now()) RETURNING id`,
    [...scope, randomBytes(32)],
  );
  const bindingId = rows[0]!.id;
  await admin.query(
    `INSERT INTO device_tokens (organization_id, binding_id, token_hash)
     VALUES ($1, $2, $3)`,
    [organizationId, bindingId, token],
  );
  await admin.query(
    `INSERT INTO pairings (organization_id, venue_id, screen_id, code_hash)
     VALUES ($1, $2, $3, $4)`,
    [...scope, randomBytes(32)],
  );
  await admin.query(
    `INSERT INTO manifests (organization_id, venue_id, screen_id, binding_id,
       generation, schema, jws, payload_digest, issued_at, valid_until)
     VALUES ($1, $2, $3, $4, 1, 1, 'x', sha256('x'), now(), now() + interval '1 hour')`,
    [...scope, bindingId],
  );
  // Its trigger also creates the reporting gap.
  await admin.query(
    `INSERT INTO heartbeats (organization_id, venue_id, screen_id, binding_id,
       highest_accepted_generation, supported_schemas, queued_events,
       lost_events, lost_from, lost_to, diagnostics)
     VALUES ($1, $2, $3, $4, 0, '{1}', 0, 1, now(), now(), '{}')`,
    [...scope, bindingId],
  );
  await admin.query(
    `INSERT INTO playback_events (organization_id, venue_id, screen_id,
       binding_id, id, revision_id, started_at, played_ms, outcome)
     VALUES ($1, $2, $3, $4, $5, $5, now(), 0, 'completed')`,
    [...scope, bindingId, randomUUID()],
  );
  return {
    bindingId,
    settings: { context: 'device', device_token: token.toString('hex') },
  };
}

type Settings = Partial<
  Record<
    'context' | 'issuer' | 'subject' | 'organization_id' | 'device_token',
    string
  >
>;

const as = (
  context: string,
  identity: Identity,
  organizationId?: string,
): Settings => ({
  context,
  ...identity,
  ...(organizationId && { organization_id: organizationId }),
});

/** Runs plain SQL as the runtime role, then rolls back. */
async function query(
  settings: Settings,
  sql: string,
  values: unknown[] = [],
): Promise<{ rows: Record<string, unknown>[]; count: number }> {
  await runtime.query('BEGIN');
  try {
    for (const [name, value] of Object.entries(settings)) {
      await runtime.query('SELECT set_config($1, $2, true)', [
        `lumora.${name}`,
        value,
      ]);
    }
    const { rows, rowCount } = await runtime.query<Record<string, unknown>>(
      sql,
      values,
    );
    return { rows, count: rowCount ?? 0 };
  } finally {
    await runtime.query('ROLLBACK');
  }
}

async function visible(settings: Settings, table: string): Promise<unknown[]> {
  const key = table === 'organizations' ? 'id' : 'organization_id';
  const { rows } = await query(
    settings,
    `SELECT ${key} AS organization FROM public.${table}`,
  );
  return rows.map(({ organization }) => organization);
}

async function grantAccess(
  tenant: Tenant,
  expiresIn = '1 hour',
): Promise<string> {
  const { id } = await inOrganization(
    tenant.administrator,
    tenant.id,
    async (transaction) => {
      const granter = await admin.query<{ id: string }>(
        'SELECT id FROM users WHERE subject = $1',
        [tenant.administrator.subject],
      );
      return transaction.accessGrant.create({
        data: {
          organizationId: tenant.id,
          operatorId,
          grantedBy: granter.rows[0]!.id,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
    },
  );
  await admin.query(
    `UPDATE access_grants SET created_at = now() - interval '2 hours',
       expires_at = now() + $2::interval WHERE id = $1`,
    [id, expiresIn],
  );
  return id;
}

describe('fixtures', () => {
  it('fill every tenant table for both organizations and venues', async () => {
    // Without rows the tests below would prove nothing about a table.
    for (const table of tenantTables) {
      const column = table === 'organizations' ? 'id' : 'organization_id';
      for (const { id } of [a, b]) {
        const { rowCount } = await admin.query(
          `SELECT FROM public.${table} WHERE ${column} = $1`,
          [id],
        );
        expect([table, rowCount]).not.toEqual([table, 0]);
      }
    }
    for (const table of venueTables) {
      const column = table === 'venues' ? 'id' : 'venue_id';
      for (const venue of [...a.venues, ...b.venues]) {
        const { rowCount } = await admin.query(
          `SELECT FROM public.${table} WHERE ${column} = $1`,
          [venue],
        );
        expect([table, rowCount]).not.toEqual([table, 0]);
      }
    }
  });
});

describe('without a valid context', () => {
  it.each<[string, () => Settings]>([
    ['no context', () => ({})],
    ['an empty context', () => as('', a.administrator, a.id)],
    ['an unknown context', () => as('worker', a.administrator, a.id)],
    ['an unknown person', () => as('member', person('nobody'), a.id)],
    [
      'the same subject at another issuer',
      () =>
        as(
          'member',
          { ...a.administrator, issuer: 'https://other.test' },
          a.id,
        ),
    ],
    ['no organization', () => as('member', a.administrator)],
    ['a forged organization', () => as('member', a.administrator, b.id)],
    [
      'an unknown organization',
      () => as('member', a.administrator, randomUUID()),
    ],
    ['a grant context without a grant', () => as('grant', operator, a.id)],
    ['a member in the grant context', () => as('grant', a.administrator, a.id)],
    ['an operator in the member context', () => as('member', operator, a.id)],
  ])('%s shows nothing', async (_, settings) => {
    for (const table of tenantTables) {
      expect([table, await visible(settings(), table)]).toEqual([table, []]);
    }
    await expect(
      query(
        settings(),
        `INSERT INTO venues (organization_id, name, time_zone, locale, hours, branding_name)
         VALUES ($1, 'x', 'UTC', 'en', '"always"', 'x')`,
        [a.id],
      ),
    ).rejects.toThrow('row-level security');
    expect(
      (await query(settings(), `UPDATE venues SET name = 'x'`)).count,
    ).toBe(0);
    expect((await query(settings(), 'DELETE FROM memberships')).count).toBe(0);
  });

  it('does not keep a context after its transaction', async () => {
    const single = createDatabase({
      role: 'lumora_api',
      url: test.apiUrl,
      maxConnections: 1,
    });
    try {
      const options = { identity: a.administrator, organizationId: a.id };
      const inside = await withOrganization(single, options, (transaction) =>
        transaction.venue.count(),
      );
      expect(inside).toEqual({ accessible: true, value: 2 });
      expect(await single.venue.count()).toBe(0);
    } finally {
      await single.$disconnect();
    }
  });
});

describe('identity context', () => {
  const people = `SELECT subject FROM users`;
  const ownTables = ['organizations', 'memberships', 'membership_venues'];

  it('shows only the own user, memberships and organization names', async () => {
    const settings = as('identity', a.editor);
    expect((await query(settings, people)).rows).toEqual([
      { subject: a.editor.subject },
    ]);
    expect(await visible(settings, 'memberships')).toEqual([a.id]);
    expect(await visible(settings, 'membership_venues')).toEqual([a.id]);
    expect(await visible(settings, 'organizations')).toEqual([a.id]);
    for (const table of tenantTables.filter(
      (name) => !ownTables.includes(name),
    )) {
      expect([table, await visible(settings, table)]).toEqual([table, []]);
    }
    expect(
      (await query(settings, 'SELECT id FROM platform_operators')).rows,
    ).toEqual([]);
  });

  it('allows only a change of the own console language', async () => {
    const settings = as('identity', a.editor);
    expect(
      (await query(settings, `UPDATE users SET console_language = 'fr'`)).count,
    ).toBe(1);
    for (const sql of [
      `UPDATE users SET subject = 'b-administrator'`,
      `UPDATE users SET id = gen_random_uuid()`,
      'DELETE FROM users',
    ]) {
      await expect(query(settings, sql)).rejects.toThrow('permission denied');
    }
    await expect(
      query(
        settings,
        `INSERT INTO users (issuer, subject, console_language) VALUES ($1, 'other', 'en')`,
        [issuer],
      ),
    ).rejects.toThrow('row-level security');
  });

  it('cannot raise the own role or assign venues', async () => {
    const settings = as('identity', a.editor);
    expect(
      (await query(settings, `UPDATE memberships SET role = 'administrator'`))
        .count,
    ).toBe(0);
    await expect(
      query(settings, 'INSERT INTO membership_venues VALUES ($1, $2, $3)', [
        a.id,
        a.editorMembershipId,
        a.venues[1],
      ]),
    ).rejects.toThrow('row-level security');
  });
});

describe('administrator', () => {
  it('sees every record of the own organization and none of another', async () => {
    const settings = as('member', a.administrator, a.id);
    for (const table of tenantTables) {
      const organizations = await visible(settings, table);
      expect(organizations).not.toHaveLength(0);
      expect([table, organizations.filter((id) => id !== a.id)]).toEqual([
        table,
        [],
      ]);
    }
  });

  it('cannot write into another organization', async () => {
    const settings = as('member', a.administrator, a.id);
    for (const [sql, values] of [
      [
        `INSERT INTO venues (organization_id, name, time_zone, locale, hours, branding_name)
         VALUES ($1, 'x', 'UTC', 'en', '"always"', 'x')`,
        [b.id],
      ],
      [
        `INSERT INTO screens (organization_id, venue_id, placement, orientation)
         VALUES ($1, $2, 'x', 'portrait')`,
        [b.id, b.venues[0]],
      ],
      [
        `INSERT INTO memberships (organization_id, name, role) VALUES ($1, 'x', 'administrator')`,
        [b.id],
      ],
    ] as const) {
      await expect(query(settings, sql, [...values])).rejects.toThrow(
        'row-level security',
      );
    }
    expect(
      (
        await query(
          settings,
          `UPDATE screens SET placement = 'x' WHERE id = $1`,
          [b.screens[0]],
        )
      ).count,
    ).toBe(0);
  });

  it('cannot refer to a record of another organization or venue', async () => {
    const settings = as('member', a.administrator, a.id);
    const assign = 'INSERT INTO membership_venues VALUES ($1, $2, $3)';
    const group = 'INSERT INTO screen_group_members VALUES ($1, $2, $3, $4)';
    for (const [sql, values] of [
      [
        `INSERT INTO screens (organization_id, venue_id, placement, orientation)
         VALUES ($1, $2, 'x', 'portrait')`,
        [a.id, b.venues[0]],
      ],
      [assign, [a.id, a.editorMembershipId, b.venues[0]]],
      [assign, [a.id, b.editorMembershipId, a.venues[0]]],
      [group, [a.id, a.venues[0], a.groups[0], b.screens[0]]],
      [group, [a.id, a.venues[0], a.groups[0], a.screens[1]]],
      [group, [a.id, a.venues[1], a.groups[0], a.screens[1]]],
    ] as const) {
      await expect(query(settings, sql, [...values])).rejects.toThrow(
        'foreign key',
      );
    }
  });

  it('cannot connect a user, move a record or read an invitation hash', async () => {
    const settings = as('member', a.administrator, a.id);
    for (const sql of [
      'UPDATE memberships SET user_id = gen_random_uuid()',
      `INSERT INTO memberships (organization_id, name, role, user_id)
       VALUES ('${a.id}', 'x', 'editor', gen_random_uuid())`,
      `UPDATE venues SET organization_id = '${b.id}'`,
      `UPDATE screens SET venue_id = '${a.venues[1]}'`,
      `UPDATE screens SET last_contact_at = now()`,
      'SELECT token_hash FROM invitations',
      `INSERT INTO organizations (name) VALUES ('x')`,
      `INSERT INTO platform_operators (issuer, subject) VALUES ('x', 'x')`,
      'SELECT * FROM platform_audit_events',
    ]) {
      await expect(query(settings, sql)).rejects.toThrow('permission denied');
    }
  });

  it('loses access in the next statement after removal', async () => {
    const id = await invite(a.administrator, a.id, 'administrator', 'leaving');
    const leaving = person('leaving');
    await signIn(leaving, (transaction) =>
      acceptInvitation(transaction, hash('leaving')),
    );
    await inOrganization(leaving, a.id, async (transaction) => {
      expect(await transaction.venue.count()).toBe(2);
      await admin.query('DELETE FROM memberships WHERE id = $1', [id]);
      expect(await transaction.venue.count()).toBe(0);
    });
    await expect(
      inOrganization(leaving, a.id, () => Promise.resolve()),
    ).rejects.toThrow('No access');
  });
});

describe('editor', () => {
  it('sees only assigned venues when only row policies protect them', async () => {
    const settings = as('member', a.editor, a.id);
    const ids = async (sql: string) =>
      (await query(settings, sql)).rows.map(({ id }) => id);
    expect(await ids('SELECT id FROM venues')).toEqual([a.venues[0]]);
    expect(await ids('SELECT id FROM screens')).toEqual([a.screens[0]]);
    expect(await ids('SELECT id FROM screen_groups')).toEqual([a.groups[0]]);
    expect(
      await ids('SELECT screen_id AS id FROM screen_group_members'),
    ).toEqual([a.screens[0]]);
    for (const table of venueTables) {
      const column = table === 'venues' ? 'id' : 'venue_id';
      const { rows } = await query(
        settings,
        `SELECT ${column} AS venue FROM public.${table}`,
      );
      const other = rows.filter(({ venue }) => venue !== a.venues[0]);
      expect([table, other]).toEqual([table, []]);
    }
    // Only what was published in the assigned venue.
    const [content] = a.content;
    const published: Record<string, [string, string]> = {
      assets: ['id', content.assetId],
      campaigns: ['id', content.campaignId],
      campaign_revisions: ['id', content.campaignRevisionId],
      campaign_decisions: ['revision_id', content.campaignRevisionId],
    };
    for (const [table, [key, id]] of Object.entries(published)) {
      expect([
        table,
        await ids(`SELECT ${key} AS id FROM public.${table}`),
      ]).toEqual([table, [id]]);
    }
    for (const table of tenantTables) {
      if (
        table === 'organizations' ||
        venueTables.includes(table) ||
        table in published
      ) {
        continue;
      }
      expect([table, await visible(settings, table)]).toEqual([table, []]);
    }
  });

  it('sees the logo of an assigned venue, but not of another one', async () => {
    const [, other] = a.content;
    const sql = `SELECT id FROM assets WHERE id = '${other.assetId}'`;
    const settings = as('member', a.editor, a.id);
    for (const [venue, visible] of [
      [a.venues[1], 0],
      [a.venues[0], 1],
    ] as const) {
      await admin.query('UPDATE venues SET logo_asset_id = $2 WHERE id = $1', [
        venue,
        other.assetId,
      ]);
      expect((await query(settings, sql)).count).toBe(visible);
      await admin.query(
        'UPDATE venues SET logo_asset_id = NULL WHERE id = $1',
        [venue],
      );
    }
  });

  it('cannot change venues, memberships or grants', async () => {
    const settings = as('member', a.editor, a.id);
    for (const sql of [
      `UPDATE venues SET name = 'x'`,
      `UPDATE screens SET placement = 'x'`,
      `UPDATE screen_groups SET name = 'x'`,
      'DELETE FROM screen_groups',
      'DELETE FROM screen_group_members',
      `UPDATE memberships SET role = 'administrator'`,
      'DELETE FROM memberships',
      'DELETE FROM membership_venues',
      'UPDATE access_grants SET ended_at = now()',
    ]) {
      expect([sql, (await query(settings, sql)).count]).toEqual([sql, 0]);
    }
    for (const sql of [
      `INSERT INTO membership_venues VALUES ('${a.id}', '${a.editorMembershipId}', '${a.venues[1]}')`,
      `INSERT INTO memberships (organization_id, name, role) VALUES ('${a.id}', 'x', 'editor')`,
      `INSERT INTO invitations (organization_id, membership_id, token_hash)
       VALUES ('${a.id}', '${a.editorMembershipId}', sha256('x'))`,
      `INSERT INTO access_grants (organization_id, operator_id, granted_by, expires_at)
       SELECT '${a.id}', '${operatorId}', app.user_id(), now() + interval '1 hour'`,
    ]) {
      await expect(query(settings, sql)).rejects.toThrow('row-level security');
    }
  });

  it('loses a venue in the next statement after its assignment ends', async () => {
    await inOrganization(b.editor, b.id, async (transaction) => {
      expect(await transaction.venue.count()).toBe(1);
      await admin.query(
        'DELETE FROM membership_venues WHERE membership_id = $1',
        [b.editorMembershipId],
      );
      expect(await transaction.venue.count()).toBe(0);
    });
  });
});

describe('publishing', () => {
  const insertNotice = `INSERT INTO notice_revisions (organization_id, venue_id,
      notice_id, number, title, body, priority, starts_at, ends_at, author_id)
    VALUES ($1, $2, $3, 2, 'x', 'x', 'normal', now(), now() + interval '1 day', $4)`;
  const publishNotice = `INSERT INTO publications (organization_id, venue_id,
      notice_id, notice_revision_id, screen_ids, starts_at, ends_at, published_by)
    VALUES ($1, $2, $3, $4, ARRAY[$5]::uuid[], now(), now() + interval '1 day', $6)`;
  const publishCampaign = publishNotice.replaceAll('notice_', 'campaign_');
  const end = `UPDATE publications SET ended_at = now(), end_reason = 'other',
      ended_by = app.user_id() WHERE id = $1`;

  it('lets an editor write notices of assigned venues in their own name only', async () => {
    const settings = as('member', a.editor, a.id);
    const editor = await userId(a.editor);
    const [own, other] = a.content;
    expect(
      (
        await query(settings, insertNotice, [
          a.id,
          a.venues[0],
          own.noticeId,
          editor,
        ])
      ).count,
    ).toBe(1);
    for (const values of [
      [a.id, a.venues[1], other.noticeId, editor],
      [a.id, a.venues[0], own.noticeId, await userId(a.administrator)],
      [b.id, b.venues[0], b.content[0].noticeId, editor],
    ]) {
      await expect(query(settings, insertNotice, values)).rejects.toThrow(
        'row-level security',
      );
    }
    await expect(
      query(settings, insertNotice, [
        a.id,
        a.venues[0],
        other.noticeId,
        editor,
      ]),
    ).rejects.toThrow('foreign key');
  });

  it('keeps revisions, decisions and publications as they were', async () => {
    for (const person of [a.editor, a.administrator]) {
      const settings = as('member', person, a.id);
      for (const sql of [
        `UPDATE notice_revisions SET title = 'y'`,
        'DELETE FROM notice_revisions',
        'UPDATE campaign_revisions SET position = 1',
        `UPDATE campaign_decisions SET decision = 'rejected'`,
        'DELETE FROM campaign_decisions',
        `UPDATE publications SET screen_ids = '{}'`,
        'UPDATE publications SET published_at = now()',
        'DELETE FROM publications',
        `INSERT INTO publication_targets (organization_id) VALUES ('${a.id}')`,
        'UPDATE publication_targets SET first_generation = 1',
        'DELETE FROM publication_targets',
        `INSERT INTO manifest_assets (organization_id) VALUES ('${a.id}')`,
        `UPDATE idempotency_keys SET response = '1'`,
        `INSERT INTO idempotency_keys (created_at) VALUES (now())`,
      ]) {
        await expect(query(settings, sql)).rejects.toThrow('permission denied');
      }
    }
  });

  it('publishes to screens of the own venue only', async () => {
    const settings = as('member', a.administrator, a.id);
    const user = await userId(a.administrator);
    const [own] = a.content;
    await admin.query(
      `UPDATE publications SET ended_at = now(), ended_by = $2,
         end_reason = 'other' WHERE id = $1`,
      [own.noticePublicationId, user],
    );
    const values = (screen: string) => [
      a.id,
      a.venues[0],
      own.noticeId,
      own.noticeRevisionId,
      screen,
      user,
    ];
    expect(
      (await query(settings, publishNotice, values(a.screens[0]))).count,
    ).toBe(1);
    for (const screen of [a.screens[1], b.screens[0]]) {
      await expect(
        query(settings, publishNotice, values(screen)),
      ).rejects.toThrow('foreign key');
    }
    await admin.query(
      `UPDATE publications SET ended_at = NULL, ended_by = NULL,
         end_reason = NULL WHERE id = $1`,
      [own.noticePublicationId],
    );
    await expect(
      query(settings, publishNotice, values(a.screens[0])),
    ).rejects.toThrow('publications_notice_key');
  });

  it('needs an administrator and an approved revision for a campaign', async () => {
    const [{ campaignId, assetId }] = a.content;
    const user = await userId(a.administrator);
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO campaign_revisions (organization_id, campaign_id, number,
         name, asset_id, position, starts_at, ends_at, author_id)
       VALUES ($1, $2, 2, 'x', $3, 0, now(), now() + interval '1 day', $4)
       RETURNING id`,
      [a.id, campaignId, assetId, user],
    );
    const revisionId = rows[0]!.id;
    await admin.query(
      `UPDATE publications SET ended_at = now(), ended_by = $2,
         end_reason = 'other' WHERE campaign_id = $1`,
      [campaignId, user],
    );
    const publish = async (person: Identity) =>
      query(as('member', person, a.id), publishCampaign, [
        a.id,
        a.venues[0],
        campaignId,
        revisionId,
        a.screens[0],
        await userId(person),
      ]);
    const refused = (person: Identity, reason = 'is not approved') =>
      expect(publish(person)).rejects.toThrow(reason);
    const decide = (decision: string) =>
      admin.query(
        `INSERT INTO campaign_decisions (organization_id, revision_id, decision, decided_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (organization_id, revision_id) DO UPDATE SET decision = $3`,
        [a.id, revisionId, decision, user],
      );
    await refused(a.administrator);
    await decide('rejected');
    await refused(a.administrator);
    await decide('approved');
    await refused(a.editor, 'row-level security');
    expect((await publish(a.administrator)).count).toBe(1);
  });

  it('accepts a decision only from an administrator in their own name', async () => {
    const insert = `INSERT INTO campaign_decisions
        (organization_id, revision_id, decision, decided_by)
      VALUES ($1, $2, 'approved', $3)`;
    const { campaignRevisionId } = a.content[0];
    for (const [caller, decider] of [
      [a.editor, a.editor],
      [a.administrator, a.editor],
      [b.administrator, b.administrator],
    ] as const) {
      await expect(
        query(as('member', caller, a.id), insert, [
          a.id,
          campaignRevisionId,
          await userId(decider),
        ]),
      ).rejects.toThrow('row-level security');
    }
  });

  it('lets an editor end notices of assigned venues only', async () => {
    const tenant = await seedTenant('ending');
    const settings = as('member', tenant.editor, tenant.id);
    const [own, other] = tenant.content;
    for (const [id, count] of [
      [own.noticePublicationId, 1],
      [own.campaignPublicationId, 0],
      [other.noticePublicationId, 0],
    ] as const) {
      expect((await query(settings, end, [id])).count).toBe(count);
    }
  });

  it('creates targets and compile jobs with the publication', async () => {
    const { rows } = await admin.query(
      `SELECT t.publication_id, j.kind FROM publication_targets t
       JOIN jobs j ON j.subject_id = t.screen_id
       WHERE t.publication_id = ANY ($1)`,
      [[a.content[0].noticePublicationId, a.content[1].noticePublicationId]],
    );
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      publication_id: a.content[1].noticePublicationId,
      kind: 'screen.compile',
    });
  });

  it('shows keys of requests to their actor and removes only expired ones', async () => {
    const editor = await userId(a.editor);
    const insert = `INSERT INTO idempotency_keys
      (organization_id, actor_id, key, request_hash, response)
      VALUES ($1, $2, 'x', sha256('x'), '{}')`;
    const settings = as('member', a.editor, a.id);
    expect((await query(settings, insert, [a.id, editor])).count).toBe(1);
    await expect(
      query(settings, insert, [a.id, await userId(a.administrator)]),
    ).rejects.toThrow('row-level security');
    expect(
      (
        await query(
          as('member', a.administrator, a.id),
          'DELETE FROM idempotency_keys',
        )
      ).count,
    ).toBe(0);
  });
});

describe('operator grant', () => {
  it('reads the granted organization only and cannot write', async () => {
    const id = await grantAccess(a);
    const settings = as('grant', operator, a.id);
    for (const table of tenantTables) {
      const organizations = await visible(settings, table);
      expect([table, new Set(organizations)]).toEqual([table, new Set([a.id])]);
      expect(await visible(as('grant', operator, b.id), table)).toEqual([]);
    }
    for (const sql of [
      `UPDATE venues SET name = 'x'`,
      'DELETE FROM memberships',
      'UPDATE access_grants SET ended_at = NULL',
    ]) {
      expect([sql, (await query(settings, sql)).count]).toEqual([sql, 0]);
    }
    await expect(
      query(
        settings,
        `INSERT INTO audit_events (organization_id, actor_operator_id, action, target_type, target_id)
         VALUES ($1, $2, 'venue.updated', 'venue', $1)`,
        [a.id, operatorId],
      ),
    ).rejects.toThrow('row-level security');
    await admin.query(
      'UPDATE access_grants SET ended_at = now() WHERE id = $1',
      [id],
    );
    expect(await visible(settings, 'venues')).toEqual([]);
  });

  it('ends at its expiry', async () => {
    const id = await grantAccess(a, '-1 second');
    expect(await visible(as('grant', operator, a.id), 'venues')).toEqual([]);
    await admin.query('DELETE FROM access_grants WHERE id = $1', [id]);
  });

  it('cannot last more than 24 hours', async () => {
    await expect(
      query(
        as('member', a.administrator, a.id),
        `INSERT INTO access_grants (organization_id, operator_id, granted_by, expires_at)
         SELECT $1, $2, app.user_id(), now() + interval '24 hours 1 minute'`,
        [a.id, operatorId],
      ),
    ).rejects.toThrow('access_grants_expires_at_check');
  });

  it('ends for good when the deployment removes the operator', async () => {
    const temporary = person('temporary-operator');
    const id = await addOperator(test.ownerUrl, temporary);
    const grant = await grantAccess(a);
    await admin.query(
      'UPDATE access_grants SET operator_id = $1 WHERE id = $2',
      [id, grant],
    );
    const settings = as('grant', temporary, a.id);
    expect(await visible(settings, 'venues')).toHaveLength(2);

    await removeOperator(test.ownerUrl, temporary);
    expect(await visible(settings, 'venues')).toEqual([]);
    expect(await listOperators(test.ownerUrl)).toEqual([
      { id: operatorId, ...operator },
    ]);

    expect(await addOperator(test.ownerUrl, temporary)).toBe(id);
    expect(await visible(settings, 'venues')).toEqual([]);
    await removeOperator(test.ownerUrl, temporary);
  });

  it('does not wait for the return of a removed operator', async () => {
    const temporary = person('returning-operator');
    const id = await addOperator(test.ownerUrl, temporary);
    await removeOperator(test.ownerUrl, temporary);
    const grant = () =>
      withOrganization(
        database,
        { identity: a.administrator, organizationId: a.id },
        (transaction) => transaction.$executeRaw`
          INSERT INTO access_grants
            (organization_id, operator_id, granted_by, expires_at)
          SELECT ${a.id}::uuid, ${id}::uuid, app.user_id(),
            now() + interval '1 hour'`,
      );
    // An administrator cannot see that the operator is gone.
    await grant();
    const settings = as('grant', temporary, a.id);
    expect(await visible(settings, 'venues')).toEqual([]);
    await addOperator(test.ownerUrl, temporary);
    expect(await visible(settings, 'venues')).toEqual([]);

    // Adding an active operator again changes nothing.
    await grant();
    await addOperator(test.ownerUrl, temporary);
    expect(await visible(settings, 'venues')).toHaveLength(2);
    await removeOperator(test.ownerUrl, temporary);
  });
});

describe('device', () => {
  const insertEvent = `INSERT INTO playback_events (organization_id, venue_id,
      screen_id, binding_id, id, revision_id, started_at, played_ms, outcome)
    VALUES ($1, $2, $3, $4, gen_random_uuid(), gen_random_uuid(), now(), 0, 'completed')`;

  it('sees its own binding, screen, manifests, heartbeats and events only', async () => {
    const [device] = a.devices;
    const keys: Record<string, [string, string]> = {
      bindings: ['id', device.bindingId],
      screens: ['id', a.screens[0]],
      manifests: ['binding_id', device.bindingId],
      heartbeats: ['binding_id', device.bindingId],
      playback_events: ['binding_id', device.bindingId],
      manifest_assets: ['binding_id', device.bindingId],
    };
    for (const table of tenantTables) {
      const [key, value] = keys[table] ?? [];
      if (key === undefined) {
        expect([table, await visible(device.settings, table)]).toEqual([
          table,
          [],
        ]);
        continue;
      }
      const { rows } = await query(
        device.settings,
        `SELECT ${key} AS key FROM public.${table}`,
      );
      expect([table, rows]).toEqual([table, [{ key: value }]]);
    }
  });

  it.each<[string, () => Settings]>([
    ['an unknown token', () => ({ context: 'device', device_token: 'ab' })],
    ['no token', () => ({ context: 'device' })],
    [
      'a token in another context',
      () => ({ ...a.devices[0].settings, context: 'member' }),
    ],
  ])('sees nothing with %s', async (_, settings) => {
    for (const table of tenantTables) {
      expect([table, await visible(settings(), table)]).toEqual([table, []]);
    }
  });

  it('cannot report for another device, screen or organization', async () => {
    const { settings, bindingId } = a.devices[0];
    const own = [a.id, a.venues[0], a.screens[0], bindingId];
    expect((await query(settings, insertEvent, own)).count).toBe(1);
    for (const values of [
      [a.id, a.venues[1], a.screens[1], a.devices[1].bindingId],
      [b.id, b.venues[0], b.screens[0], b.devices[0].bindingId],
    ]) {
      await expect(query(settings, insertEvent, values)).rejects.toThrow(
        'row-level security',
      );
    }
    for (const values of [
      [a.id, a.venues[1], a.screens[1], bindingId],
      [b.id, b.venues[0], b.screens[0], bindingId],
    ]) {
      await expect(query(settings, insertEvent, values)).rejects.toThrow(
        'foreign key',
      );
    }
  });

  it('cannot change its state or its manifests', async () => {
    const { settings } = a.devices[0];
    for (const sql of [
      `UPDATE manifests SET activated_at = now()`,
      `UPDATE screens SET generation = 5`,
      `UPDATE heartbeats SET queued_events = 0`,
      'DELETE FROM playback_events',
      `INSERT INTO bindings (organization_id) VALUES (gen_random_uuid())`,
      `UPDATE bindings SET public_key = sha256('x')`,
    ]) {
      await expect(query(settings, sql)).rejects.toThrow('permission denied');
    }
    await expect(
      query(
        settings,
        `UPDATE bindings SET status = 'revoked', revoked_at = now(),
           revocation_reason = 'other'`,
      ),
    ).rejects.toThrow('row-level security');
    expect(
      (await query(settings, 'UPDATE bindings SET last_event_at = now()'))
        .count,
    ).toBe(1);
  });

  it('loses access in the next statement after a revocation or expiry', async () => {
    const tenant = await seedTenant('device-end');
    const [first, second] = tenant.devices;
    await admin.query(
      `UPDATE bindings SET status = 'revoked', revoked_at = now(),
         revocation_reason = 'lost' WHERE id = $1`,
      [first.bindingId],
    );
    await admin.query(
      `UPDATE device_tokens SET expires_at = now() - interval '1 second'
       WHERE binding_id = $1`,
      [second.bindingId],
    );
    for (const { settings } of tenant.devices) {
      expect(await visible(settings, 'manifests')).toEqual([]);
      expect(await visible(settings, 'bindings')).toEqual([]);
    }
  });

  it('leaves challenges and tokens to the restricted functions', async () => {
    expect(internalTables).toEqual(['device_challenges', 'device_tokens']);
    for (const settings of [
      a.devices[0].settings,
      as('member', a.administrator, a.id),
    ]) {
      for (const table of internalTables) {
        for (const sql of [`SELECT FROM ${table}`, `DELETE FROM ${table}`]) {
          await expect(query(settings, sql)).rejects.toThrow(
            'permission denied',
          );
        }
      }
      await expect(
        query(settings, 'SELECT code_hash FROM pairings'),
      ).rejects.toThrow('permission denied');
    }
  });
});

describe('bindings', () => {
  it('cannot be revived, moved or created by an administrator', async () => {
    const tenant = await seedTenant('binding-rules');
    const settings = as('member', tenant.administrator, tenant.id);
    await admin.query(
      `UPDATE bindings SET status = 'revoked', revoked_at = now(),
         revocation_reason = 'lost' WHERE id = $1`,
      [tenant.devices[0].bindingId],
    );
    expect(
      (
        await query(
          settings,
          `UPDATE bindings SET status = 'current', revoked_at = NULL,
             revocation_reason = NULL WHERE id = $1`,
          [tenant.devices[0].bindingId],
        )
      ).count,
    ).toBe(0);
    for (const sql of [
      `UPDATE bindings SET screen_id = '${tenant.screens[0]}'`,
      `INSERT INTO bindings (organization_id) VALUES ('${tenant.id}')`,
      'DELETE FROM bindings',
      'UPDATE screens SET generation = 5',
      `INSERT INTO manifests (organization_id) VALUES ('${tenant.id}')`,
      `SELECT * FROM app.reserve_generation('${tenant.id}', '${tenant.screens[1]}')`,
    ]) {
      await expect(query(settings, sql)).rejects.toThrow('permission denied');
    }
  });

  it('allow one current binding for each screen and one use of a key', async () => {
    const insert = `INSERT INTO bindings
        (organization_id, venue_id, screen_id, public_key, status, confirmed_at)
      SELECT organization_id, venue_id, screen_id, $2, 'current', now()
      FROM bindings WHERE id = $1`;
    const { bindingId } = a.devices[0];
    await expect(
      admin.query(insert, [bindingId, randomBytes(32)]),
    ).rejects.toThrow('bindings_current_key');
    const { rows } = await admin.query<{ public_key: Buffer }>(
      'SELECT public_key FROM bindings WHERE id = $1',
      [b.devices[0].bindingId],
    );
    await expect(
      admin.query(insert, [bindingId, rows[0]!.public_key]),
    ).rejects.toThrow('bindings_public_key_key');
  });

  it('do not open for an editor', async () => {
    const settings = as('member', a.editor, a.id);
    expect(
      (
        await query(
          settings,
          `UPDATE bindings SET status = 'revoked', revoked_at = now(),
             revocation_reason = 'other'`,
        )
      ).count,
    ).toBe(0);
    await expect(
      query(
        settings,
        `INSERT INTO pairings (organization_id, venue_id, screen_id, code_hash)
         VALUES ($1, $2, $3, sha256('x'))`,
        [a.id, a.venues[0], a.screens[0]],
      ),
    ).rejects.toThrow('row-level security');
  });
});

describe('device functions', () => {
  it('return only the documented fields', async () => {
    const columns = async (sql: string, values: unknown[]) =>
      Object.keys((await query({}, sql, values)).rows[0] ?? {});
    const { bindingId, settings } = a.devices[0];
    expect(
      await columns('SELECT * FROM app.claim_device($1, $1)', [hash('x')]),
    ).toEqual(['outcome', 'binding_id', 'binding_expires_at']);
    expect(
      await columns('SELECT app.create_challenge($1, $2) AS expires_at', [
        bindingId,
        hash('x'),
      ]),
    ).toEqual(['expires_at']);
    expect(
      await columns('SELECT * FROM app.issue_device_token($1, $2, 10)', [
        bindingId,
        hash('x'),
      ]),
    ).toEqual(['outcome', 'token_expires_at', 'retry_after_seconds']);
    const token = Buffer.from(settings.device_token!, 'hex');
    expect(
      (await query({}, 'SELECT * FROM app.resolve_device_token($1)', [token]))
        .rows,
    ).toEqual([
      {
        organization_id: a.id,
        venue_id: a.venues[0],
        screen_id: a.screens[0],
        binding_id: bindingId,
        binding_status: 'current',
      },
    ]);
    await admin.query(
      `INSERT INTO device_challenges SELECT $1, organization_id, id,
         now() + interval '1 minute' FROM bindings WHERE id = $2`,
      [hash('challenge'), bindingId],
    );
    expect(
      await columns('SELECT * FROM app.redeem_challenge($1, $2)', [
        bindingId,
        hash('challenge'),
      ]),
    ).toEqual(['challenge_expires_at', 'public_key', 'binding_status']);
  });

  it('for operators refuse everyone else', async () => {
    for (const settings of [
      {},
      as('identity', a.administrator),
      as('member', operator, a.id),
      a.devices[0].settings,
    ]) {
      for (const sql of [
        'SELECT * FROM app.list_device_health(NULL, NULL, NULL, 10)',
        `SELECT * FROM app.revoke_binding('${a.devices[0].bindingId}', 'lost')`,
      ]) {
        await expect(query(settings, sql)).rejects.toThrow('platform operator');
      }
    }
    const { rows } = await query(
      as('identity', operator),
      'SELECT * FROM app.list_device_health(NULL, NULL, NULL, 1)',
    );
    expect(Object.keys(rows[0] ?? {})).toEqual([
      'binding_id',
      'organization_id',
      'screen_id',
      'created_at',
      'confirmed_at',
      'last_contact_at',
      'issued_generation',
      'active_generation',
      'staged_generation',
      'highest_accepted_generation',
      'supported_schemas',
      'queued_events',
      'lost_events',
      'diagnostics',
    ]);
  });
});

describe('audit history', () => {
  const insert = `INSERT INTO audit_events
    (organization_id, actor_user_id, action, target_type, target_id)
    VALUES ($1, $2, 'test', 'venue', $1)`;

  it('accepts only the caller as the actor', async () => {
    const settings = as('member', a.editor, a.id);
    const { rows } = await admin.query<{ id: string; subject: string }>(
      'SELECT id, subject FROM users',
    );
    const userId = (subject: string) =>
      rows.find((row) => row.subject === subject)?.id;
    expect(
      (await query(settings, insert, [a.id, userId('a-editor')])).count,
    ).toBe(1);
    for (const values of [
      [a.id, userId('a-administrator')],
      [b.id, userId('a-editor')],
    ]) {
      await expect(query(settings, insert, values)).rejects.toThrow(
        'row-level security',
      );
    }
  });

  it('cannot be changed, deleted or backdated', async () => {
    const settings = as('member', a.administrator, a.id);
    for (const sql of [
      `UPDATE audit_events SET action = 'x'`,
      'DELETE FROM audit_events',
      'TRUNCATE audit_events',
      `INSERT INTO audit_events (organization_id, actor_user_id, action, target_type, target_id, occurred_at)
       SELECT '${a.id}', app.user_id(), 'x', 'venue', '${a.id}', now()`,
    ]) {
      await expect(query(settings, sql)).rejects.toThrow('permission denied');
    }
  });
});

/** A tenant with two administrators. */
async function twoAdministrators(name: string) {
  const tenant = await seedTenant(name);
  const other = person(`${name}-other`);
  const otherId = await invite(
    tenant.administrator,
    tenant.id,
    'administrator',
    `${name}-other`,
  );
  await signIn(other, (transaction) =>
    acceptInvitation(transaction, hash(`${name}-other`)),
  );
  const { rows } = await admin.query<{ id: string }>(
    `SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.organization_id = $1 AND u.subject = $2`,
    [tenant.id, tenant.administrator.subject],
  );
  return { tenant, other, otherId, firstId: rows[0]!.id };
}

describe('accept_invitation', () => {
  const accept = 'SELECT * FROM app.accept_invitation($1)';

  it('returns only the documented fields', async () => {
    await invite(a.administrator, a.id, 'editor', 'fields');
    const { rows } = await query(as('identity', b.editor), accept, [
      hash('fields'),
    ]);
    expect(rows).toEqual([
      {
        outcome: 'accepted',
        accepted_organization_id: a.id,
        accepted_membership_id: expect.any(String) as string,
      },
    ]);
  });

  it('accepts a token once, also under concurrency', async () => {
    await invite(a.administrator, a.id, 'editor', 'race');
    const outcomes = await Promise.all(
      ['race-1', 'race-2', 'race-3'].map((subject) =>
        signIn(person(subject), (transaction) =>
          acceptInvitation(transaction, hash('race')),
        ),
      ),
    );
    expect(outcomes.map(({ outcome }) => outcome).sort()).toEqual([
      'accepted',
      'invalid',
      'invalid',
    ]);
  });

  it.each(['invited member', 'inviter'])(
    'does not deadlock with the removal of the %s',
    async (removed) => {
      const token = `deadlock-${removed}`;
      const { tenant, other, otherId } = await twoAdministrators(token);
      const id = await invite(other, tenant.id, 'editor', token);
      await admin.query('BEGIN');
      let accepting;
      try {
        // The locks of a removal, in its order.
        await admin.query(
          `SELECT pg_advisory_xact_lock(
             hashtextextended('memberships ' || $1::uuid::text, 0))`,
          [tenant.id],
        );
        await admin.query('SELECT FROM memberships WHERE id = $1 FOR UPDATE', [
          id,
        ]);
        accepting = signIn(b.editor, (transaction) =>
          acceptInvitation(transaction, hash(token)),
        ).catch((error: unknown) => error);
        await vi.waitFor(async () => {
          const { rows } = await admin.query<{ waiting: number }>(
            `SELECT count(DISTINCT l.pid)::int AS waiting
             FROM pg_locks l JOIN pg_stat_activity s USING (pid)
             WHERE NOT l.granted AND s.datname = current_database()`,
          );
          expect(rows[0]?.waiting).toBe(1);
        });
        await admin.query('DELETE FROM memberships WHERE id = $1', [
          removed === 'inviter' ? otherId : id,
        ]);
        await admin.query('COMMIT');
      } finally {
        await admin.query('ROLLBACK');
      }
      expect(await accepting).toMatchObject({ outcome: 'invalid' });
    },
  );

  it('refuses an expired or unknown token', async () => {
    const id = await invite(a.administrator, a.id, 'editor', 'expired');
    await admin.query(
      `UPDATE invitations SET expires_at = now() - interval '1 second' WHERE membership_id = $1`,
      [id],
    );
    for (const token of ['expired', 'unknown']) {
      expect(
        await signIn(b.editor, (transaction) =>
          acceptInvitation(transaction, hash(token)),
        ),
      ).toMatchObject({ outcome: 'invalid' });
    }
  });

  it('keeps the invitation when the caller is already a member', async () => {
    await invite(a.administrator, a.id, 'editor', 'twice');
    expect(
      await signIn(a.editor, (transaction) =>
        acceptInvitation(transaction, hash('twice')),
      ),
    ).toMatchObject({ outcome: 'already_member' });
    expect(
      await signIn(person('newcomer'), (transaction) =>
        acceptInvitation(transaction, hash('twice')),
      ),
    ).toMatchObject({ outcome: 'accepted', organizationId: a.id });
  });

  it('needs the identity context and a user record', async () => {
    for (const settings of [
      {},
      as('member', a.administrator, a.id),
      as('identity', person('no-record')),
    ]) {
      await expect(query(settings, accept, [hash('x')])).rejects.toThrow(
        'signed-in user',
      );
    }
  });
});

describe('last administrator', () => {
  const remove = 'DELETE FROM memberships WHERE id = $1';

  it('cannot be removed or demoted, whatever the application checks', async () => {
    const tenant = await seedTenant('single');
    const settings = as('member', tenant.administrator, tenant.id);
    for (const sql of [
      `DELETE FROM memberships WHERE user_id IS NOT NULL`,
      `UPDATE memberships SET role = 'editor' WHERE role = 'administrator'`,
    ]) {
      await expect(query(settings, sql)).rejects.toMatchObject({
        code: 'LU001',
      });
    }
    const error: unknown = await inOrganization(
      tenant.administrator,
      tenant.id,
      (transaction) => transaction.membership.deleteMany(),
    ).catch((reason: unknown) => reason);
    expect(isLastAdministratorError(error)).toBe(true);
  });

  it.each([
    ['remove', remove],
    ['demote', `UPDATE memberships SET role = 'editor' WHERE id = $1`],
  ])('stays when two %s each other', async (_, sql) => {
    const { tenant, other, otherId, firstId } = await twoAdministrators(
      `pair-${_}`,
    );
    const second = new pg.Client({ connectionString: test.apiUrl });
    await second.connect();
    const enter = async (client: pg.Client, identity: Identity, id: string) => {
      await client.query('BEGIN');
      const settings = as('member', identity, id);
      for (const [name, value] of Object.entries(settings)) {
        await client.query('SELECT set_config($1, $2, true)', [
          `lumora.${name}`,
          value,
        ]);
      }
    };
    try {
      // The spelling of an ID must not matter.
      await enter(runtime, tenant.administrator, tenant.id.toUpperCase());
      await enter(second, other, tenant.id);
      expect((await runtime.query(sql, [otherId])).rowCount).toBe(1);
      const blocked = second.query(sql, [firstId]).then(
        () => 'changed',
        (error: { code: string }) => error.code,
      );
      // Give the second statement time to reach the lock.
      await new Promise((resolve) => setTimeout(resolve, 200));
      await runtime.query('COMMIT');
      expect(await blocked).toBe('LU001');
    } finally {
      await runtime.query('ROLLBACK');
      await second.query('ROLLBACK');
      await second.end();
    }
    const { rows } = await admin.query(
      `SELECT id FROM memberships WHERE organization_id = $1
         AND role = 'administrator' AND user_id IS NOT NULL`,
      [tenant.id],
    );
    expect(rows).toEqual([{ id: firstId }]);
  });

  it.each(['REPEATABLE READ', 'SERIALIZABLE'])(
    'cannot change under %s, which would hide other changes',
    async (level) => {
      const { tenant, otherId } = await twoAdministrators(`level-${level}`);
      const settings = as('member', tenant.administrator, tenant.id);
      await runtime.query(
        `SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL ${level}`,
      );
      try {
        for (const sql of [
          remove,
          `UPDATE memberships SET role = 'editor' WHERE id = $1`,
        ]) {
          await expect(query(settings, sql, [otherId])).rejects.toThrow(
            'READ COMMITTED',
          );
        }
      } finally {
        await runtime.query(
          'SET SESSION CHARACTERISTICS AS TRANSACTION ISOLATION LEVEL READ COMMITTED',
        );
      }
      expect((await query(settings, remove, [otherId])).count).toBe(1);
    },
  );

  it.each([
    ['removed', remove],
    ['demoted', `UPDATE memberships SET role = 'editor' WHERE id = $1`],
  ])('takes no invitation or grant along when %s', async (_, sql) => {
    const { tenant, other, otherId } = await twoAdministrators(`gone-${_}`);
    const token = `back-${_}`;
    await invite(other, tenant.id, 'administrator', token);
    await grantAccess({ ...tenant, administrator: other });
    const settings = as('grant', operator, tenant.id);
    expect(await visible(settings, 'venues')).toHaveLength(2);

    // Only the database rules act here, not the clean-up of the API.
    await inOrganization(tenant.administrator, tenant.id, (transaction) =>
      transaction.$executeRawUnsafe(sql.replace('$1', `'${otherId}'`)),
    );
    expect(await visible(settings, 'venues')).toEqual([]);
    expect(
      await signIn(person(`${_}-again`), (transaction) =>
        acceptInvitation(transaction, hash(token)),
      ),
    ).toMatchObject({ outcome: 'invalid' });
  });

  it('keeps members whom a removed administrator had invited', async () => {
    const { tenant, other, otherId } = await twoAdministrators('inviter');
    const id = await invite(other, tenant.id, 'editor', 'inviter-member');
    const member = person('inviter-member');
    await signIn(member, (transaction) =>
      acceptInvitation(transaction, hash('inviter-member')),
    );
    await inOrganization(tenant.administrator, tenant.id, (transaction) =>
      transaction.membership.deleteMany({ where: { id: otherId } }),
    );
    const { rowCount } = await admin.query(
      'SELECT FROM memberships WHERE id = $1',
      [id],
    );
    expect(rowCount).toBe(1);
  });

  it('cannot invite in the name of someone else', async () => {
    const settings = as('member', a.administrator, a.id);
    for (const inviter of [null, a.editorMembershipId]) {
      await expect(
        query(
          settings,
          `INSERT INTO memberships (organization_id, name, role, invited_by)
           VALUES ($1, 'x', 'administrator', $2)`,
          [a.id, inviter],
        ),
      ).rejects.toThrow('row-level security');
    }
  });
});

describe('reissue_first_invitation', () => {
  const reissue = 'SELECT * FROM app.reissue_first_invitation($1, $2)';
  const settings = as('identity', operator);

  async function emptyOrganization(name: string, expired: boolean) {
    const { id } = await withIdentity(
      database,
      { identity: operator },
      (transaction) =>
        createOrganization(transaction, {
          name,
          administratorName: name,
          tokenHash: hash(name),
        }),
    );
    if (expired) {
      await admin.query(
        `UPDATE invitations SET expires_at = now() - interval '1 second'
         WHERE organization_id = $1`,
        [id],
      );
    }
    return id;
  }

  it('replaces an expired invitation and audits it', async () => {
    const id = await emptyOrganization('reissue-expired', true);
    const { rows } = await query(settings, reissue, [id, hash('new')]);
    expect(rows).toEqual([
      {
        outcome: 'reissued',
        membership_id: expect.any(String) as string,
        invitation_expires_at: expect.any(Date) as Date,
      },
    ]);
    const outcomes = await Promise.all(
      ['new-1', 'new-2'].map((token) =>
        withIdentity(database, { identity: operator }, (transaction) =>
          reissueFirstInvitation(transaction, {
            organizationId: id,
            tokenHash: hash(token),
          }),
        ),
      ),
    );
    expect(outcomes.map(({ outcome }) => outcome).sort()).toEqual([
      'not_expired',
      'reissued',
    ]);
    const events = await admin.query(
      `SELECT actor_operator_id FROM audit_events
       WHERE organization_id = $1 AND action = 'invitation.reissued'`,
      [id],
    );
    expect(events.rows).toEqual([{ actor_operator_id: operatorId }]);
  });

  it('refuses a valid invitation, an organization with a member and an unknown one', async () => {
    const open = await emptyOrganization('reissue-open', false);
    // The organization has an expired invitation, but also members.
    await admin.query(
      `UPDATE invitations SET expires_at = now() - interval '1 second'
       WHERE organization_id = $1`,
      [b.id],
    );
    for (const [id, outcome] of [
      [open, 'not_expired'],
      [b.id, 'has_member'],
      [randomUUID(), 'unknown'],
    ]) {
      const { rows } = await query(settings, reissue, [id, hash('x')]);
      expect(rows).toEqual([
        { outcome, membership_id: null, invitation_expires_at: null },
      ]);
    }
  });

  it('refuses everyone but an operator', async () => {
    for (const other of [
      {},
      as('identity', a.administrator),
      as('member', operator, a.id),
      as('grant', operator, a.id),
    ]) {
      await expect(query(other, reissue, [a.id, hash('x')])).rejects.toThrow(
        'platform operator',
      );
    }
  });
});

describe('operator functions', () => {
  const list = 'SELECT * FROM app.list_organizations(NULL, NULL, 500)';
  const create = `SELECT * FROM app.create_organization('c', 'c', sha256('c'))`;

  it('return only the documented fields', async () => {
    const settings = as('identity', operator);
    const listed = await query(settings, list);
    expect(listed.rows.slice(0, 2)).toEqual([
      { id: a.id, name: 'a', created_at: expect.any(Date) as Date },
      { id: b.id, name: 'b', created_at: expect.any(Date) as Date },
    ]);
    const created = await query(settings, create);
    expect(Object.keys(created.rows[0] ?? {})).toEqual([
      'organization_id',
      'created_at',
      'membership_id',
      'invitation_expires_at',
    ]);
  });

  it('page through organizations', async () => {
    const page = (after: { createdAt: Date; id: string } | null) =>
      withIdentity(database, { identity: operator }, (transaction) =>
        listOrganizations(transaction, { after, limit: 1 }),
      );
    const [first] = await page(null);
    const [second] = await page(first!);
    expect([first?.id, second?.id]).toEqual([a.id, b.id]);
    expect(await page({ createdAt: new Date(), id: b.id })).toEqual([]);
  });

  it('write an audit entry for each call', async () => {
    const count = async () => {
      const { rows } = await admin.query<{ count: string }>(
        `SELECT count(*) FROM platform_audit_events
         WHERE operator_id = $1 AND action = 'organizations.listed'`,
        [operatorId],
      );
      return Number(rows[0]?.count);
    };
    const before = await count();
    await withIdentity(database, { identity: operator }, (transaction) =>
      listOrganizations(transaction, { after: null, limit: 1 }),
    );
    expect(await count()).toBe(before + 1);
    const { rows } = await admin.query(
      `SELECT actor_operator_id FROM audit_events
       WHERE organization_id = $1 AND action = 'organization.created'`,
      [a.id],
    );
    expect(rows).toEqual([{ actor_operator_id: operatorId }]);
  });

  it('refuse everyone else', async () => {
    for (const settings of [
      {},
      as('identity', a.administrator),
      as('identity', person('temporary-operator')),
      as('member', operator, a.id),
      as('identity', { ...operator, issuer: 'https://other.test' }),
    ]) {
      for (const sql of [list, create]) {
        await expect(query(settings, sql)).rejects.toThrow('platform operator');
      }
    }
  });

  it('do not open tenant tables to the operator', async () => {
    const settings = as('identity', operator);
    for (const table of tenantTables.filter(
      (name) => name !== 'access_grants',
    )) {
      expect([table, await visible(settings, table)]).toEqual([table, []]);
    }
  });
});
