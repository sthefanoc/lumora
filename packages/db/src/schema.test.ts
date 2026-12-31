import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertRuntimeRole,
  createDatabase,
  JOB_TRANSACTION_MS,
  TIMEOUTS,
} from './client.ts';
import { prisma } from './deploy.ts';
import { findSchemaProblems } from './guard.ts';
import { breakingStatements } from './migrations.ts';
import { tables } from './tables.ts';
import { createTestDatabase, type TestDatabase } from './testing.ts';

// Rules that also hold for the tables and functions of later tasks. Extend a
// list only together with decision 0007.

/** Every schema that is not part of PostgreSQL. */
const applicationSchema = `pronamespace::regnamespace::text !~ '^(pg_|information_schema$)'`;

const contextHelpers = [
  'app.access()',
  'app.assigned_venue_ids()',
  'app.device_binding_id()',
  'app.membership_id()',
  'app.operator_id()',
  'app.user_id()',
];
/** The API has no right to call these. */
const workerFunctions = [
  'app.claim_job(text[])',
  'app.compiled_screen_id()',
  'app.worker_organization_id()',
];
/** Triggers that need to see rows which the caller cannot. */
const triggers = [
  'app.apply_binding()',
  'app.apply_heartbeat()',
  'app.apply_publication()',
  'app.apply_venue()',
  'app.check_playback()',
  'app.keep_administrator()',
  'app.mark_reporting_incomplete()',
];
/** Only for the screen of a leased compile job. */
const compilerFunctions = [
  'app.reserve_generation(uuid,uuid)',
  'app.store_manifest(uuid,uuid,uuid,bigint,integer,text,bytea,timestamp with time zone,timestamp with time zone)',
];
const restrictedFunctions = [
  'app.accept_invitation(bytea)',
  'app.claim_device(bytea,bytea)',
  'app.create_challenge(uuid,bytea)',
  'app.create_organization(text,text,bytea)',
  'app.issue_device_token(uuid,bytea,integer)',
  'app.list_device_health(uuid,timestamp with time zone,uuid,integer)',
  'app.list_organizations(timestamp with time zone,uuid,integer)',
  'app.redeem_challenge(uuid,bytea)',
  'app.reissue_first_invitation(uuid,bytea)',
  'app.resolve_device_token(bytea)',
  'app.revoke_binding(uuid,text)',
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
  it('confines every table to its classified scope', async () => {
    expect(await findSchemaProblems(admin, tables)).toEqual([]);
  });

  const table = `CREATE TABLE public.samples (
      organization_id uuid NOT NULL REFERENCES public.organizations (id),
      venue_id uuid NOT NULL, id uuid NOT NULL, PRIMARY KEY (organization_id, id));
    ALTER TABLE public.samples ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.samples FORCE ROW LEVEL SECURITY;`;
  const policy = (expression: string, to = 'lumora_api', kind = 'SELECT') =>
    `${table} CREATE POLICY p ON public.samples FOR ${kind} TO ${to}
      ${kind === 'INSERT' ? 'WITH CHECK' : 'USING'} (${expression});`;
  const inOrganization = 'organization_id = (SELECT app.organization_id())';
  const assigned = 'venue_id = ANY ((SELECT app.assigned_venue_ids())::uuid[])';
  const venueForm = `${inOrganization}
    AND ((SELECT app.reads_all_venues()) OR ${assigned})`;

  const inJob = 'organization_id = (SELECT app.worker_organization_id())';

  /** Applies a change, checks the schema and undoes the change. */
  async function problemsAfter(
    sql: string,
    added: Partial<typeof tables> = { samples: { scope: 'venue' } },
  ): Promise<string[]> {
    await admin.query('BEGIN');
    try {
      await admin.query(sql);
      return await findSchemaProblems(admin, {
        ...tables,
        ...added,
      } as typeof tables);
    } finally {
      await admin.query('ROLLBACK');
    }
  }

  it.each([
    ['venue form', policy(venueForm)],
    [
      'administrator form',
      policy(
        `${inOrganization} AND (SELECT app.is_administrator())`,
        'lumora_api',
        'INSERT',
      ),
    ],
    ['narrower form', policy(`${venueForm} AND id IS NOT NULL`)],
    ['no policy', table],
    [
      'worker form',
      `${policy(inJob, 'lumora_worker')}
       GRANT SELECT ON public.samples TO lumora_worker;`,
    ],
    [
      'narrower worker form',
      policy(`${inJob} AND id IS NOT NULL`, 'lumora_worker'),
    ],
  ])('accepts a new table with the %s', async (_, sql) => {
    expect(await problemsAfter(sql)).toEqual([]);
  });

  it.each<[string, string, string, Partial<typeof tables>?]>([
    ['is not classified', policy(venueForm), 'not classified', {}],
    ['is open to everyone', policy('true'), 'not a standard form'],
    [
      'accepts any new row',
      policy('true', 'lumora_api', 'INSERT'),
      'not a standard form',
    ],
    [
      'accepts any change',
      policy(venueForm, 'lumora_api', 'UPDATE').replace(
        /;$/,
        ' WITH CHECK (true);',
      ),
      'not a standard form',
    ],
    [
      'adds an alternative',
      policy(`(${venueForm}) OR true`),
      'not a standard form',
    ],
    [
      'adds an alternative first',
      policy(`true OR (${venueForm})`),
      'not a standard form',
    ],
    [
      'hides an alternative',
      policy(`(${inOrganization} OR true) AND (SELECT app.reads_all_venues())`),
      'not a standard form',
    ],
    ['is open to the worker', policy('true', 'lumora_worker'), 'worker form'],
    [
      'gives the worker an alternative',
      policy(`${inJob} OR true`, 'lumora_worker'),
      'worker form',
    ],
    [
      'accepts any new row of the worker',
      policy('true', 'lumora_worker', 'INSERT'),
      'worker form',
    ],
    ['ignores the venue', policy(inOrganization), 'not a standard form'],
    ['ignores the organization', policy(assigned), 'not a standard form'],
    ['has a policy for the public', policy('true', 'PUBLIC'), 'unknown role'],
    [
      'hides its venue',
      policy(venueForm),
      'venue column',
      { samples: { scope: 'organization' } },
    ],
    [
      'is not forced',
      table.replace(/ALTER TABLE \S+ FORCE.*;$/, ''),
      'not enabled and forced',
    ],
    [
      'is open to another role',
      `${table} GRANT SELECT ON public.samples TO PUBLIC;`,
      'unknown role',
    ],
    [
      'grants a column to another role',
      `${table} GRANT SELECT (id) ON public.samples TO PUBLIC;`,
      'unknown role',
    ],
    [
      'is internal and open to the runtime role',
      `${table} GRANT SELECT (id) ON public.samples TO lumora_api;`,
      'internal table is open',
      { samples: { scope: 'internal' } },
    ],
    [
      'has no organization in its key',
      table.replace('(organization_id, id)', '(id)'),
      'primary key',
    ],
    [
      'refers to a venue without the organization',
      `${table} CREATE UNIQUE INDEX ON public.screens (id);
      ALTER TABLE public.samples ADD CONSTRAINT f FOREIGN KEY (id) REFERENCES public.screens (id);`,
      'foreign key without',
    ],
    [
      'is in another schema',
      'CREATE SCHEMA other; CREATE TABLE other.samples (id uuid);',
      'other.samples: not classified',
      {},
    ],
    [
      'is a view',
      'CREATE VIEW app.samples AS SELECT * FROM public.venues;',
      'app.samples: not classified',
      {},
    ],
    ['was removed', 'SELECT 1;', 'does not exist'],
    [
      'opens an existing table',
      'CREATE POLICY p ON public.venues TO lumora_api USING (true);',
      'public.venues p',
      {},
    ],
    [
      'has an exception that ignores the context',
      policy('true'),
      'does not use the context',
      { samples: { scope: 'venue', exceptions: { p: 'x' } } },
    ],
  ])('rejects a table that %s', async (_, sql, problem, added) => {
    expect((await problemsAfter(sql, added)).join('\n')).toContain(problem);
  });

  it('is not bypassed by a role of the application', async () => {
    expect(
      await column(`
        SELECT rolname AS value FROM pg_roles
        WHERE rolname IN ('lumora_api', 'lumora_functions', 'lumora_worker')
          AND NOT (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole)
        ORDER BY 1`),
    ).toEqual(['lumora_api', 'lumora_functions', 'lumora_worker']);
    expect(
      await column(`
        SELECT relname AS value FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
        WHERE r.rolname IN ('lumora_api', 'lumora_functions', 'lumora_worker')`),
    ).toEqual([]);
  });

  it('gives the public no privilege on functions', async () => {
    expect(
      await column(`
        SELECT oid::regprocedure::text AS value FROM pg_proc
        WHERE ${applicationSchema}
          AND EXISTS (SELECT FROM aclexplode(coalesce(proacl, acldefault('f', proowner)))
                      WHERE grantee = 0)`),
    ).toEqual([]);
  });
});

describe('functions with the rights of their owner', () => {
  it('are exactly the documented ones', async () => {
    expect(
      await column(`
        SELECT oid::regprocedure::text AS value FROM pg_proc
        WHERE ${applicationSchema} AND prosecdef ORDER BY 1`),
    ).toEqual(
      [
        ...contextHelpers,
        ...triggers,
        ...restrictedFunctions,
        ...compilerFunctions,
        ...workerFunctions,
      ].sort(),
    );
  });

  it('give each service only its own', async () => {
    expect(
      await column(`
        SELECT oid::regprocedure::text AS value FROM pg_proc
        WHERE ${applicationSchema} AND prosecdef
          AND NOT has_function_privilege('lumora_api', oid, 'EXECUTE')
        ORDER BY 1`),
    ).toEqual([...compilerFunctions, ...workerFunctions].sort());
    expect(
      await column(`
        SELECT oid::regprocedure::text AS value FROM pg_proc
        WHERE ${applicationSchema}
          AND has_function_privilege('lumora_worker', oid, 'EXECUTE')
        ORDER BY 1`),
    ).toEqual(
      [
        'app.requested_job_id()',
        ...workerFunctions,
        ...compilerFunctions,
      ].sort(),
    );
  });

  it('belong to lumora_functions, fix the search path and use no dynamic SQL', async () => {
    expect(
      await column(`
        SELECT oid::regprocedure::text AS value FROM pg_proc
        WHERE prosecdef AND ${applicationSchema}
          AND NOT (proowner = 'lumora_functions'::regrole
            AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
            AND prosrc !~* '\\mexecute\\M')`),
    ).toEqual([]);
  });
});

describe('time limits', () => {
  it.each(['lumora_api', 'lumora_worker'] as const)(
    'are enforced by the server for %s',
    async (role) => {
      const url = role === 'lumora_api' ? test.apiUrl : test.workerUrl;
      const database = createDatabase({ role, url });
      try {
        const [limits] = await database.$queryRaw<unknown[]>`
          SELECT current_setting('statement_timeout')::interval = make_interval(secs => ${TIMEOUTS[role].statement / 1000}) AS statement,
            current_setting('lock_timeout')::interval = make_interval(secs => ${TIMEOUTS[role].lock / 1000}) AS lock,
            current_setting('idle_in_transaction_session_timeout')::interval = make_interval(secs => ${TIMEOUTS[role].idleInTransaction / 1000}) AS idle`;
        expect(limits).toEqual({ statement: true, lock: true, idle: true });
      } finally {
        await database.$disconnect();
      }
    },
  );

  it('let the API outlast a stalled worker within its own transaction', () => {
    const { lumora_api: api, lumora_worker: worker } = TIMEOUTS;
    const longest =
      JOB_TRANSACTION_MS + Math.max(worker.statement, worker.idleInTransaction);
    expect(api.lock).toBeGreaterThan(longest);
    expect(api.statement).toBeGreaterThan(api.lock);
    // The default of Prisma for an interactive transaction.
    expect(api.statement).toBeLessThan(5000);
  });
});

describe('assertRuntimeRole', () => {
  it.each(['lumora_api', 'lumora_worker'] as const)(
    'accepts only %s',
    async (role) => {
      for (const [url, member] of [
        [test.apiUrl, 'lumora_api'],
        [test.workerUrl, 'lumora_worker'],
        [test.ownerUrl, null],
        [test.adminUrl, null],
      ] as const) {
        const database = createDatabase({ role: 'lumora_api', url });
        try {
          const check = assertRuntimeRole(database, role);
          if (member === role) await expect(check).resolves.toBeUndefined();
          else await expect(check).rejects.toThrow(role);
        } finally {
          await database.$disconnect();
        }
      }
    },
  );

  it('refuses a login that is a member of both services', async () => {
    const both = new URL(test.workerUrl);
    await admin.query(`GRANT lumora_api TO ${both.username}`);
    const database = createDatabase({
      role: 'lumora_worker',
      url: test.workerUrl,
    });
    try {
      for (const role of ['lumora_api', 'lumora_worker'] as const) {
        await expect(assertRuntimeRole(database, role)).rejects.toThrow(role);
      }
    } finally {
      await database.$disconnect();
      await admin.query(`REVOKE lumora_api FROM ${both.username}`);
    }
  });
});
