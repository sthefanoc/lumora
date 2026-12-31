import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { withJob, claimJob, createDatabase, finishJob } from '@lumora/db';
import type { PresignedUpload } from '@lumora/storage';
import { openTestStorage } from '@lumora/storage/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TestService,
  unknownId,
  type Answer,
  type Client,
  type Tenant,
} from '../testing.ts';

// Storage and the database are real. The worker has its own tests.

let service: TestService;
/** Superuser connection that only moves time and inspects results. */
let admin: pg.Client;
let a: Tenant;
let b: Tenant;
let operator: Client;
let operatorId: string;
let directory: string;

beforeAll(async () => {
  await openTestStorage();
  directory = await mkdtemp(path.join(tmpdir(), 'lumora-assets-test-'));
  service = await TestService.start();
  admin = new pg.Client({ connectionString: service.database.adminUrl });
  await admin.connect();
  operatorId = await service.addOperator('operator');
  operator = service.client('operator');
  a = await service.createTenant(operator, 'a');
  b = await service.createTenant(operator, 'b');
}, 60_000);

afterAll(async () => {
  const storage = await openTestStorage();
  for (const { id } of [a, b]) {
    for (const key of await storage.list(`quarantine/${id}/`)) {
      await storage.delete(key);
    }
  }
  await admin.end();
  await service.stop();
  await rm(directory, { recursive: true });
});

const content = 'an uploaded file';
const inHours = (hours: number) =>
  new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
const announcement = (change: object = {}) => ({
  mimeType: 'image/png',
  sourceLength: Buffer.byteLength(content),
  sourceDigest: createHash('sha256').update(content).digest('hex'),
  rightsExpireAt: null,
  ...change,
});
const failure = (status: number, code: string) => ({ status, body: { code } });
const notFound = failure(404, 'not_found');

interface Created {
  id: string;
  upload: PresignedUpload;
}

const create = async (tenant = a, change = {}): Promise<Created> =>
  (await tenant.administrator.expect('POST', '/assets', {
    body: announcement(change),
  })) as unknown as Created;

async function send({ upload }: Created, body = content): Promise<number> {
  const { method, url, headers } = upload;
  const response = await fetch(url, { method, headers, body });
  await response.body?.cancel();
  return response.status;
}

const complete = (client: Client, id: string): Promise<Answer> =>
  client.request('POST', `/assets/${id}/complete`);

async function jobs(id: string): Promise<unknown[]> {
  const { rows } = await admin.query<{ kind: string; hours: number }>(
    `SELECT kind, round(extract(epoch FROM run_at - created_at) / 3600)::int AS hours
     FROM jobs WHERE subject_id = $1 ORDER BY kind`,
    [id],
  );
  return rows;
}

describe('an upload', () => {
  it('starts with a URL for the announced file', async () => {
    const created = await create(a, { rightsExpireAt: inHours(48) });
    expect(created).toMatchObject({
      state: 'uploading',
      failureCode: null,
      source: {
        mimeType: 'image/png',
        byteLength: content.length,
        digest: announcement().sourceDigest,
      },
      digest: null,
      publishable: false,
      upload: { method: 'PUT', headers: { 'Content-Type': 'image/png' } },
    });
    const url = new URL(created.upload.url);
    expect(url.pathname).toBe(
      `/lumora-development/quarantine/${a.id}/${created.id}`,
    );
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    // The clean-up is planned before anything can be uploaded.
    expect(await jobs(created.id)).toEqual([
      { kind: 'asset.clean', hours: 24 },
    ]);
    expect(await send(created, 'another file')).toBeGreaterThanOrEqual(400);
    expect(await send(created)).toBe(200);
  });

  it('is processed once, however often it is completed', async () => {
    const created = await create();
    await send(created);
    const answers = await Promise.all(
      [1, 2, 3].map(() => complete(a.administrator, created.id)),
    );
    for (const answer of answers) {
      expect(answer).toMatchObject({
        status: 202,
        body: { state: 'processing' },
      });
    }
    expect(await jobs(created.id)).toEqual([
      { kind: 'asset.clean', hours: 24 },
      { kind: 'asset.process', hours: 0 },
    ]);

    // Also not after the worker has finished.
    const database = createDatabase({
      role: 'lumora_worker',
      url: service.database.workerUrl,
    });
    try {
      const job = await claimJob(database, ['asset.process']);
      await withJob(database, job!, async (transaction) => {
        await transaction.asset.updateMany({
          where: { id: created.id },
          data: { state: 'failed', failureCode: 'malformed_media' },
        });
        await finishJob(transaction, job!);
      });
    } finally {
      await database.$disconnect();
    }
    expect(await complete(a.administrator, created.id)).toMatchObject({
      status: 202,
      body: { state: 'failed', failureCode: 'malformed_media' },
    });
    expect(await jobs(created.id)).toEqual([
      { kind: 'asset.clean', hours: 24 },
    ]);
  });

  it('cannot be completed before the file has arrived', async () => {
    const created = await create();
    expect(await complete(a.administrator, created.id)).toMatchObject(
      failure(409, 'upload_incomplete'),
    );
    expect(
      await a.administrator.expect('GET', `/assets/${created.id}`),
    ).toMatchObject({ state: 'uploading' });
  });

  it('cannot be completed with a file of another length', async () => {
    const created = await create();
    const key = `quarantine/${a.id}/${created.id}`;
    const file = path.join(directory, created.id);
    await writeFile(file, 'short');
    const description = {
      digest: createHash('sha256').update('short').digest('hex'),
      byteLength: 5,
      mimeType: 'image/png',
    };
    // The URL refuses this, so the test writes with the storage credentials.
    const storage = await openTestStorage();
    await storage.upload(key, file, description, AbortSignal.timeout(10_000));
    expect(await complete(a.administrator, created.id)).toMatchObject(
      failure(409, 'upload_incomplete'),
    );
    expect(await jobs(created.id)).toEqual([
      { kind: 'asset.clean', hours: 24 },
    ]);
    // The announced file can still arrive.
    await send(created);
    expect(await complete(a.administrator, created.id)).toMatchObject({
      status: 202,
    });
  });

  it.each([
    ['mimeType', 'image/svg+xml', 'invalid_value'],
    ['mimeType', 'text/html', 'invalid_value'],
    ['sourceLength', 0, 'too_short'],
    ['sourceLength', 1.5, 'invalid_value'],
    ['sourceLength', 100 * 1024 * 1024 + 1, 'exceeds_100_mib'],
    ['sourceDigest', 'A'.repeat(64), 'invalid_value'],
    ['sourceDigest', 'a'.repeat(63), 'invalid_value'],
    ['rightsExpireAt', undefined, 'required'],
    ['rightsExpireAt', '2027-04-01T12:00:00', 'invalid_value'],
    ['rightsExpireAt', '2020-01-01T00:00:00Z', 'must_be_future'],
    ['durationMs', 10_000, 'unknown_field'],
  ])('is refused with %s %j', async (path, value, code) => {
    expect(
      await a.administrator.request('POST', '/assets', {
        body: announcement({ [path]: value }),
      }),
    ).toMatchObject({
      status: 422,
      body: { code: 'invalid_request', fieldErrors: [{ path, code }] },
    });
  });

  it('accepts exactly 100 MiB', async () => {
    const { upload } = await create(a, { sourceLength: 100 * 1024 * 1024 });
    expect(new URL(upload.url).searchParams.get('X-Amz-SignedHeaders')).toBe(
      'content-length;content-type;host;x-amz-checksum-sha256',
    );
  });

  it('is audited, and its URL is not logged', async () => {
    const { id, upload } = await create();
    const { rows } = await admin.query(
      `SELECT action, details FROM audit_events WHERE target_id = $1`,
      [id],
    );
    expect(rows).toEqual([
      { action: 'asset.created', details: { mimeType: 'image/png' } },
    ]);
    const signature = new URL(upload.url).searchParams.get('X-Amz-Signature')!;
    expect(service.logs.join('')).not.toContain(signature);
  });
});

describe('the limit for pending uploads', () => {
  const refused = failure(409, 'upload_limit_reached');
  let limited: TestService;
  let c: Tenant;
  let d: Tenant;
  let superuser: pg.Client;

  beforeAll(async () => {
    limited = await TestService.start({ PENDING_UPLOAD_LIMIT: '2' });
    superuser = new pg.Client({ connectionString: limited.database.adminUrl });
    await superuser.connect();
    await limited.addOperator('operator');
    c = await limited.createTenant(limited.client('operator'), 'c');
    d = await limited.createTenant(limited.client('operator'), 'd');
  }, 60_000);

  afterAll(async () => {
    const storage = await openTestStorage();
    for (const key of await storage.list(`quarantine/${c.id}/`)) {
      await storage.delete(key);
    }
    await superuser.end();
    await limited.stop();
  });

  const announce = (tenant: Tenant) =>
    tenant.administrator.request('POST', '/assets', { body: announcement() });

  it('holds for each organization, also for parallel requests', async () => {
    const answers = await Promise.all([1, 2, 3, 4].map(() => announce(c)));
    expect(answers.map(({ status }) => status).sort()).toEqual([
      201, 201, 409, 409,
    ]);
    expect(await announce(c)).toMatchObject(refused);
    expect(await announce(d)).toMatchObject({ status: 201 });
  });

  it('forgets uploads whose URL has expired, but not when they complete', async () => {
    const expire = () =>
      superuser.query(
        `UPDATE assets SET created_at = now() - interval '16 minutes'
         WHERE organization_id = $1`,
        [c.id],
      );
    await expire();
    const created = [await create(c), await create(c)];
    expect(await announce(c)).toMatchObject(refused);
    await expire();
    created.push(await create(c));
    for (const upload of created) expect(await send(upload)).toBe(200);
    await expire();

    const ids = created.map(({ id }) => id);
    const answers = await Promise.all(
      ids.map((id) => complete(c.administrator, id)),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([202, 202, 409]);
    expect(await announce(c)).toMatchObject(refused);
    // A repeated call for a file in the queue is not a new upload.
    const waiting = ids[answers.findIndex(({ status }) => status === 409)]!;
    const queued = ids[answers.findIndex(({ status }) => status === 202)]!;
    expect(await complete(c.administrator, queued)).toMatchObject({
      status: 202,
    });

    // Once the worker has finished one, the waiting upload can complete.
    await superuser.query(
      `UPDATE assets SET state = 'failed', failure_code = 'malformed_media'
       WHERE id = $1`,
      [queued],
    );
    expect(await complete(c.administrator, waiting)).toMatchObject({
      status: 202,
      body: { state: 'processing' },
    });
  });
});

describe('access to assets', () => {
  it('stays inside the organization', async () => {
    const { id } = await create(b);
    for (const client of [a.administrator, a.editor]) {
      for (const organization of [a.id, b.id]) {
        const options = { organization };
        expect(
          await client.request('GET', `/assets/${id}`, options),
        ).toMatchObject(notFound);
        expect(
          await client.request('POST', `/assets/${id}/complete`, options),
        ).toMatchObject(notFound);
      }
      for (const [method, body] of [
        ['GET', undefined],
        ['POST', announcement()],
      ] as const) {
        expect(
          await client.request(method, '/assets', {
            organization: b.id,
            ...(body && { body }),
          }),
        ).toMatchObject(notFound);
      }
    }
    const listed = await a.administrator.expect('GET', '/assets?limit=100');
    expect(listed.items.map((item) => item.id)).not.toContain(id);
  });

  it('does not reveal that another organization has the same file', async () => {
    const first = await create(b);
    const second = await create(a);
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({ state: 'uploading' });
  });

  it('is closed to editors', async () => {
    const { id } = await create();
    expect((await a.editor.expect('GET', '/assets')).items).toEqual([]);
    expect(await a.editor.request('GET', `/assets/${id}`)).toMatchObject(
      notFound,
    );
    expect(await complete(a.editor, id)).toMatchObject(notFound);
    expect(
      await a.editor.request('POST', '/assets', { body: announcement() }),
    ).toMatchObject(failure(403, 'forbidden'));
  });

  it('needs MFA', async () => {
    const weak = service.client('a-administrator', { mfa: false });
    expect(
      await weak.request('POST', '/assets', { body: announcement() }),
    ).toMatchObject(failure(403, 'mfa_required'));
  });

  it('is read-only for an operator with a grant', async () => {
    const { id } = await create();
    const options = { organization: a.id };
    expect(
      await operator.request('GET', `/assets/${id}`, options),
    ).toMatchObject(notFound);
    await a.administrator.expect('POST', '/access-grants', {
      body: { operatorId, expiresAt: inHours(1) },
    });
    await operator.expect('GET', `/assets/${id}`, options);
    expect(
      await operator.request('POST', `/assets/${id}/complete`, options),
    ).toMatchObject(failure(403, 'forbidden'));
    expect(
      await operator.request('POST', '/assets', {
        ...options,
        body: announcement(),
      }),
    ).toMatchObject(failure(403, 'forbidden'));
  });

  it('answers unknown and malformed IDs with 404', async () => {
    for (const id of [unknownId, 'x']) {
      expect(
        await a.administrator.request('GET', `/assets/${id}`),
      ).toMatchObject(notFound);
    }
  });
});

describe('a ready asset', () => {
  it('is publishable until its rights end', async () => {
    const { id } = await create(a, { rightsExpireAt: inHours(1) });
    await admin.query(
      `UPDATE assets SET state = 'ready', digest = $2, byte_length = 5,
         mime_type = 'image/png', width = 4, height = 3, duration_ms = 10000
       WHERE id = $1`,
      [id, 'b'.repeat(64)],
    );
    const read = () => a.administrator.expect('GET', `/assets/${id}`);
    expect(await read()).toMatchObject({
      state: 'ready',
      digest: 'b'.repeat(64),
      durationMs: 10_000,
      publishable: true,
    });
    await admin.query(
      `UPDATE assets SET rights_expire_at = now() - interval '1 second' WHERE id = $1`,
      [id],
    );
    expect(await read()).toMatchObject({ state: 'ready', publishable: false });
  });
});

describe('unavailable storage', () => {
  it('gives 503 and changes nothing', async () => {
    const other = await TestService.start({
      STORAGE_ENDPOINT: 'http://127.0.0.1:1',
    });
    try {
      await other.addOperator('operator');
      const tenant = await other.createTenant(other.client('operator'), 'c');
      const { id } = await create(tenant);
      expect(await complete(tenant.administrator, id)).toMatchObject(
        failure(503, 'storage_unavailable'),
      );
      expect(
        await tenant.administrator.expect('GET', `/assets/${id}`),
      ).toMatchObject({ state: 'uploading' });
    } finally {
      await other.stop();
    }
  }, 30_000);
});
