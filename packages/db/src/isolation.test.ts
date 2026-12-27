import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const tenantTables = Object.keys(tables).filter(
  (name) => tables[name]?.scope !== 'global',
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
  database = createDatabase({ url: test.apiUrl, maxConnections: 4 });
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
  const pending = await invite(administrator, id, 'editor', `${name}-pending`);
  await inOrganization(administrator, id, async (transaction) => {
    for (const venueId of venues) {
      await transaction.membershipVenue.create({
        data: { organizationId: id, membershipId: pending, venueId },
      });
    }
  });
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
  };
}

type Settings = Partial<
  Record<'context' | 'issuer' | 'subject' | 'organization_id', string>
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
    const single = createDatabase({ url: test.apiUrl, maxConnections: 1 });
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
    for (const table of tenantTables) {
      if (table === 'organizations' || venueTables.includes(table)) continue;
      expect([table, await visible(settings, table)]).toEqual([table, []]);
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

  /** A tenant with two administrators, and connections as each of them. */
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
