import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import type { ManifestPayload } from '@lumora/contracts';
import { createDatabase, type PrismaClient } from '@lumora/db';
import { createTestDatabase, type TestDatabase } from '@lumora/db/testing';
import { localManifestKey, type ManifestKey } from '@lumora/signing';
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
import { MAX_ATTEMPTS, runNextJob } from '../queue.ts';
import { compileScreens, type CompilerOptions } from './compiler.ts';

// PostgreSQL and the worker's role are real. The superuser connection plays the
// API and moves time. The tests of the API cover the way from a request.

const HOUR_MS = 60 * 60 * 1000;
const never = new AbortController().signal;

let test: TestDatabase;
let database: PrismaClient;
let admin: pg.Client;
let organization: string;
let venue: string;
const user = randomUUID();
let logs: unknown[][];

const { privateKey } = generateKeyPairSync('ed25519');
const key = localManifestKey(
  'test-1',
  privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
);

const insert = async (sql: string, values: unknown[]): Promise<string> => {
  const { rows } = await admin.query<{ id: string }>(
    `INSERT INTO ${sql} RETURNING id`,
    values,
  );
  return rows[0]!.id;
};

beforeAll(async () => {
  test = await createTestDatabase();
  database = createDatabase({
    role: 'lumora_worker',
    url: test.workerUrl,
    maxConnections: 6,
  });
  admin = new pg.Client({ connectionString: test.adminUrl });
  await admin.connect();
  organization = await insert(`organizations (name) VALUES ('a')`, []);
}, 60_000);

beforeEach(async () => {
  logs = [];
  await admin.query('DELETE FROM jobs');
  // A change of a venue compiles all of its screens, so each test has its own.
  venue = await insert(
    `venues (organization_id, name, time_zone, locale, hours, branding_name)
     VALUES ($1, 'x', 'America/Sao_Paulo', 'pt-BR', '"always"', 'Towers')`,
    [organization],
  );
});

afterAll(async () => {
  await Promise.all([database.$disconnect(), admin.end()]);
  await test.drop();
});

/** A screen with a confirmed device, unless `device` is false. */
async function addScreen(device = true): Promise<string> {
  const id = await insert(
    `screens (organization_id, venue_id, placement, orientation)
     VALUES ($1, $2, 'x', 'portrait')`,
    [organization, venue],
  );
  if (device) await pair(id);
  return id;
}

async function pair(screen: string): Promise<string> {
  await admin.query(
    `UPDATE bindings SET status = 'revoked', revoked_at = now(),
       revocation_reason = 'retired' WHERE screen_id = $1 AND status = 'current'`,
    [screen],
  );
  const id = await insert(
    `bindings (organization_id, venue_id, screen_id, public_key)
     VALUES ($1, $2, $3, $4)`,
    [organization, venue, screen, randomBytes(32)],
  );
  await admin.query(
    `UPDATE bindings SET status = 'current', confirmed_at = now() WHERE id = $1`,
    [id],
  );
  return id;
}

const hours = (value: number) => new Date(Date.now() + value * HOUR_MS);

async function publishNotice(
  screens: string[],
  { startsAt = hours(-1), endsAt = hours(24) } = {},
): Promise<{ id: string; noticeId: string }> {
  const noticeId = await insert(
    'notices (organization_id, venue_id) VALUES ($1, $2)',
    [organization, venue],
  );
  const revision = await insert(
    `notice_revisions (organization_id, venue_id, notice_id, number, title,
       body, priority, starts_at, ends_at, author_id)
     VALUES ($1, $2, $3, 1, 'Title', 'Body', 'priority', $4, $5, $6)`,
    [organization, venue, noticeId, startsAt, endsAt, user],
  );
  const id = await insert(
    `publications (organization_id, venue_id, notice_id, notice_revision_id,
       screen_ids, starts_at, ends_at, published_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [organization, venue, noticeId, revision, screens, startsAt, endsAt, user],
  );
  return { id, noticeId };
}

async function publishCampaign(
  screens: string[],
  rightsExpireAt: Date | null = null,
  digest = randomBytes(32).toString('hex'),
) {
  const assetId = await insert(
    `assets (organization_id, state, source_mime_type, source_length,
       source_digest, digest, byte_length, mime_type, width, height,
       duration_ms, rights_expire_at)
     VALUES ($1, 'ready', 'video/mp4', 1, $2, $2, 7, 'video/mp4', 10, 10, 4000, $3)`,
    [organization, digest, rightsExpireAt],
  );
  const campaignId = await insert('campaigns (organization_id) VALUES ($1)', [
    organization,
  ]);
  const revisionId = await insert(
    `campaign_revisions (organization_id, campaign_id, number, name, asset_id,
       position, starts_at, ends_at, author_id)
     VALUES ($1, $2, 1, 'x', $3, 4, $4, $5, $6)`,
    [organization, campaignId, assetId, hours(-1), hours(48), user],
  );
  await admin.query(
    `INSERT INTO campaign_decisions (organization_id, revision_id, decision, decided_by)
     VALUES ($1, $2, 'approved', $3)`,
    [organization, revisionId, user],
  );
  const id = await insert(
    `publications (organization_id, venue_id, campaign_id,
       campaign_revision_id, screen_ids, starts_at, ends_at, published_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      organization,
      venue,
      campaignId,
      revisionId,
      screens,
      hours(-1),
      hours(48),
      user,
    ],
  );
  return { id, campaignId, revisionId, assetId, digest };
}

const end = (publication: string) =>
  admin.query(
    `UPDATE publications SET ended_at = now(), ended_by = $2,
       end_reason = 'other' WHERE id = $1`,
    [publication, user],
  );

const work = (options: Partial<CompilerOptions> = {}, shutdown = never) =>
  runNextJob(
    {
      database,
      log: (...entry) => logs.push(entry),
      handlers: {
        'screen.compile': compileScreens({ database, key, ...options }),
      },
    },
    shutdown,
  );

/** Makes waiting jobs due. */
const advance = () =>
  admin.query(`UPDATE jobs SET run_at = now() - interval '1 second'`);

async function compile(options?: Partial<CompilerOptions>): Promise<void> {
  await advance();
  while (await work(options));
}

async function manifests(screen: string): Promise<ManifestPayload[]> {
  const { rows } = await admin.query<{ jws: string }>(
    'SELECT jws FROM manifests WHERE screen_id = $1 ORDER BY generation',
    [screen],
  );
  return rows.map(
    ({ jws }) =>
      JSON.parse(
        Buffer.from(jws.split('.')[1]!, 'base64url').toString(),
      ) as ManifestPayload,
  );
}
const latest = async (screen: string) => (await manifests(screen)).at(-1)!;

async function readJob(screen: string) {
  const { rows } = await admin.query<{
    attempts: number;
    minutes: number;
    leased: boolean;
  }>(
    `SELECT attempts, round(extract(epoch FROM run_at - now()) / 60)::int AS minutes,
       lease_token IS NOT NULL AS leased FROM jobs WHERE subject_id = $1`,
    [screen],
  );
  return rows[0];
}

const target = async (publication: string, screen: string) => {
  const { rows } = await admin.query<{
    first: number | null;
    removed: number | null;
  }>(
    `SELECT first_generation::int AS first, removed_generation::int AS removed
     FROM publication_targets WHERE publication_id = $1 AND screen_id = $2`,
    [publication, screen],
  );
  return rows[0];
};

describe('a compiled manifest', () => {
  it('has the schedule of its screen and a lease of 96 hours', async () => {
    const screen = await addScreen();
    const notice = await publishNotice([screen]);
    const campaign = await publishCampaign([screen]);
    const now = new Date();
    await compile({ now: () => now });
    const manifest = await latest(screen);
    expect(manifest).toMatchObject({
      schema: 1,
      generation: 1,
      issuedAt: now.toISOString(),
      validUntil: new Date(now.getTime() + 96 * HOUR_MS).toISOString(),
      timeZone: 'America/Sao_Paulo',
      locale: 'pt-BR',
      hours: 'always',
      branding: { name: 'Towers', logoDigest: null },
      assets: [
        { digest: campaign.digest, byteLength: 7, mimeType: 'video/mp4' },
      ],
    });
    expect(manifest.items).toMatchObject([
      {
        kind: 'notice',
        id: notice.noticeId,
        priority: 'priority',
        title: 'Title',
      },
      {
        kind: 'media',
        id: campaign.campaignId,
        revisionId: campaign.revisionId,
        position: 4,
        durationMs: 4000,
      },
    ]);
    const { rows } = await admin.query(
      'SELECT generation::int, asset_id FROM manifest_assets WHERE screen_id = $1',
      [screen],
    );
    expect(rows).toEqual([{ generation: 1, asset_id: campaign.assetId }]);
  });

  it('is renewed after 12 hours, with 84 hours left', async () => {
    const screen = await addScreen();
    await compile();
    expect(await readJob(screen)).toEqual({
      attempts: 0,
      minutes: 12 * 60,
      leased: false,
    });
    expect(await work()).toBe(false);
    const later = hours(12);
    await compile({ now: () => later });
    const [first, second] = await manifests(screen);
    expect(second?.generation).toBe(2);
    expect(Date.parse(first!.validUntil) - later.getTime()).toBeGreaterThan(
      83.9 * HOUR_MS,
    );
    expect(Date.parse(second!.validUntil) - later.getTime()).toBe(96 * HOUR_MS);
  });

  it('has only what can be shown during the lease', async () => {
    const screen = await addScreen();
    const past = await publishNotice([screen], {
      startsAt: hours(-3),
      endsAt: hours(-1),
    });
    const far = await publishNotice([screen], {
      startsAt: hours(97),
      endsAt: hours(120),
    });
    const next = await publishNotice([screen], {
      startsAt: hours(95),
      endsAt: hours(120),
    });
    const ended = await publishNotice([screen]);
    await end(ended.id);
    await compile();
    expect((await latest(screen)).items.map(({ id }) => id)).toEqual([
      next.noticeId,
    ]);
    // A renewal adds the later one long before its start.
    await compile({ now: () => hours(12) });
    expect((await latest(screen)).items).toHaveLength(2);
    expect(await target(far.id, screen)).toEqual({ first: 2, removed: null });
    expect(await target(past.id, screen)).toEqual({
      first: null,
      removed: null,
    });
  });

  it('ends media with its usage rights', async () => {
    const screen = await addScreen();
    const rights = hours(10);
    const bounded = await publishCampaign([screen], rights);
    await compile();
    expect((await latest(screen)).items).toMatchObject([
      { id: bounded.campaignId, end: rights.toISOString() },
    ]);
    await compile({ now: () => hours(11) });
    expect(await latest(screen)).toMatchObject({ items: [], assets: [] });
    expect(await target(bounded.id, screen)).toEqual({ first: 1, removed: 2 });
  });

  it('never has media without an approval', async () => {
    const screen = await addScreen();
    const { revisionId } = await publishCampaign([screen]);
    // Nothing in the service does this.
    for (const sql of [
      `UPDATE campaign_decisions SET decision = 'rejected' WHERE revision_id = $1`,
      'DELETE FROM campaign_decisions WHERE revision_id = $1',
    ]) {
      await admin.query(sql, [revisionId]);
      await compile();
      expect(await latest(screen)).toMatchObject({ items: [], assets: [] });
    }
  });

  it('lists a file once when two assets have the same content', async () => {
    const screen = await addScreen();
    const digest = 'd'.repeat(64);
    await publishCampaign([screen], null, digest);
    await publishCampaign([screen], hours(5), digest);
    await compile();
    const { items, assets } = await latest(screen);
    expect(items).toHaveLength(2);
    expect(assets).toHaveLength(1);
  });

  it('belongs to one screen and leaves the others alone', async () => {
    const [screen, sibling] = [await addScreen(), await addScreen()];
    await compile();
    const { id } = await publishNotice([screen]);
    expect(await work()).toBe(true);
    expect(await work()).toBe(false);
    await end(id);
    expect(await work()).toBe(true);
    expect(await work()).toBe(false);
    expect((await manifests(screen)).map(({ items }) => items.length)).toEqual([
      0, 1, 0,
    ]);
    expect(await target(id, screen)).toEqual({ first: 2, removed: 3 });
    expect(await manifests(sibling)).toHaveLength(1);
  });
});

describe('a screen without a device', () => {
  it('uses no generation and is compiled once it has one', async () => {
    const screen = await addScreen(false);
    const { id } = await publishNotice([screen]);
    await compile();
    expect(await readJob(screen)).toBeUndefined();
    expect(await manifests(screen)).toEqual([]);
    const binding = await pair(screen);
    await compile();
    expect(await latest(screen)).toMatchObject({
      bindingId: binding,
      generation: 1,
      items: [{ kind: 'notice' }],
    });
    // The replacement continues the counter.
    await pair(screen);
    await compile();
    expect((await latest(screen)).generation).toBe(2);
    await admin.query(
      `UPDATE bindings SET status = 'revoked', revoked_at = now(),
         revocation_reason = 'lost' WHERE screen_id = $1 AND status = 'current'`,
      [screen],
    );
    await end(id);
    await compile();
    expect(await target(id, screen)).toEqual({ first: 1, removed: 3 });
    expect(await readJob(screen)).toBeUndefined();
  });
});

describe('the outbox', () => {
  it('has no job for a publication that was rolled back', async () => {
    const screen = await addScreen();
    await compile();
    await admin.query('BEGIN');
    const { id } = await publishNotice([screen]);
    await admin.query('ROLLBACK');
    expect(await work()).toBe(false);
    expect(await target(id, screen)).toBeUndefined();
  });

  it('repeats a compilation that failed or crashed between its steps', async () => {
    const screen = await addScreen();
    const { id } = await publishNotice([screen]);
    const broken: ManifestKey = {
      kid: 'x',
      sign: () => Promise.reject(new Error('Key service away')),
    };
    // After the generation was reserved, before anything was stored.
    await advance();
    await work({ key: broken });
    expect(await manifests(screen)).toEqual([]);
    expect(await target(id, screen)).toEqual({ first: null, removed: null });
    expect(await readJob(screen)).toMatchObject({ attempts: 1, leased: false });
    expect(logs.at(-1)).toMatchObject(['error', 'job_failed', {}]);

    // A worker that died leaves a lease, which ends by itself.
    await admin.query(
      `UPDATE jobs SET lease_token = gen_random_uuid(), run_at = now(),
         leased_until = now() + interval '2 minutes'`,
    );
    expect(await work()).toBe(false);
    await admin.query(`UPDATE jobs SET leased_until = now()`);
    await compile();
    // The failure did not use up a generation.
    expect(await latest(screen)).toMatchObject({
      generation: 1,
      items: [{ kind: 'notice' }],
    });
  });

  it('continues hourly after every attempt failed', async () => {
    const screen = await addScreen();
    await compile();
    await publishNotice([screen]);
    await admin.query('UPDATE jobs SET attempts = $1', [MAX_ATTEMPTS]);
    await work();
    expect(logs.at(-1)).toMatchObject(['error', 'job_given_up', {}]);
    expect(await readJob(screen)).toEqual({
      attempts: 0,
      minutes: 60,
      leased: false,
    });
    // The screen keeps its last manifest until then.
    expect(await manifests(screen)).toHaveLength(1);
    await compile();
    expect((await latest(screen)).items).toHaveLength(1);
  });

  it.each(['a failed attempt', 'giving up'])(
    'keeps a change due that commits before %s ends the job',
    async (end) => {
      const screen = await addScreen();
      await compile();
      const gaveUp = end === 'giving up';
      await admin.query('UPDATE jobs SET run_at = now(), attempts = $1', [
        gaveUp ? MAX_ATTEMPTS : 0,
      ]);
      const compiler = compileScreens({ database, key });
      await runNextJob(
        {
          database,
          log: (...entry) => logs.push(entry),
          handlers: {
            'screen.compile': {
              run: async () => {
                await publishNotice([screen]);
                throw new Error('x');
              },
              giveUp: async (job) => {
                await publishNotice([screen]);
                await compiler.giveUp(job);
              },
            },
          },
        },
        never,
      );
      expect(logs.at(-1)).toMatchObject([
        'error',
        gaveUp ? 'job_given_up' : 'job_failed',
        {},
      ]);
      expect(await readJob(screen)).toEqual({
        attempts: 0,
        minutes: 0,
        leased: false,
      });
      expect(await work()).toBe(true);
      expect((await latest(screen)).items).toHaveLength(1);
    },
  );

  it('ends a compilation whose key service hangs', async () => {
    const screen = await addScreen();
    await advance();
    const started = Date.now();
    await work({ key: { kid: 'x', sign: () => new Promise(() => {}) } });
    expect(Date.now() - started).toBeLessThan(3500);
    expect(logs.at(-1)).toMatchObject(['error', 'job_failed', {}]);
    expect(await readJob(screen)).toMatchObject({ attempts: 1, leased: false });
  });

  it.each(['a publication', 'the venue'])(
    'lets a change of %s wait for another one in the venue',
    async (kind) => {
      const screens = [await addScreen(), await addScreen()].sort();
      const [low, high] = [
        await publishNotice([screens[0]!]),
        await publishNotice([screens[1]!]),
      ];
      const more = await publishNotice([screens[0]!]);
      const other = new pg.Client({ connectionString: test.adminUrl });
      await other.connect();
      const { rows } = await other.query<{ pid: number }>(
        'SELECT pg_backend_pid() AS pid',
      );
      const finish = (client: pg.Client, id: string) =>
        client.query(
          `UPDATE publications SET ended_at = now(), ended_by = $2,
             end_reason = 'other' WHERE id = $1`,
          [id, user],
        );
      try {
        // Without the lock, each transaction would hold a job that the other
        // one needs.
        await admin.query('BEGIN');
        await finish(admin, high.id);
        await other.query('BEGIN');
        const second =
          kind === 'the venue'
            ? other.query(
                `UPDATE venues SET branding_name = branding_name || 'x' WHERE id = $1`,
                [venue],
              )
            : finish(other, low.id);
        second.catch(() => {});
        await vi.waitFor(async () => {
          const waiting = await admin.query<{ event: string }>(
            'SELECT wait_event AS event FROM pg_stat_activity WHERE pid = $1',
            [rows[0]!.pid],
          );
          expect(waiting.rows).toEqual([{ event: 'advisory' }]);
        });
        await finish(admin, more.id);
        await admin.query('COMMIT');
        await second;
        await other.query('COMMIT');
      } finally {
        await admin.query('ROLLBACK');
        await other.end();
      }
    },
  );

  it('gives two workers different screens and one screen to one worker', async () => {
    const screens = [await addScreen(), await addScreen(), await addScreen()];
    await advance();
    const results = await Promise.all(Array.from({ length: 6 }, () => work()));
    expect(results.filter(Boolean)).toHaveLength(3);
    for (const screen of screens) {
      expect(await manifests(screen)).toHaveLength(1);
    }
  });

  it('compiles again after a change that commits during a compilation', async () => {
    const screen = await addScreen();
    const other = new pg.Client({ connectionString: test.adminUrl });
    await other.connect();
    try {
      let publication: Promise<unknown> | undefined;
      let done = false;
      const slow: ManifestKey = {
        kid: key.kid,
        sign: async (data) => {
          publication = publishNotice([screen]).then(() => {
            done = true;
          });
          // It waits for the job, which this compilation has locked.
          await vi.waitFor(async () => {
            const { rowCount } = await other.query(
              `SELECT FROM pg_stat_activity WHERE datname = current_database()
                 AND wait_event_type = 'Lock'`,
            );
            expect(rowCount).toBe(1);
          });
          expect(done).toBe(false);
          return key.sign(data);
        },
      };
      await advance();
      expect(await work({ key: slow })).toBe(true);
      await publication;
      expect((await latest(screen)).items).toEqual([]);
      // Without waiting for the renewal.
      expect((await readJob(screen))?.minutes).toBe(0);
      expect(await work()).toBe(true);
      expect((await latest(screen)).items).toHaveLength(1);
    } finally {
      await other.end();
    }
  });

  it('is filled by changes that a manifest shows, and only by those', async () => {
    const [screen, spare] = [await addScreen(), await addScreen(false)];
    await compile();
    const isDue = async () => {
      const { rowCount } = await admin.query(
        `SELECT FROM jobs WHERE run_at <= now() AND subject_id = ANY ($1)`,
        [[screen, spare]],
      );
      await compile();
      return rowCount === 2;
    };
    for (const [change, expected] of [
      [`branding_name = 'Other'`, true],
      [`locale = 'en'`, true],
      [`time_zone = 'UTC'`, true],
      [`hours = '[{"day": 1, "open": "08:00", "close": "09:00"}]'`, true],
      [`name = 'Internal'`, false],
    ] as const) {
      await admin.query(`UPDATE venues SET ${change} WHERE id = $1`, [venue]);
      expect([change, await isDue()]).toEqual([change, expected]);
    }
  });
});
