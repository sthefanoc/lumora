import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertRuntimeRole, createDatabase } from './client.ts';
import { prisma } from './deploy.ts';
import { breakingStatements } from './migrations.ts';
import { createTestDatabase, type TestDatabase } from './testing.ts';

// Rules that also hold for the tables and functions of later tasks. Extend a
// list only together with decision 0007.

/** Tables whose rows belong to no single organization. */
const globalTables = [
  'organizations',
  'platform_audit_events',
  'platform_operators',
  'users',
];

const contextHelpers = [
  'app.access()',
  'app.assigned_venue_ids()',
  'app.operator_id()',
  'app.user_id()',
];
const restrictedFunctions = [
  'app.accept_invitation(bytea)',
  'app.create_organization(text,text,bytea)',
  'app.list_organizations(timestamp with time zone,uuid,integer)',
];

let test: TestDatabase;
let admin: pg.Client;

beforeAll(async () => {
  test = await createTestDatabase();
  admin = new pg.Client({ connectionString: test.adminUrl });
  await admin.connect();
}, 60_000);

afterAll(async () => {
  await admin.end();
  await test.drop();
});

async function column(sql: string): Promise<string[]> {
  const { rows } = await admin.query<{ value: string }>(sql);
  return rows.map(({ value }) => value);
}

describe('migrations', () => {
  it('produce the Prisma schema', async () => {
    await expect(
      prisma(
        test.ownerUrl,
        ...['migrate', 'diff', '--from-config-datasource'],
        ...['--to-schema', 'prisma/schema', '--exit-code'],
      ),
    ).resolves.toContain('No difference detected');
  });

  it('can run again without a change', async () => {
    await expect(prisma(test.ownerUrl, 'migrate', 'deploy')).resolves.toContain(
      'No pending migrations',
    );
  });

  const directory = path.resolve(import.meta.dirname, '../prisma/migrations');
  const migrations = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);

  it.each(migrations)('%s keeps the prior release working', (name) => {
    const sql = readFileSync(path.join(directory, name, 'migration.sql'));
    expect(breakingStatements(sql.toString())).toEqual([]);
  });
});

describe('row-level security', () => {
  it('is enabled and forced on every table', async () => {
    expect(
      await column(`
        SELECT relname AS value FROM pg_class
        WHERE relnamespace = 'public'::regnamespace
          AND relkind IN ('r', 'p') AND relname <> '_prisma_migrations'
          AND NOT (relrowsecurity AND relforcerowsecurity)`),
    ).toEqual([]);
  });

  it('has no view, which would read with the rights of its owner', async () => {
    expect(
      await column(`
        SELECT relname AS value FROM pg_class
        WHERE relnamespace IN ('public'::regnamespace, 'app'::regnamespace)
          AND relkind IN ('v', 'm')`),
    ).toEqual([]);
  });

  it('gives every tenant table a primary key that starts with the organization', async () => {
    expect(
      await column(`
        SELECT c.relname AS value FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace
          AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'
          AND NOT EXISTS (
            SELECT FROM pg_index i
            JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
            WHERE i.indrelid = c.oid AND i.indisprimary
              AND a.attname = 'organization_id')
        ORDER BY 1`),
    ).toEqual(globalTables);
  });

  it('includes the organization in every foreign key between tenant tables', async () => {
    expect(
      await column(`
        SELECT f.conname AS value FROM pg_constraint f
        JOIN pg_class target ON target.oid = f.confrelid
        WHERE f.contype = 'f'
          AND target.relname NOT IN ('platform_operators', 'users')
          AND NOT EXISTS (
            SELECT FROM pg_attribute a
            WHERE a.attrelid = f.conrelid AND a.attnum = ANY (f.conkey)
              AND a.attname = 'organization_id')`),
    ).toEqual([]);
  });

  it('is not bypassed by a role of the application', async () => {
    expect(
      await column(`
        SELECT rolname AS value FROM pg_roles
        WHERE rolname IN ('lumora_api', 'lumora_functions')
          AND NOT (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole)
        ORDER BY 1`),
    ).toEqual(['lumora_api', 'lumora_functions']);
    expect(
      await column(`
        SELECT relname AS value FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
        WHERE r.rolname IN ('lumora_api', 'lumora_functions')`),
    ).toEqual([]);
  });

  it('gives the public no privilege on tables or functions', async () => {
    expect(
      await column(`
        SELECT oid::regprocedure::text AS value FROM pg_proc
        WHERE pronamespace = 'app'::regnamespace
          AND EXISTS (SELECT FROM aclexplode(coalesce(proacl, acldefault('f', proowner)))
                      WHERE grantee = 0)
        UNION ALL
        SELECT relname FROM pg_class
        WHERE relnamespace = 'public'::regnamespace
          AND EXISTS (SELECT FROM aclexplode(relacl) WHERE grantee = 0)`),
    ).toEqual([]);
  });
});

describe('functions with the rights of their owner', () => {
  it('are exactly the documented ones', async () => {
    expect(
      await column(`
        SELECT oid::regprocedure::text AS value FROM pg_proc
        WHERE pronamespace IN ('app'::regnamespace, 'public'::regnamespace)
          AND prosecdef ORDER BY 1`),
    ).toEqual([...contextHelpers, ...restrictedFunctions].sort());
  });

  it('belong to lumora_functions, fix the search path and use no dynamic SQL', async () => {
    expect(
      await column(`
        SELECT oid::regprocedure::text AS value FROM pg_proc
        WHERE prosecdef AND pronamespace = 'app'::regnamespace
          AND NOT (proowner = 'lumora_functions'::regrole
            AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
            AND prosrc !~* '\\mexecute\\M')`),
    ).toEqual([]);
  });
});

describe('assertRuntimeRole', () => {
  it('accepts only the runtime role', async () => {
    for (const [url, valid] of [
      [test.apiUrl, true],
      [test.ownerUrl, false],
      [test.adminUrl, false],
    ] as const) {
      const database = createDatabase({ url });
      try {
        const check = assertRuntimeRole(database);
        if (valid) await expect(check).resolves.toBeUndefined();
        else await expect(check).rejects.toThrow('lumora_api');
      } finally {
        await database.$disconnect();
      }
    }
  });
});
