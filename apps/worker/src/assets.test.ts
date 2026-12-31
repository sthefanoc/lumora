import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  claimJob,
  createDatabase,
  LeaseLostError,
  type PrismaClient,
} from '@lumora/db';
import { createTestDatabase, type TestDatabase } from '@lumora/db/testing';
import { mediaKey, mediaPrefix, quarantineKey, Storage } from '@lumora/storage';
import { openTestStorage, testStorageConfig } from '@lumora/storage/testing';
import pg from 'pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  cleanAssets,
  processAssets,
  removeStaleDirectories,
  type AssetOptions,
} from './assets.ts';
import { createLog } from './log.ts';
import { MAX_ATTEMPTS, retryDelay, runNextJob } from './queue.ts';
import { createClip, createStill, digestOf, ffprobe } from './testing.ts';

// Everything is real: PostgreSQL with the worker's role, storage, sandbox and
// codecs. The superuser connection prepares rows, moves time and reads results.
// Stored times are rounded to milliseconds, so "due now" is one second ago.

vi.setConfig({ testTimeout: 60_000 });

let test: TestDatabase;
let database: PrismaClient;
let admin: pg.Client;
let storage: Storage;
/** Holds the samples and the work directories of the tests. */
let directory: string;
let workDirectory: string;
let image: string;
let clip: string;
let slowClip: string;
/** The worker process needs a signing key. These tests compile nothing. */
let keyFile: string;
let organizations: string[];
let logs: string[];

const never = new AbortController().signal;
const log = createLog((line) => logs.push(line));

beforeAll(async () => {
  test = await createTestDatabase();
  database = createDatabase({
    role: 'lumora_worker',
    url: test.workerUrl,
    maxConnections: 6,
  });
  admin = new pg.Client({ connectionString: test.adminUrl });
  await admin.connect();
  storage = await openTestStorage();
  directory = await mkdtemp(path.join(tmpdir(), 'lumora-pipeline-test-'));
  const { rows } = await admin.query<{ id: string }>(
    `INSERT INTO organizations (name) VALUES ('a'), ('b') RETURNING id`,
  );
  organizations = rows.map(({ id }) => id);
  image = path.join(directory, 'image.jpg');
  await createStill(image, '320x200');
  clip = path.join(directory, 'clip.mp4');
  await createClip(clip, 's=320x240:r=30:d=1');
  keyFile = path.join(directory, 'key.pem');
  const { privateKey } = generateKeyPairSync('ed25519');
  await writeFile(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }));
  slowClip = path.join(directory, 'slow.mp4');
  await createClip(slowClip, 's=1920x1080:r=60:d=8');
}, 90_000);

beforeEach(async () => {
  logs = [];
  workDirectory = await mkdtemp(path.join(directory, 'work-'));
  await admin.query('DELETE FROM jobs');
});

afterEach(async () => {
  // Whatever happened, no job leaves files on the disk of the worker.
  expect(await readdir(workDirectory)).toEqual([]);
});

afterAll(async () => {
  for (const organization of organizations) {
    for (const folder of ['quarantine', 'media']) {
      for (const key of await storage.list(`${folder}/${organization}/`)) {
        await storage.delete(key);
      }
    }
  }
  await Promise.all([database.$disconnect(), admin.end()]);
  await test.drop();
  await rm(directory, { recursive: true });
});

interface Asset {
  id: string;
  organization: string;
}

interface Row {
  state: string;
  failure_code: string | null;
  digest: string | null;
  byte_length: number | null;
  mime_type: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
}

/** An asset as the API leaves it, with its file in storage. */
async function addAsset(
  file: string | null,
  options: {
    mimeType?: string;
    state?: string;
    kind?: 'asset.process' | 'asset.clean';
    /** What storage holds, when it is not the announced file. */
    stored?: string;
    digest?: string;
    rightsExpireIn?: string;
    organization?: string;
  } = {},
): Promise<Asset> {
  const mimeType =
    options.mimeType ?? (file?.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg');
  const organization = options.organization ?? organizations[0]!;
  const id = randomUUID();
  await admin.query(
    `INSERT INTO assets (organization_id, id, state, source_mime_type,
       source_length, source_digest, rights_expire_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + $7::interval)`,
    [
      organization,
      id,
      options.state ?? 'processing',
      mimeType,
      file ? (await stat(file)).size : 1,
      file ? (options.digest ?? (await digestOf(file))) : 'a'.repeat(64),
      options.rightsExpireIn ?? null,
    ],
  );
  await admin.query(
    `INSERT INTO jobs (organization_id, kind, subject_id, run_at) VALUES ($1, $2, $3, now() - interval '1 second')`,
    [organization, options.kind ?? 'asset.process', id],
  );
  const stored = options.stored ?? file;
  if (stored) await put(quarantineKey(organization, id), stored);
  return { id, organization };
}

const put = async (key: string, file: string) =>
  storage.upload(
    key,
    file,
    {
      digest: await digestOf(file),
      byteLength: (await stat(file)).size,
      mimeType: 'application/octet-stream',
    },
    AbortSignal.timeout(20_000),
  );

async function read({ id }: Asset): Promise<Row> {
  const { rows } = await admin.query<Row>(
    'SELECT * FROM assets WHERE id = $1',
    [id],
  );
  return rows[0]!;
}

interface JobRow {
  attempts: number;
  leased: boolean;
  /** Seconds until the job is due. */
  due: number;
}

async function readJob({ id }: Asset): Promise<JobRow | undefined> {
  const { rows } = await admin.query<JobRow>(
    `SELECT attempts, coalesce(leased_until > now(), false) AS leased,
       round(extract(epoch FROM run_at - now()))::int AS due
     FROM jobs WHERE subject_id = $1`,
    [id],
  );
  return rows[0];
}

const work = (
  options: Partial<AssetOptions> = {},
  shutdown = never,
  renewMs?: number,
) => {
  const assets = { database, storage, log, workDirectory, ...options };
  return runNextJob(
    {
      database,
      log,
      handlers: {
        'asset.process': processAssets(assets),
        'asset.clean': cleanAssets(assets),
      },
    },
    shutdown,
    renewMs,
  );
};

const source = ({ organization, id }: Asset) =>
  storage.size(quarantineKey(organization, id));
const media = ({ organization, id }: Asset) =>
  storage.list(mediaPrefix(organization, id));

/** The storage of the tests with some operations replaced. */
class ChangedStorage extends Storage {
  constructor(changes: Partial<Storage>) {
    super(testStorageConfig);
    Object.assign(this, changes);
  }
}
const away = new Storage({ ...testStorageConfig, endpoint: 'http://[::1]:1' });

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await condition()) return;
    await delay(50);
  }
  throw new Error('The condition was not met');
}

describe('processing', () => {
  it.each(['image', 'clip'] as const)(
    'publishes a normalized %s',
    async (kind) => {
      const asset = await addAsset(kind === 'image' ? image : clip);
      expect(await work()).toBe(true);
      const row = await read(asset);
      expect(row).toMatchObject(
        kind === 'image'
          ? {
              state: 'ready',
              mime_type: 'image/jpeg',
              width: 320,
              height: 200,
              duration_ms: 10_000,
            }
          : {
              state: 'ready',
              mime_type: 'video/mp4',
              width: 320,
              height: 240,
              duration_ms: 1000,
            },
      );
      // Storage has exactly the described file, which is not the upload.
      const key = mediaKey(asset.organization, asset.id, row.digest!);
      expect(await media(asset)).toEqual([key]);
      const file = path.join(directory, `${asset.id}.${kind}`);
      await storage.download(
        key,
        file,
        { digest: row.digest!, byteLength: row.byte_length! },
        never,
      );
      expect((await ffprobe(file)).streams).toHaveLength(1);
      expect(await source(asset)).toBeNull();
      expect(await readJob(asset)).toBeUndefined();
      expect(await work()).toBe(false);
    },
  );

  it('refuses content that is not the announced file', async () => {
    const other = path.join(directory, 'other.jpg');
    await createStill(other, '64x64');
    const sameLength = path.join(directory, 'same-length.jpg');
    const bytes = await readFile(image);
    bytes[bytes.length - 3]! ^= 1;
    await writeFile(sameLength, bytes);
    for (const stored of [other, sameLength, clip]) {
      const asset = await addAsset(image, { stored });
      await work();
      expect(await read(asset)).toMatchObject({
        state: 'failed',
        failure_code: 'source_mismatch',
        digest: null,
      });
      expect(await source(asset)).toBeNull();
      expect(await media(asset)).toEqual([]);
    }
    const missing = await addAsset(null);
    await work();
    expect(await read(missing)).toMatchObject({
      failure_code: 'source_mismatch',
    });
  });

  it('refuses hostile files for good', async () => {
    const files: [string, string, string, string][] = [
      ['image.svg', '<svg onload="x"/>', 'image/png', 'type_mismatch'],
      ['page.html', '<script>x</script>', 'image/jpeg', 'type_mismatch'],
      [
        'list.m3u8',
        '#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n',
        'video/mp4',
        'type_mismatch',
      ],
    ];
    for (const [name, content, mimeType, code] of files) {
      const file = path.join(directory, name);
      await writeFile(file, content);
      const asset = await addAsset(file, { mimeType });
      await work();
      expect(await read(asset)).toMatchObject({
        state: 'failed',
        failure_code: code,
      });
      expect(await media(asset)).toEqual([]);
      expect(await source(asset)).toBeNull();
      expect(await readJob(asset)).toBeUndefined();
    }
    expect(logs.join('')).not.toContain('passwd');
  });

  it('ends at its time limit', async () => {
    const asset = await addAsset(slowClip);
    await work({ processingMs: 700 });
    expect(await read(asset)).toMatchObject({
      state: 'failed',
      failure_code: 'processing_limit_exceeded',
    });
  });

  it('fails when the rights have ended, before or meanwhile', async () => {
    const before = await addAsset(image, { rightsExpireIn: '-1 second' });
    await work();
    const meanwhile = await addAsset(image, { rightsExpireIn: '1 hour' });
    await work({
      storage: new ChangedStorage({
        upload: async (...file) => {
          await storage.upload(...file);
          await admin.query(
            `UPDATE assets SET rights_expire_at = now() - interval '1 second' WHERE id = $1`,
            [meanwhile.id],
          );
        },
      }),
    });
    for (const asset of [before, meanwhile]) {
      expect(await read(asset)).toMatchObject({
        state: 'failed',
        failure_code: 'rights_expired',
      });
    }
  });
});

describe('failures of the surroundings', () => {
  it('lead to another attempt after a growing delay', async () => {
    const asset = await addAsset(image);
    await work({ storage: away });
    expect(await read(asset)).toMatchObject({ state: 'processing' });
    expect(await readJob(asset)).toEqual({
      attempts: 1,
      leased: false,
      due: 30,
    });
    expect(await work()).toBe(false);
    await admin.query(`UPDATE jobs SET run_at = now() - interval '1 second'`);
    await work({ storage: away });
    expect(await readJob(asset)).toMatchObject({ attempts: 2, due: 60 });
    await admin.query(`UPDATE jobs SET run_at = now() - interval '1 second'`);
    await work();
    expect(await read(asset)).toMatchObject({ state: 'ready' });
    expect([1, 2, 5, 100].map(retryDelay)).toEqual([
      30_000,
      60_000,
      480_000,
      128 * 30_000,
    ]);
  });

  it('end a job that never succeeds', async () => {
    const asset = await addAsset(image);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      await work({ storage: away });
      expect(await read(asset)).toMatchObject({ state: 'processing' });
      await admin.query(`UPDATE jobs SET run_at = now() - interval '1 second'`);
    }
    await work();
    expect(await read(asset)).toMatchObject({
      state: 'failed',
      failure_code: 'processing_failed',
    });
    expect(await readJob(asset)).toBeUndefined();
    expect(await source(asset)).toBeNull();
  });

  it('do not undo a result when only the source cannot be deleted', async () => {
    const asset = await addAsset(image);
    await work({
      storage: new ChangedStorage({
        delete: () => Promise.reject(new Error(`secret ${asset.id}`)),
      }),
    });
    expect(await read(asset)).toMatchObject({ state: 'ready' });
    expect(logs.join('')).toContain('source_not_deleted');
    expect(logs.join('')).not.toContain('secret');
  });
});

describe('several workers', () => {
  it('share the jobs without doing one twice', async () => {
    const assets: Asset[] = [];
    for (const index of [0, 1, 0, 1, 0, 1]) {
      assets.push(
        await addAsset(image, { organization: organizations[index]! }),
      );
    }
    const worker = async () => {
      let count = 0;
      while (await work()) count += 1;
      return count;
    };
    const counts = await Promise.all([worker(), worker()]);
    expect(counts[0] + counts[1]).toBe(assets.length);
    for (const asset of assets) {
      expect(await read(asset)).toMatchObject({ state: 'ready' });
      expect(await media(asset)).toHaveLength(1);
    }
    const processed = logs.filter((line) => line.includes('asset_processed'));
    expect(processed).toHaveLength(assets.length);
  });

  it('continue the job of a worker that lost its lease', async () => {
    const asset = await addAsset(slowClip);
    const slow = work({}, never, 100);
    await waitFor(async () => (await readJob(asset))?.leased === true);
    await admin.query(
      `UPDATE jobs SET leased_until = now() - interval '1 second'`,
    );
    const other = await claimJob(database, ['asset.process']);
    expect(other).toMatchObject({ subjectId: asset.id, attempt: 2 });
    // The first one notices, stops its conversion and stores nothing.
    const started = Date.now();
    await slow;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(logs.join('')).toContain('lease_lost');
    expect(await read(asset)).toMatchObject({ state: 'processing' });
    expect(await readJob(asset)).toMatchObject({ attempts: 2, leased: true });
    await expect(
      processAssets({ database, storage, log, workDirectory }).giveUp({
        ...other!,
        leaseToken: randomUUID(),
      }),
    ).rejects.toThrow(LeaseLostError);
  });
});

describe('the worker process', () => {
  const run = promisify(execFile);

  const start = (): ChildProcess => {
    const child = spawn(
      process.execPath,
      [path.join(import.meta.dirname, 'main.ts')],
      {
        env: {
          LUMORA_ENV: 'development',
          DATABASE_URL: test.workerUrl,
          STORAGE_ENDPOINT: testStorageConfig.endpoint,
          STORAGE_BUCKET: testStorageConfig.bucket,
          STORAGE_ACCESS_KEY_ID: testStorageConfig.accessKeyId,
          STORAGE_SECRET_ACCESS_KEY: testStorageConfig.secretAccessKey,
          MANIFEST_KEY_ID: 'test',
          MANIFEST_SIGNING_KEY_FILE: keyFile,
          TMPDIR: workDirectory,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );
    child.stdout.on('data', (chunk: Buffer) => logs.push(chunk.toString()));
    return child;
  };
  /** Media tools that work on files of this test. */
  const tools = async () => {
    const { stdout } = await run('ps', ['-eo', 'pid,args']);
    return stdout
      .split('\n')
      .filter((line) => /ffmpeg|ffprobe/.test(line))
      .filter((line) => line.includes(workDirectory));
  };

  it('can crash in the middle of a job', async () => {
    const asset = await addAsset(slowClip);
    const crashing = start();
    await waitFor(async () => (await tools()).length > 0);
    crashing.kill('SIGKILL');
    await once(crashing, 'close');
    // The kernel ends the tools as well.
    await waitFor(async () => (await tools()).length === 0);
    expect(await readJob(asset)).toMatchObject({ attempts: 1, leased: true });
    expect(await work()).toBe(false);

    await admin.query(
      `UPDATE jobs SET leased_until = now() - interval '1 second'`,
    );
    expect(await work()).toBe(true);
    expect(await read(asset)).toMatchObject({ state: 'ready' });

    // The next start removes what remained on the disk, once it is old.
    const [remains] = await readdir(workDirectory);
    await removeStaleDirectories(workDirectory);
    expect(await readdir(workDirectory)).toEqual([remains]);
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(path.join(workDirectory, remains!), old, old);
    await mkdir(path.join(workDirectory, 'unrelated'));
    await utimes(path.join(workDirectory, 'unrelated'), old, old);
    await removeStaleDirectories(workDirectory);
    expect(await readdir(workDirectory)).toEqual(['unrelated']);
    await rm(path.join(workDirectory, 'unrelated'), { recursive: true });
  });

  it('returns its job when it is asked to stop', async () => {
    const asset = await addAsset(slowClip);
    const child = start();
    await waitFor(async () => (await tools()).length > 0);
    child.kill('SIGTERM');
    const [exitCode] = (await once(child, 'close')) as [number];
    expect(exitCode).toBe(0);
    expect(await tools()).toEqual([]);
    expect(await readJob(asset)).toMatchObject({ attempts: 0, leased: false });
    expect(logs.join('')).toContain('worker_stopped');
  });
});

describe('cleaning', () => {
  const clean = { kind: 'asset.clean' } as const;

  it('ends an upload that nobody completed', async () => {
    const asset = await addAsset(image, { ...clean, state: 'uploading' });
    await work();
    expect(await read(asset)).toMatchObject({
      state: 'failed',
      failure_code: 'upload_expired',
    });
    expect(await source(asset)).toBeNull();
    expect(await readJob(asset)).toBeUndefined();
  });

  it('keeps the file of a ready asset and removes all others', async () => {
    const asset = await addAsset(image);
    await work();
    const { digest } = await read(asset);
    const { organization, id } = asset;
    // A late upload, and the file of a worker that lost its lease.
    await put(quarantineKey(organization, id), image);
    await put(mediaKey(organization, id, 'f'.repeat(64)), image);
    // Files of the same asset ID in another organization are not its own.
    const foreign = mediaKey(organizations[1]!, id, 'f'.repeat(64));
    await put(foreign, image);
    await admin.query(
      `INSERT INTO jobs (organization_id, kind, subject_id, run_at) VALUES ($1, 'asset.clean', $2, now() - interval '1 second')`,
      [organization, id],
    );
    // Also when its rights have ended: published manifests can refer to it.
    await admin.query(
      `UPDATE assets SET rights_expire_at = now() - interval '1 second' WHERE id = $1`,
      [id],
    );
    await work();
    expect(await media(asset)).toEqual([mediaKey(organization, id, digest!)]);
    expect(await source(asset)).toBeNull();
    expect(await storage.size(foreign)).not.toBeNull();
    expect(await read(asset)).toMatchObject({ state: 'ready', digest });
  });

  it('removes every file of a failed asset', async () => {
    const asset = await addAsset(image);
    await admin.query(
      `UPDATE assets SET state = 'failed', failure_code = 'rights_expired' WHERE id = $1`,
      [asset.id],
    );
    await put(mediaKey(asset.organization, asset.id, 'f'.repeat(64)), image);
    await admin.query(`UPDATE jobs SET kind = 'asset.clean'`);
    await work();
    expect(await media(asset)).toEqual([]);
    expect(await source(asset)).toBeNull();
  });

  it('waits while the asset is processed', async () => {
    const asset = await addAsset(image, clean);
    await work();
    expect(await source(asset)).not.toBeNull();
    expect(await readJob(asset)).toEqual({
      attempts: 0,
      leased: false,
      due: 3600,
    });
  });

  it('never gives up', async () => {
    const asset = await addAsset(image, { ...clean, state: 'uploading' });
    await work({ storage: away });
    expect(await readJob(asset)).toMatchObject({ attempts: 1, due: 30 });
    await admin.query(
      `UPDATE jobs SET attempts = $1, run_at = now() - interval '1 second'`,
      [MAX_ATTEMPTS],
    );
    await work({ storage: away });
    expect(await readJob(asset)).toMatchObject({ attempts: 0, due: 3600 });
    await admin.query(`UPDATE jobs SET run_at = now() - interval '1 second'`);
    await work();
    expect(await source(asset)).toBeNull();
    expect(await readJob(asset)).toBeUndefined();
  });
});
