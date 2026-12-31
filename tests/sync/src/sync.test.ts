import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCode } from '@lumora/api/src/devices/testing.ts';
import {
  Author,
  manifestKey,
  Workbench,
  type Publication,
} from '@lumora/api/src/publishing/testing.ts';
import { TestService, type Tenant } from '@lumora/api/src/testing.ts';
import { mediaKey, type Storage } from '@lumora/storage';
import { openTestStorage, testStorageConfig } from '@lumora/storage/testing';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from 'vitest';
import { FaultProxy, type Exchange, type Fault } from './fault-proxy.ts';
import { ConnectedPlayer } from './player.ts';
import { Screen } from './screen.ts';

/**
 * T05 and T06 with the real agent, API, compiler, PostgreSQL and storage. The
 * network, the clock and the size of the disk are SIMULATED. A page draws only
 * in the test of playback outcomes.
 */

const MEGABYTE = 1024 * 1024;
const MANIFEST = '/v1/device/manifest';
const HEARTBEAT = '/v1/device/heartbeat';
const EVENTS = '/v1/device/events';
const FILES = `/${testStorageConfig.bucket}/`;

let network: FaultProxy;
let service: TestService;
let bench: Workbench;
let storage: Storage;
let tenant: Tenant;
let author: Author;
let apiUrl: string;
let uploads: string;

beforeAll(async () => {
  uploads = mkdtempSync(join(tmpdir(), 'lumora-uploads-'));
  storage = await openTestStorage();
  network = new FaultProxy();
  let target = '';
  apiUrl = await network.lead(() => target);
  service = await TestService.start({
    STORAGE_ENDPOINT: await network.lead(() => testStorageConfig.endpoint),
    // Tests report more often than a player.
    RATE_LIMIT_HEARTBEATS: '1000',
    RATE_LIMIT_DEVICE_TOKENS: '1000',
    RATE_LIMIT_CLAIMS: '1000',
  });
  await service.app.listen(0, '127.0.0.1');
  target = await service.app.getUrl();
  bench = await Workbench.start(service);
  await service.addOperator('operator');
  tenant = await service.createTenant(service.client('operator'), 'sync');
  author = new Author(tenant.administrator, tenant.id);
  // The result must not depend on the time of the test.
  await bench.admin.query(`UPDATE venues SET hours = '"always"'`);
}, 60_000);

afterAll(async () => {
  // Also what an upload that hangs has left.
  rmSync(uploads, { recursive: true, force: true });
  await bench.stop();
  await service.stop();
  await network.stop();
});

beforeEach(() => {
  network.connect();
  network.exchanges.length = 0;
});
afterEach(() => {
  network.fault = () => undefined;
});

const until = (check: () => unknown, timeout = 20_000) =>
  expect.poll(check, { timeout, interval: 50 }).toBe(true);

const playerOptions = () =>
  [
    { url: apiUrl, audience: 'lumora-api' },
    [{ ...manifestKey.verificationKey, kty: 'OKP', crv: 'Ed25519' }],
  ] satisfies ConstructorParameters<typeof ConnectedPlayer>;

const newPlayer = () => {
  const player = new ConnectedPlayer(...playerOptions());
  onTestFinished(() => player.remove());
  return player;
};

/** A running player with a confirmed binding and its first, empty schedule. */
async function pairedPlayer(): Promise<{
  player: ConnectedPlayer;
  screenId: string;
  bindingId: string;
}> {
  const screenId = await bench.createScreen(tenant);
  const player = newPlayer();
  const { bindingId, fingerprint } = await player.pair(
    await createCode(tenant, screenId),
  );
  await author.expect('POST', `/bindings/${bindingId}/confirm`, {
    fingerprint,
  });
  await bench.compile();
  await player.start();
  await until(() => player.has('activated', { generation: 1 }));
  await until(() => player.state?.mode === 'normal');
  return { player, screenId, bindingId };
}

/** A file in the storage. `stored` replaces its bytes. */
async function addFile(
  content: number | Buffer,
  stored?: Buffer,
  media: Parameters<Workbench['addAsset']>[1] = {},
) {
  const bytes = typeof content === 'number' ? randomBytes(content) : content;
  const digest = createHash('sha256').update(bytes).digest('hex');
  const { id } = await bench.addAsset(tenant.id, {
    ...media,
    digest,
    byteLength: bytes.length,
  });
  const store = (content: Buffer) =>
    upload(mediaKey(tenant.id, id, digest), content);
  await store(stored ?? bytes);
  return { id, digest, bytes, store };
}

async function upload(key: string, bytes: Buffer): Promise<void> {
  const path = join(uploads, randomUUID());
  writeFileSync(path, bytes);
  try {
    await storage.upload(
      key,
      path,
      {
        digest: createHash('sha256').update(bytes).digest('hex'),
        byteLength: bytes.length,
        mimeType: 'image/png',
      },
      AbortSignal.timeout(30_000),
    );
  } finally {
    rmSync(path, { force: true });
  }
}

async function publishFile(
  assetId: string,
  screenId: string,
): Promise<Publication> {
  const publication = await author.publish(
    await author.createApproved(assetId),
    [screenId],
  );
  await bench.compile();
  return publication;
}

async function publishNotice(
  screenId: string,
  change: object = {},
): Promise<Publication> {
  const notice = await author.createNotice(tenant.venues[0], change);
  const publication = await author.publish(notice, [screenId]);
  await bench.compile();
  return publication;
}

const statusOf = async ({ id }: Publication, screenId: string) => {
  const { status, error } = await author.target(id, screenId);
  return error === null ? status : `${status}: ${error}`;
};

const titleOf = (player: ConnectedPlayer) =>
  player.state?.mode === 'slate' ? 'slate' : player.state?.notice?.title;

const errorsOf = ({ body }: Exchange) =>
  (JSON.parse(body) as { errors: string[] }).errors;

const latestManifest = async (bindingId: string): Promise<string> => {
  const { rows } = await bench.admin.query<{ jws: string }>(
    `SELECT jws FROM manifests WHERE binding_id = $1
     ORDER BY generation DESC LIMIT 1`,
    [bindingId],
  );
  return rows[0]!.jws;
};

const gapsOf = async (bindingId: string) => {
  const { rows } = await bench.admin.query<{
    reason: string;
    starts_at: Date;
    ends_at: Date;
    lost_events: number | null;
  }>(
    `SELECT reason, starts_at, ends_at, lost_events FROM reporting_gaps
     WHERE binding_id = $1 ORDER BY starts_at, ends_at`,
    [bindingId],
  );
  return rows;
};

describe('pairing', () => {
  it('waits for the confirmation of the displayed fingerprint', async () => {
    const screenId = await bench.createScreen(tenant);
    const player = newPlayer();
    await player.start();
    await until(() => player.has('not-paired'));
    await until(() => player.state?.mode === 'slate');

    const { bindingId, fingerprint } = await player.pair(
      await createCode(tenant, screenId),
    );
    expect(fingerprint).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){7}$/);
    await until(() => player.has('sync-failed', { code: 'binding_pending' }));
    expect(player.has('paired')).toBe(false);

    const wrong = await author.request(
      'POST',
      `/bindings/${bindingId}/confirm`,
      { fingerprint: fingerprint.replace(/^..../, '0000') },
    );
    expect(wrong.status).toBe(422);
    await author.expect('POST', `/bindings/${bindingId}/confirm`, {
      fingerprint,
    });
    // No news of a network: a pending player asks every ten seconds.
    await until(() => player.has('paired'));
    // A device in use cannot be paired again by mistake.
    const code = await createCode(tenant, screenId);
    await expect(player.pair(code)).rejects.toMatchObject({
      code: 'already-paired',
    });
  }, 40_000);

  it('follows a second code before the confirmation', async () => {
    const screenId = await bench.createScreen(tenant);
    const player = newPlayer();
    await player.start();
    await player.pair(await createCode(tenant, screenId));
    await until(() => player.has('sync-failed', { code: 'binding_pending' }));
    const { bindingId, fingerprint } = await player.pair(
      await createCode(tenant, screenId),
    );
    await author.expect('POST', `/bindings/${bindingId}/confirm`, {
      fingerprint,
    });
    await until(() => player.has('paired'));
  }, 40_000);

  it('refuses a wrong code without a trace', async () => {
    const player = newPlayer();
    await expect(player.pair('00000-00000')).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(player.files()).toEqual([]);
  });
});

describe('T05: publish, correct and withdraw', () => {
  it('confirms each step and leaves the other screen alone', async () => {
    const one = await pairedPlayer();
    const other = await pairedPlayer();
    const publication = await publishNotice(one.screenId);
    expect(await statusOf(publication, one.screenId)).toBe('pending');
    const before = await latestManifest(other.bindingId);
    network.exchanges.length = 0;

    one.player.networkReturns();
    other.player.networkReturns();
    await until(() => titleOf(one.player) === 'Water supply');
    await until(
      async () => (await statusOf(publication, one.screenId)) === 'active',
    );
    const { activatedAt } = await author.target(publication.id, one.screenId);
    expect(Date.now() - Date.parse(activatedAt!)).toBeLessThan(20_000);
    expect(await latestManifest(other.bindingId)).toBe(before);
    expect(other.player.state).toMatchObject({ mode: 'normal', notice: null });

    // The withdrawal is not confirmed while the player has no network.
    network.disconnect();
    expect((await author.tryWithdraw(publication.id)).status).toBeLessThan(300);
    await bench.compile();
    const removal = async () =>
      (await author.target(publication.id, one.screenId)).removalStatus;
    expect(await removal()).toBe('pending');
    one.player.networkReturns();
    await until(() => one.player.has('sync-failed', { task: 'poll' }));
    expect(titleOf(one.player)).toBe('Water supply');

    network.connect();
    one.player.networkReturns();
    await until(async () => (await removal()) === 'active');
    expect(one.player.state).toMatchObject({ mode: 'normal', notice: null });
  }, 60_000);

  it('asks with the ETag and activates an unchanged manifest once', async () => {
    const { player, screenId } = await pairedPlayer();
    const publication = await publishNotice(screenId);
    player.networkReturns();
    await until(
      async () => (await statusOf(publication, screenId)) === 'active',
    );
    const activations = player.count('activated');
    network.exchanges.length = 0;
    for (let round = 1; round <= 3; round += 1) {
      player.networkReturns();
      await until(() => network.to(MANIFEST).length >= round);
      await until(() => network.to(MANIFEST).at(-1)?.status === 304);
    }
    // Also after a restart, from what is on the disk.
    await player.stop();
    network.exchanges.length = 0;
    await player.start();
    await until(() => network.to(MANIFEST).at(-1)?.status === 304);
    expect(player.count('activated')).toBe(activations);
    player.networkReturns();
    await player.stop();
    expect(player.withJournal((_, store) => store.activationCount())).toBe(
      activations,
    );
  }, 60_000);
});

describe('T06: transfers', () => {
  it('resumes 20 MB over short contacts and activates once', async () => {
    const { player, screenId } = await pairedPlayer();
    const file = await addFile(20 * MEGABYTE);
    const publication = await publishFile(file.id, screenId);
    network.disconnect();
    network.exchanges.length = 0;

    let contacts = 0;
    const waiting = await author.target(publication.id, screenId);
    expect(waiting.status).toBe('pending');
    while (!player.has('activated', { generation: 2 }) && contacts < 20) {
      contacts += 1;
      network.connect(3 * MEGABYTE);
      player.networkReturns();
      await until(
        () => !network.isUp || player.has('activated', { generation: 2 }),
      );
      // A complete set only. The earlier one stays until then.
      if (!network.isUp) expect(player.state?.mode).toBe('normal');
      if (contacts === 3) {
        await player.stop();
        await player.start();
      }
    }
    expect(contacts).toBeGreaterThan(6);
    network.connect();
    player.networkReturns();
    await until(
      async () => (await statusOf(publication, screenId)) === 'active',
    );

    const parts = network.to(FILES).filter(({ status }) => status !== null);
    expect(parts[0]?.status).toBe(200);
    expect(parts.slice(1).every(({ status }) => status === 206)).toBe(true);
    const sent = parts.reduce((sum, { sentBytes }) => sum + sentBytes, 0);
    // Only what was on its way when a contact ended is sent again.
    expect(sent).toBeLessThan(26 * MEGABYTE);
    expect(player.count('activated', { generation: 2 })).toBe(1);
    const answer = await player.media(file.digest);
    expect(Buffer.from(await answer.arrayBuffer()).equals(file.bytes)).toBe(
      true,
    );
    expect(player.files().filter((name) => /^downloads\//.test(name))).toEqual(
      [],
    );
  }, 120_000);

  it('starts again when the version of the object changed', async () => {
    const { player, screenId } = await pairedPlayer();
    const file = await addFile(4 * MEGABYTE, randomBytes(4 * MEGABYTE));
    network.disconnect();
    await publishFile(file.id, screenId);
    network.connect(2 * MEGABYTE);
    player.networkReturns();
    await until(() => !network.isUp);

    await file.store(file.bytes);
    network.exchanges.length = 0;
    network.connect();
    player.networkReturns();
    await until(() => player.has('activated', { generation: 2 }));
    const requests = network.to(FILES);
    expect(requests[0]?.headers.range).toMatch(/^bytes=\d+-$/);
    expect(requests[0]?.headers['if-range']).toMatch(/^"/);
    // The answer that counts is the whole new object, so no old byte is left.
    // A storage without If-Range first answers with a part of the new version.
    expect(requests.at(-1)).toMatchObject({
      status: 200,
      sentBytes: file.bytes.length,
    });
    expect(player.has('sync-failed', { code: 'corrupt-asset' })).toBe(false);
  }, 60_000);

  it('never activates changed bytes and starts again', async () => {
    const { player, screenId } = await pairedPlayer();
    const file = await addFile(MEGABYTE);
    network.fault = ({ path }) =>
      path.startsWith(FILES)
        ? {
            change: (chunk) => {
              const changed = Buffer.from(chunk);
              changed[0]! ^= 1;
              return changed;
            },
          }
        : undefined;
    const publication = await publishFile(file.id, screenId);
    player.networkReturns();
    await until(
      async () =>
        (await statusOf(publication, screenId)) === 'failed: corrupt-asset',
    );
    expect(player.has('activated', { generation: 2 })).toBe(false);
    expect((await player.media(file.digest)).status).toBe(404);
    expect(player.state?.mode).toBe('normal');

    network.fault = () => undefined;
    network.exchanges.length = 0;
    player.networkReturns();
    await until(
      async () => (await statusOf(publication, screenId)) === 'active',
    );
    expect(network.to(FILES)[0]?.headers.range).toBeUndefined();
  }, 60_000);

  it('keeps the received part when a newer manifest arrives', async () => {
    const { player, screenId } = await pairedPlayer();
    const file = await addFile(20 * MEGABYTE);
    await publishFile(file.id, screenId);
    network.fault = ({ path }) =>
      path.startsWith(FILES) ? { bytesPerSecond: 2 * MEGABYTE } : undefined;
    player.networkReturns();
    await until(() => (network.to(FILES)[0]?.sentBytes ?? 0) > MEGABYTE);

    // The poll does not wait for the download.
    await publishNotice(screenId, { title: 'Second' });
    network.exchanges.length = 0;
    network.fault = () => undefined;
    player.networkReturns();
    await until(() => player.has('manifest-accepted', { generation: 3 }));
    await until(() => player.has('activated', { generation: 3 }));
    expect(player.has('activated', { generation: 2 })).toBe(false);
    const resumed = network.to(FILES).filter(({ status }) => status !== null);
    expect(resumed.length).toBeGreaterThan(0);
    expect(resumed.every(({ status }) => status === 206)).toBe(true);
  }, 60_000);

  it('pauses while the disk has no room and then continues', async () => {
    const { player, screenId } = await pairedPlayer();
    const file = await addFile(MEGABYTE);
    // Just below the 20 percent that stay free.
    player.freeBytes = 0.2 * 1e10 + MEGABYTE - 1;
    const publication = await publishFile(file.id, screenId);
    network.exchanges.length = 0;
    player.networkReturns();
    await until(
      async () =>
        (await statusOf(publication, screenId)) ===
        'failed: insufficient-storage',
    );
    expect(network.to(FILES)).toEqual([]);
    expect(player.state?.mode).toBe('normal');

    player.freeBytes += 1;
    // The player finds the room by itself.
    await until(
      async () => (await statusOf(publication, screenId)) === 'active',
      30_000,
    );
  }, 60_000);
});

describe('T06: manifests that must not activate', () => {
  it('refuses an older one, another binding and a bad signature', async () => {
    const { player, screenId, bindingId } = await pairedPlayer();
    const other = await pairedPlayer();
    await publishNotice(screenId, { title: 'Older' });
    player.networkReturns();
    await until(() => titleOf(player) === 'Older');
    const older = await latestManifest(bindingId);
    await publishNotice(screenId, { title: 'Newer' });
    player.networkReturns();
    await until(() => titleOf(player) === 'Newer');
    await until(() => player.has('activated', { generation: 3 }));

    const newer = await latestManifest(bindingId);
    const [header, payload, signature] = newer.split('.') as [
      string,
      string,
      string,
    ];
    const forged = Buffer.from(payload, 'base64url')
      .toString()
      .replace('"generation":3', '"generation":4');
    const badSignature = `${header}.${Buffer.from(forged).toString('base64url')}.${signature}`;
    const cases = {
      'old-generation': older,
      'wrong-binding': await latestManifest(other.bindingId),
      'bad-signature': badSignature,
      malformed: '<html>Sign in to this network</html>',
    };
    for (const [code, body] of Object.entries(cases)) {
      network.fault = ({ path }) =>
        path.startsWith(MANIFEST)
          ? { answer: { status: 200, body } }
          : undefined;
      player.networkReturns();
      await until(() => player.has('sync-failed', { task: 'poll', code }));
      // The next heartbeat tells it.
      player.networkReturns();
      await until(() =>
        network.to(HEARTBEAT).some((entry) => errorsOf(entry).includes(code)),
      );
    }
    network.fault = () => undefined;
    network.exchanges.length = 0;
    player.networkReturns();
    await until(() => player.has('sync-restored', { task: 'poll' }));
    expect(titleOf(player)).toBe('Newer');
    expect(player.states.filter(({ mode }) => mode === 'slate')).toHaveLength(
      player.states.findIndex(({ mode }) => mode !== 'slate'),
    );
    expect(player.has('activated', { generation: 4 })).toBe(false);
    // The refused answers are forgotten.
    await until(async () => {
      player.networkReturns();
      await until(() => network.to(HEARTBEAT).at(-1)?.status === 200);
      return errorsOf(network.to(HEARTBEAT).at(-1)!).length === 0;
    });
  }, 90_000);

  const json = (status: number, body: object): Fault => ({
    answer: {
      status,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  });
  const isToken = ({ path }: Exchange) => path === '/v1/devices/tokens';

  it.each<[string, (exchange: Exchange) => Fault | undefined]>([
    ['401 for the token', () => json(401, { code: 'invalid_token' })],
    [
      'a refused signature',
      (exchange) =>
        isToken(exchange) ? json(401, { code: 'invalid_token' }) : undefined,
    ],
    [
      'a revocation without a signed request',
      (exchange) =>
        isToken(exchange)
          ? json(500, { code: 'internal_error' })
          : json(401, { code: 'binding_revoked' }),
    ],
    [
      'a revocation with another status',
      () => json(403, { code: 'binding_revoked' }),
    ],
    [
      'a revocation outside of the code',
      () => ({ answer: { status: 401, body: 'binding_revoked' } }),
    ],
    ['a pending binding', () => json(403, { code: 'binding_pending' })],
    ['no manifest', () => json(404, { code: 'manifest_not_available' })],
    ['an error', () => json(500, { code: 'internal_error' })],
    ['an empty answer', () => ({ answer: { status: 200 } })],
    ['no content', () => ({ answer: { status: 204 } })],
    ['nothing but the status 304', () => ({ answer: { status: 304 } })],
    [
      'a redirect',
      () => ({
        answer: { status: 302, headers: { location: 'http://127.0.0.1:1/' } },
      }),
    ],
    [
      'a rate limit',
      () => ({ answer: { status: 429, headers: { 'retry-after': '2' } } }),
    ],
    [
      'far too much',
      () => ({ answer: { status: 200, body: 'x'.repeat(8 * MEGABYTE) } }),
    ],
    ['a lost answer', () => ({ loseAnswer: true })],
  ])(
    'keeps its content after %s',
    async (_, fault) => {
      const { player, screenId } = await pairedPlayer();
      await publishNotice(screenId);
      player.networkReturns();
      await until(() => titleOf(player) === 'Water supply');
      const shownFrom = player.states.length;
      // Every kind of request, with a token that is still valid and without one.
      for (const restarts of [false, true]) {
        if (restarts) {
          await player.stop();
          await player.start();
        }
        network.fault = fault;
        network.exchanges.length = 0;
        player.networkReturns();
        await until(() => network.exchanges.length > 0);
        const seen = player.states.length;
        await until(() => player.states.length >= seen + 2);
        expect(titleOf(player)).toBe('Water supply');
        network.fault = () => undefined;
      }
      expect(
        player.states.slice(shownFrom).filter(({ mode }) => mode === 'slate'),
      ).toEqual([]);
      expect(player.has('revoked')).toBe(false);

      // It also still follows the service.
      await publishNotice(screenId, { title: 'Later' });
      player.networkReturns();
      await until(() => player.has('activated', { generation: 3 }));
    },
    60_000,
  );
});

describe('revocation', () => {
  it('during a download removes everything and shows the slate', async () => {
    const { player, screenId, bindingId } = await pairedPlayer();
    await publishNotice(screenId);
    player.networkReturns();
    await until(() => titleOf(player) === 'Water supply');
    const file = await addFile(20 * MEGABYTE);
    await publishFile(file.id, screenId);
    network.fault = ({ path }) =>
      path.startsWith(FILES) ? { bytesPerSecond: MEGABYTE } : undefined;
    player.networkReturns();
    await until(() => (network.to(FILES)[0]?.sentBytes ?? 0) > MEGABYTE);
    expect(titleOf(player)).toBe('Water supply');

    await author.expect('POST', `/bindings/${bindingId}/revoke`, {
      reason: 'lost',
    });
    // The heartbeat learns it while the download goes on.
    const [received] = network.to(FILES) as [Exchange];
    network.exchanges.length = 0;
    player.networkReturns();
    await until(() => player.has('content-removed'));
    await until(() => player.state?.mode === 'slate');
    expect(player.files()).toEqual([]);
    // The download ended in the middle.
    expect(received.sentBytes).toBeLessThan(file.bytes.length / 2);
    const requests = network.exchanges.length;
    const seen = player.states.length;
    await until(() => player.states.length >= seen + 3);
    expect(network.exchanges.length).toBe(requests);
    expect(player.state?.mode).toBe('slate');

    // The same device can be paired again, with a new key.
    const { fingerprint, ...next } = await player.pair(
      await createCode(tenant, screenId),
    );
    await author.expect('POST', `/bindings/${next.bindingId}/confirm`, {
      fingerprint,
    });
    network.fault = () => undefined;
    await until(() => player.count('paired') === 2);
    await bench.compile();
    player.networkReturns();
    await until(() => titleOf(player) === 'Water supply');
  }, 90_000);

  it('continues a removal that was interrupted', async () => {
    const { player, screenId } = await pairedPlayer();
    await publishNotice(screenId);
    player.networkReturns();
    await until(() => titleOf(player) === 'Water supply');
    await player.stop();
    const path = join(player.data, 'identity.json');
    const identity = JSON.parse(readFileSync(path, 'utf8')) as object;
    writeFileSync(path, JSON.stringify({ ...identity, state: 'revoked' }));
    rmSync(join(player.data, 'agent.db'));
    network.disconnect();
    player.states.length = 0;
    await player.start();
    await until(() => player.states.length > 1);
    expect(player.states.every(({ mode }) => mode === 'slate')).toBe(true);
    expect(player.files()).toEqual([]);
  }, 60_000);
});

describe('reports', () => {
  const eventsIn = ({ body }: Exchange) =>
    (JSON.parse(body) as { events: { id: string; startedAt: string }[] })
      .events;

  it('deliver each event once, oldest first, after lost answers', async () => {
    const { player, bindingId } = await pairedPlayer();
    await player.stop();
    const start = Date.now() - 250 * 100;
    const events = Array.from({ length: 250 }, (_, index) => ({
      eventId: randomUUID(),
      bindingId,
      revisionId: randomUUID(),
      startedMs: start + index * 100,
      playedMs: 100,
      outcome: 'completed' as const,
    }));
    player.withJournal((journal) => {
      // The order of the rows is not the order of the plays.
      for (const event of [...events.slice(125), ...events.slice(0, 125)]) {
        journal.finish(event);
      }
    });
    network.exchanges.length = 0;
    let lost = 0;
    network.fault = ({ path }) =>
      path === EVENTS && (lost += 1) <= 2 ? { loseAnswer: true } : undefined;
    await player.start();
    const stored = async () => {
      const { rows } = await bench.admin.query<{ id: string }>(
        'SELECT id FROM playback_events WHERE binding_id = $1',
        [bindingId],
      );
      return rows.length;
    };
    await until(() => network.to(EVENTS).length === 5);
    await until(async () => (await stored()) === 250);

    const batches = network.to(EVENTS).map(eventsIn);
    expect(batches[1]).toEqual(batches[0]);
    expect(batches[2]).toEqual(batches[0]);
    expect(batches.slice(2).map(({ length }) => length)).toEqual([
      100, 100, 50,
    ]);
    expect(
      batches.slice(2).flatMap((batch) => batch.map(({ id }) => id)),
    ).toEqual(events.map(({ eventId }) => eventId));
    await player.stop();
    expect(player.withJournal((journal) => journal.queuedCount())).toBe(0);
  }, 60_000);

  it('mark times without a record and lost events once', async () => {
    const { player, bindingId } = await pairedPlayer();
    await bench.admin.query(
      `UPDATE bindings SET confirmed_at = confirmed_at - interval '1 day'
       WHERE id = $1`,
      [bindingId],
    );
    // The first start of a new player has a gap of its own.
    await until(async () => (await gapsOf(bindingId)).length > 0);
    await player.stop();
    const first = await gapsOf(bindingId);
    const now = Date.now();
    const known = [now - 5_000_000, now - 4_000_000] as const;
    player.withJournal((journal, store) => {
      const add = 'INSERT INTO gap VALUES (?, ?, ?)';
      store.run(add, null, now - 6_000_000, null);
      store.run(add, ...known, 'write-failed');
      // The service cannot accept an event of another binding.
      journal.finish({
        eventId: randomUUID(),
        bindingId: randomUUID(),
        revisionId: randomUUID(),
        startedMs: now - 1_000_000,
        playedMs: 100,
        outcome: 'completed',
      });
    });
    let lost = 0;
    network.fault = ({ path }) =>
      path === HEARTBEAT && (lost += 1) === 1
        ? { loseAnswer: true }
        : undefined;
    await player.start();
    await until(() => player.has('events-refused'));
    player.networkReturns();
    await until(
      async () => (await gapsOf(bindingId)).length >= first.length + 3,
    );
    await until(() => network.to(HEARTBEAT).at(-1)?.status === 200);

    const added = (await gapsOf(bindingId)).filter(
      (gap) =>
        !first.some(
          (known) => known.ends_at.getTime() === gap.ends_at.getTime(),
        ),
    );
    expect(added).toHaveLength(3);
    expect(added).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'not_recorded',
          ends_at: new Date(now - 6_000_000),
        }),
        expect.objectContaining({
          reason: 'not_recorded',
          starts_at: new Date(known[0]),
          ends_at: new Date(known[1]),
        }),
        expect.objectContaining({ reason: 'events_lost', lost_events: 1 }),
      ]),
    );
    await player.stop();
    const left = player.withJournal((journal) => ({
      gaps: journal.gaps(),
      queued: journal.queuedCount(),
      loss: journal.loss().count,
    }));
    expect(left).toEqual({ gaps: [], queued: 0, loss: 1 });
  }, 60_000);

  it.each([
    ['behind', -4 * 60_000],
    ['ahead', 30 * 60_000],
  ])(
    'work with a clock that is %s',
    async (_, skewMs) => {
      const screenId = await bench.createScreen(tenant);
      const player = newPlayer();
      player.skewMs = skewMs;
      const { bindingId, fingerprint } = await player.pair(
        await createCode(tenant, screenId),
      );
      await author.expect('POST', `/bindings/${bindingId}/confirm`, {
        fingerprint,
      });
      const publication = await publishNotice(screenId);
      await player.start();
      await until(
        async () => (await statusOf(publication, screenId)) === 'active',
      );
      expect(titleOf(player)).toBe('Water supply');
      expect(
        service.logs.some(
          (line) =>
            line.includes('clock_difference') && line.includes(bindingId),
        ),
      ).toBe(true);
      const { activatedAt } = await author.target(publication.id, screenId);
      expect(Math.abs(Date.now() - Date.parse(activatedAt!))).toBeLessThan(
        20_000,
      );
    },
    40_000,
  );
});

describe('playback outcomes', () => {
  it('are reported once or covered by a gap when the agent is killed', async () => {
    const screenId = await bench.createScreen(tenant);
    const screen = new Screen(...playerOptions());
    onTestFinished(() => screen.remove());
    const { bindingId, fingerprint } = await screen.prepare(
      await createCode(tenant, screenId),
    );
    await author.expect('POST', `/bindings/${bindingId}/confirm`, {
      fingerprint,
    });
    const clip = readFileSync(
      new URL('../../player/media/clip.mp4', import.meta.url),
    );
    const video = { mimeType: 'video/mp4', durationMs: 4_000 } as const;
    // The second file is no clip, so the page reports it as failed.
    for (const bytes of [clip, randomBytes(1_000)]) {
      const { id } = await addFile(bytes, undefined, video);
      await publishFile(id, screenId);
    }
    // Every third upload of events loses its answer.
    let uploads = 0;
    network.fault = ({ path }) =>
      path === EVENTS && (uploads += 1) % 3 === 0
        ? { loseAnswer: true }
        : undefined;
    await screen.start();
    await screen.openPage();
    await until(() => screen.count('completed') > 0);
    await until(() => screen.count('failed') > 0);

    // At different moments of a play, also during an upload.
    for (const waitMs of [300, 4_100, 1_100, 2_300, 5_200, 40, 3_900, 4_300]) {
      screen.send('network-returns');
      await delay(waitMs);
      await screen.kill();
      await screen.start();
    }
    // The page can end as well.
    await until(() => screen.count('completed') > 0);
    await delay(1_000);
    await screen.openPage();
    await until(() => screen.count('completed') > 1);
    const settled = new Set(screen.plays.keys());

    // From here on the agent cannot store any outcome before its end.
    screen.send('disk-full');
    const before = screen.count('completed');
    await until(() => screen.count('completed') > before + 1);
    const fullRun = screen.run;
    await screen.kill();
    const killedMs = Date.now();
    await screen.start();
    await until(() => screen.count('completed') > 0);
    await screen.kill();
    // Uploads what the last run has left.
    await screen.start();
    network.fault = () => undefined;

    const stored = async () => {
      const { rows } = await bench.admin.query<{
        id: string;
        outcome: string;
        played_ms: number;
      }>(
        'SELECT id, outcome, played_ms FROM playback_events WHERE binding_id = $1',
        [bindingId],
      );
      return new Map(rows.map((row) => [row.id, row]));
    };
    const plays = () =>
      [...screen.plays].filter(([, play]) => play.run < screen.run);
    const isCovered = async (seenMs: number) =>
      (await gapsOf(bindingId)).some(
        ({ reason, starts_at, ends_at }) =>
          reason === 'not_recorded' &&
          starts_at.getTime() <= seenMs &&
          seenMs <= ends_at.getTime(),
      );
    await until(async () => {
      screen.send('network-returns');
      await delay(500);
      const events = await stored();
      for (const [id, { seenMs }] of plays()) {
        if (!events.has(id) && !(await isCovered(seenMs))) return false;
      }
      return true;
    }, 40_000);

    const events = await stored();
    for (const [id, play] of plays()) {
      const event = events.get(id);
      if (!event) {
        // Only the full disk may lose an event.
        expect(settled.has(id), id).toBe(false);
        expect(play.seenMs).toBeLessThan(killedMs);
        continue;
      }
      const { outcome, answer } = play;
      if (outcome && answer?.run === play.run && play.run !== fullRun) {
        // What the page was told is stored is what the service has.
        expect(answer.status).toBe(204);
        expect(event.outcome).toBe(outcome.outcome);
        expect(event.played_ms).toBe(outcome.playedMs);
      } else if (play.run !== fullRun) {
        // A kill before the answer can come before or after the write.
        expect(['interrupted', outcome?.outcome]).toContain(event.outcome);
      }
      // Nobody pays for a play that the page did not complete.
      if (event.outcome === 'completed') {
        expect(outcome?.outcome).toBe('completed');
      }
    }
    // The agent opens a play before the page can show it.
    for (const [id, event] of events) {
      if (!screen.plays.has(id)) expect(event.outcome).toBe('interrupted');
    }
    const outcomes = [...events.values()].map(({ outcome }) => outcome);
    expect(new Set(outcomes)).toEqual(
      new Set(['completed', 'interrupted', 'failed']),
    );
    // One of the new player and one of the full disk, none of a kill.
    expect(
      (await gapsOf(bindingId)).filter(
        ({ reason }) => reason === 'not_recorded',
      ),
    ).toHaveLength(2);
  }, 180_000);
});
