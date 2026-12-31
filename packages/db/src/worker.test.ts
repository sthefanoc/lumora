import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from './client.ts';
import { LeaseLostError, withJob } from './context.ts';
import type { PrismaClient } from './generated/client.ts';
import {
  claimJob,
  finishJob,
  postponeJob,
  renewLease,
  type ClaimedJob,
} from './jobs.ts';
import { tables } from './tables.ts';
import { createTestDatabase, type TestDatabase } from './testing.ts';

// Every query runs as the role of the worker. The superuser connection only
// prepares rows, moves time and reads results. Stored times are rounded to
// milliseconds, so jobs that are due now were due one second ago.

const kinds = ['asset.process'] as const;

interface Tenant {
  id: string;
  asset: string;
}

let test: TestDatabase;
let database: PrismaClient;
let admin: pg.Client;
let runtime: pg.Client;
let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  test = await createTestDatabase();
  database = createDatabase({
    role: 'lumora_worker',
    url: test.workerUrl,
    maxConnections: 4,
  });
  admin = new pg.Client({ connectionString: test.adminUrl });
  runtime = new pg.Client({ connectionString: test.workerUrl });
  await Promise.all([admin.connect(), runtime.connect()]);
  a = await seed('a');
  b = await seed('b');
}, 60_000);

afterAll(async () => {
  await Promise.all([database.$disconnect(), admin.end(), runtime.end()]);
  await test.drop();
});

beforeEach(async () => {
  await admin.query('DELETE FROM jobs');
  await admin.query('DELETE FROM assets');
  for (const { id, asset } of [a, b]) await addAsset(id, asset);
});

async function seed(name: string): Promise<Tenant> {
  const { rows } = await admin.query<{ id: string }>(
    'INSERT INTO organizations (name) VALUES ($1) RETURNING id',
    [name],
  );
  return { id: rows[0]!.id, asset: randomUUID() };
}

const addAsset = (organization: string, id: string) =>
  admin.query(
    `INSERT INTO assets
       (organization_id, id, state, source_mime_type, source_length, source_digest)
     VALUES ($1, $2, 'processing', 'image/png', 1, $3)`,
    [organization, id, 'a'.repeat(64)],
  );

const addJob = ({ id, asset }: Tenant, age = '1 second') =>
  admin.query(
    `INSERT INTO jobs (organization_id, kind, subject_id, run_at)
     VALUES ($1, 'asset.process', $2, now() - $3::interval)`,
    [id, asset, age],
  );

const endLease = (job: ClaimedJob) =>
  admin.query(
    `UPDATE jobs SET leased_until = now() - interval '1 second' WHERE id = $1`,
    [job.id],
  );

async function claim(): Promise<ClaimedJob> {
  const job = await claimJob(database, kinds);
  if (!job) throw new Error('No job');
  return job;
}

/** Runs plain SQL as the worker role with any settings, then rolls back. */
async function query(
  settings: Record<string, string>,
  sql: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<Record<string, unknown>>> {
  await runtime.query('BEGIN');
  try {
    for (const [name, value] of Object.entries(settings)) {
      await runtime.query('SELECT set_config($1, $2, true)', [
        `lumora.${name}`,
        value,
      ]);
    }
    return await runtime.query<Record<string, unknown>>(sql, values);
  } finally {
    await runtime.query('ROLLBACK');
  }
}

const settingsOf = (job: ClaimedJob) => ({
  context: 'worker',
  organization_id: job.organizationId,
  job_id: job.id,
  lease_token: job.leaseToken,
});

describe('claim_job', () => {
  it('returns only the documented fields of the oldest due job', async () => {
    await addJob(a);
    await addJob(b, '1 minute');
    const { rows } = await query({}, 'SELECT * FROM app.claim_job($1)', [
      [...kinds],
    ]);
    expect(rows).toEqual([
      {
        organization_id: b.id,
        id: expect.any(String) as string,
        kind: 'asset.process',
        subject_id: b.asset,
        attempt: 1,
        lease_token: expect.any(String) as string,
      },
    ]);
  });

  it('ignores other kinds and jobs that are not due', async () => {
    await addJob(a, '-1 minute');
    expect(await claimJob(database, kinds)).toBeNull();
    await addJob(b);
    expect(await claimJob(database, ['asset.clean'])).toBeNull();
    expect(await claimJob(database, [])).toBeNull();
  });

  it('gives a job to one of several workers', async () => {
    await addJob(a);
    await addJob(b);
    const jobs = await Promise.all(
      [1, 2, 3, 4].map(() => claimJob(database, kinds)),
    );
    const claimed = jobs.filter((job) => job !== null);
    expect(claimed.map(({ subjectId }) => subjectId).sort()).toEqual(
      [a.asset, b.asset].sort(),
    );
  });

  it('leases one job also when the statistics are out of date', async () => {
    // For one row, the planner puts the choice of the next job inside a loop.
    // It could then lease others, which no worker would know of.
    await addJob(a);
    await admin.query('VACUUM (FULL, ANALYZE) jobs');
    await admin.query(
      `INSERT INTO jobs (organization_id, kind, subject_id, run_at)
       SELECT $1, 'asset.process', gen_random_uuid(), now() - interval '1 second'
       FROM generate_series(1, 5)`,
      [a.id],
    );
    const { rows } = await query({}, 'SELECT * FROM app.claim_job($1)', [
      [...kinds],
    ]);
    expect(rows).toHaveLength(1);
  });

  it('gives the job away again after the lease, and counts the attempt', async () => {
    await addJob(a);
    const first = await claim();
    expect(await claimJob(database, kinds)).toBeNull();
    await endLease(first);
    const second = await claim();
    expect(second).toMatchObject({ id: first.id, attempt: 2 });
    expect(second.leaseToken).not.toBe(first.leaseToken);
  });

  it('cannot be called by the API', async () => {
    const api = new pg.Client({ connectionString: test.apiUrl });
    await api.connect();
    try {
      for (const sql of [
        `SELECT * FROM app.claim_job('{asset.process}')`,
        'SELECT app.worker_organization_id()',
        'SELECT lease_token FROM jobs',
        `UPDATE jobs SET run_at = now() - interval '1 second'`,
        'DELETE FROM jobs',
      ]) {
        await expect(api.query(sql)).rejects.toThrow('permission denied');
      }
    } finally {
      await api.end();
    }
  });
});

describe('worker context', () => {
  const assets = 'SELECT id FROM assets';

  it('shows the organization and the job of the lease only', async () => {
    await addJob(a, '1 minute');
    await addJob(b);
    const job = await claim();
    expect(job.organizationId).toBe(a.id);
    expect((await query(settingsOf(job), assets)).rows).toEqual([
      { id: a.asset },
    ]);
    expect((await query(settingsOf(job), 'SELECT id FROM jobs')).rows).toEqual([
      { id: job.id },
    ]);
  });

  it('shows nothing without a valid lease', async () => {
    await addJob(a, '1 minute');
    await addJob(b);
    const job = await claim();
    const other = await claim();
    const valid = settingsOf(job);
    const cases: [string, Record<string, string>][] = [
      ['no context', {}],
      ['another context', { ...valid, context: 'member' }],
      ['a forged organization', { ...valid, organization_id: b.id }],
      ['the job of another worker', { ...valid, job_id: other.id }],
      ['a wrong token', { ...valid, lease_token: randomUUID() }],
      ['no token', { ...valid, lease_token: '' }],
    ];
    const check = async (name: string, settings: Record<string, string>) => {
      for (const table of ['assets', 'jobs']) {
        const select = await query(settings, `SELECT id FROM ${table}`);
        expect([name, table, select.rows]).toEqual([name, table, []]);
      }
      for (const sql of [
        `UPDATE assets SET state = 'failed', failure_code = 'x'`,
        `UPDATE jobs SET run_at = now() - interval '1 second'`,
        'DELETE FROM jobs',
      ]) {
        const { rowCount } = await query(settings, sql);
        expect([name, sql, rowCount]).toEqual([name, sql, 0]);
      }
    };
    for (const [name, settings] of cases) await check(name, settings);
    await endLease(job);
    await check('an expired lease', valid);
  });

  it('has no right to any other table', async () => {
    await addJob(a);
    const settings = settingsOf(await claim());
    for (const table of Object.keys(tables)) {
      if (['assets', 'jobs', 'publication_targets'].includes(table)) continue;
      await expect(
        query(settings, `SELECT * FROM public.${table}`),
      ).rejects.toThrow('permission denied');
    }
  });

  it('changes results of its organization only, and never moves a record', async () => {
    await addJob(a, '1 minute');
    const settings = settingsOf(await claim());
    const { rowCount } = await query(
      settings,
      `UPDATE assets SET state = 'failed', failure_code = 'x'`,
    );
    expect(rowCount).toBe(1);
    for (const sql of [
      `UPDATE assets SET organization_id = '${b.id}'`,
      `UPDATE assets SET source_digest = '${'b'.repeat(64)}'`,
      'UPDATE assets SET rights_expire_at = NULL',
      'DELETE FROM assets',
      `INSERT INTO assets (organization_id, source_mime_type, source_length, source_digest)
       VALUES ('${a.id}', 'image/png', 1, '${'a'.repeat(64)}')`,
      `INSERT INTO jobs (organization_id, kind, subject_id) VALUES ('${a.id}', 'x', '${a.asset}')`,
      `UPDATE jobs SET subject_id = '${b.asset}'`,
    ]) {
      await expect(query(settings, sql)).rejects.toThrow('permission denied');
    }
  });

  it('cannot change a finished asset', async () => {
    await admin.query(
      `UPDATE assets SET state = 'ready', digest = $2, byte_length = 1,
         mime_type = 'image/png', width = 1, height = 1, duration_ms = 10000
       WHERE id = $1`,
      [a.asset, 'b'.repeat(64)],
    );
    await addJob(a);
    const settings = settingsOf(await claim());
    for (const sql of [
      `UPDATE assets SET digest = '${'c'.repeat(64)}'`,
      `UPDATE assets SET state = 'failed', failure_code = 'x'`,
    ]) {
      expect((await query(settings, sql)).rowCount).toBe(0);
    }
  });
});

describe('withJob', () => {
  it('stores nothing after the lease was lost', async () => {
    await addJob(a);
    const stale = await claim();
    await endLease(stale);
    const current = await claim();
    const work = () => Promise.resolve('done');
    await expect(withJob(database, stale, work)).rejects.toThrow(
      LeaseLostError,
    );
    await expect(withJob(database, current, work)).resolves.toBe('done');
  });

  it('keeps the job from another worker until the result is stored', async () => {
    await addJob(a);
    const job = await claim();
    await withJob(database, job, async (transaction) => {
      await finishJob(transaction, job);
      // Not visible to others yet, but locked, also when its lease ends.
      expect(await claimJob(database, kinds)).toBeNull();
    });
    const { rowCount } = await admin.query('SELECT FROM jobs');
    expect(rowCount).toBe(0);
  });

  it('undoes a transaction in which the lease ends', async () => {
    await addJob(a);
    const job = await claim();
    await admin.query(
      `UPDATE jobs SET leased_until = now() + interval '500 milliseconds'`,
    );
    const late = withJob(database, job, async (transaction) => {
      await transaction.asset.updateMany({
        data: { state: 'failed', failureCode: 'x' },
      });
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(await claimJob(database, kinds)).toBeNull();
      await finishJob(transaction, job);
    });
    await expect(late).rejects.toThrow(LeaseLostError);
    const { rows } = await admin.query(
      'SELECT state FROM assets WHERE id = $1',
      [a.asset],
    );
    expect(rows).toEqual([{ state: 'processing' }]);
  });

  it('renews and postpones the job', async () => {
    await addJob(a);
    const job = await claim();
    await admin.query(
      `UPDATE jobs SET leased_until = now() + interval '5 seconds'`,
    );
    await withJob(database, job, (transaction) => renewLease(transaction, job));
    const { rows } = await admin.query(
      `SELECT leased_until > now() + interval '110 seconds' AS renewed FROM jobs`,
    );
    expect(rows).toEqual([{ renewed: true }]);

    await withJob(database, job, (transaction) =>
      postponeJob(transaction, job, { delayMs: 60_000, attempts: 0 }),
    );
    expect(await claimJob(database, kinds)).toBeNull();
    await admin.query(`UPDATE jobs SET run_at = now() - interval '1 second'`);
    expect(await claim()).toMatchObject({ id: job.id, attempt: 1 });
  });
});

describe('value checks', () => {
  it.each([
    [`state = 'ready'`, 'assets_normalized_check'],
    [`state = 'other'`, 'assets_state_check'],
    [`state = 'failed'`, 'assets_failure_code_check'],
    [`failure_code = 'x'`, 'assets_failure_code_check'],
    ['source_length = 104857601', 'assets_source_length_check'],
    [`source_digest = 'x'`, 'assets_source_digest_check'],
    [`source_mime_type = 'text/html'`, 'assets_source_mime_type_check'],
    ['width = 1', 'assets_normalized_check'],
  ])('refuse %s', async (change, constraint) => {
    await expect(admin.query(`UPDATE assets SET ${change}`)).rejects.toThrow(
      constraint,
    );
  });

  it.each([
    [`mime_type = 'image/jpeg'`, 'assets_mime_type_check'],
    ['width = 1921', 'assets_width_check'],
    ['duration_ms = 9999', 'assets_duration_ms_check'],
  ])('refuse a ready image with %s', async (change, constraint) => {
    await admin.query(
      `UPDATE assets SET state = 'ready', digest = $1, byte_length = 1,
         mime_type = 'image/png', width = 1, height = 1, duration_ms = 10000`,
      ['b'.repeat(64)],
    );
    await expect(admin.query(`UPDATE assets SET ${change}`)).rejects.toThrow(
      constraint,
    );
  });
});
