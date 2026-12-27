import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { withJob } from '@lumora/db';
import { advanceGenerations } from '@lumora/db/deploy';
import { compactVerify, importJWK } from 'jose';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Client,
  TestService,
  unknownId,
  type RequestOptions,
  type Tenant,
} from '../testing.ts';
import {
  claimScreen,
  confirm,
  createCode,
  createManifestKey,
  fixturePayload,
  heartbeat,
  pairScreen,
  playbackEvent,
  TestCompiler,
  TestDevice,
} from './testing.ts';

let service: TestService;
let compiler: TestCompiler;
/** Superuser connection that only moves time and inspects results. */
let admin: pg.Client;
let operator: Client;
let operatorId: string;
let a: Tenant;
let b: Tenant;
const key = createManifestKey('test-1');

beforeAll(async () => {
  service = await TestService.start();
  compiler = await TestCompiler.start(service.database);
  admin = new pg.Client({ connectionString: service.database.adminUrl });
  await admin.connect();
  operatorId = await service.addOperator('operator');
  operator = service.client('operator');
  a = await service.createTenant(operator, 'a');
  b = await service.createTenant(operator, 'b');
}, 60_000);

afterAll(async () => {
  await Promise.all([admin.end(), compiler.stop()]);
  await service.stop();
});

const failure = (status: number, code: string) => ({ status, body: { code } });
const notFound = failure(404, 'not_found');
const invalidToken = failure(401, 'invalid_token');
const revoked = failure(401, 'binding_revoked');

let screens = 0;
/** A new screen, so that tests do not replace each other's devices. */
async function createScreen(tenant = a, venue: 0 | 1 = 0): Promise<string> {
  const { id } = await tenant.administrator.expect(
    'POST',
    `/venues/${tenant.venues[venue]}/screens`,
    {
      body: { placement: `Private ${(screens += 1)}`, orientation: 'portrait' },
    },
  );
  return id;
}

const pair = async (tenant = a, venue: 0 | 1 = 0) => {
  const screenId = await createScreen(tenant, venue);
  const device = await pairScreen(service, tenant, screenId);
  return { screenId, device, client: await device.connect() };
};

const revoke = (client: Client, bindingId: string, reason = 'lost') =>
  client.request('POST', `/bindings/${bindingId}/revoke`, { body: { reason } });

const deviceRequests = (
  bindingId: string,
): [string, string, RequestOptions?][] => [
  ['GET', '/device/manifest'],
  ['POST', '/device/heartbeat', { body: heartbeat() }],
  ['POST', '/device/events', { body: { events: [playbackEvent(bindingId)] } }],
];

async function expectAll(client: Client, bindingId: string, answer: object) {
  for (const [method, route, options] of deviceRequests(bindingId)) {
    expect([route, await client.request(method, route, options)]).toMatchObject(
      [route, answer],
    );
  }
}

const bindings = async (screenId: string, tenant = a) =>
  (
    (await tenant.administrator.expect(
      'GET',
      `/screens/${screenId}/bindings`,
    )) as unknown as {
      items: { id: string; status: string; [name: string]: unknown }[];
    }
  ).items;

const gaps = async (screenId: string) => {
  const { rows } = await admin.query<{
    reason: string;
    starts_at: Date;
    ends_at: Date;
    lost_events: number | null;
  }>(
    `SELECT reason, starts_at, ends_at, lost_events FROM reporting_gaps
     WHERE screen_id = $1`,
    [screenId],
  );
  return rows;
};

/** Moves the confirmation one day back, so that the device has a past. */
async function confirmEarlier({ bindingId }: TestDevice): Promise<Date> {
  const { rows } = await admin.query<{ confirmed_at: Date }>(
    `UPDATE bindings SET confirmed_at = confirmed_at - interval '1 day'
     WHERE id = $1 RETURNING confirmed_at`,
    [bindingId],
  );
  return rows[0]!.confirmed_at;
}

/** Waits until this many connections wait for a lock. */
const waitForLocks = (count: number) =>
  vi.waitFor(async () => {
    const { rows } = await admin.query<{ waiting: number }>(
      `SELECT count(DISTINCT l.pid)::int AS waiting
       FROM pg_locks l JOIN pg_stat_activity s USING (pid)
       WHERE NOT l.granted AND s.datname = current_database()`,
    );
    expect(rows[0]?.waiting).toBe(count);
  });

describe('pairing', () => {
  it('connects a device after the fingerprint was confirmed', async () => {
    const screenId = await createScreen();
    const answer = await a.administrator.request(
      'POST',
      `/screens/${screenId}/pairings`,
    );
    expect(answer.status).toBe(201);
    const { code, expiresAt } = answer.body as unknown as {
      code: string;
      expiresAt: string;
    };
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
    const minutes = (Date.parse(expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9.9);
    expect(minutes).toBeLessThan(10.1);

    const device = new TestDevice(service);
    // As a person might type it.
    const typed = `${code.slice(0, 5)}-${code.slice(5)} `.toLowerCase();
    const claimed = await device.claim(typed);
    expect(claimed.status).toBe(201);
    expect(Object.keys(claimed.body)).toEqual(['bindingId', 'expiresAt']);
    expect(await device.authenticate()).toMatchObject(
      failure(403, 'binding_pending'),
    );
    expect(await bindings(screenId)).toMatchObject([
      {
        id: device.bindingId,
        status: 'pending',
        fingerprint: device.fingerprint,
      },
    ]);
    expect(device.fingerprint).toMatch(/^([0-9a-f]{4} ){7}[0-9a-f]{4}$/);

    expect(await confirm(a, device)).toMatchObject({
      status: 200,
      body: { id: device.bindingId, status: 'current', expiresAt: null },
    });
    const client = await device.connect();
    expect(
      await client.request('POST', '/device/heartbeat', { body: heartbeat() }),
    ).toMatchObject({ status: 200 });
  });

  it('refuses a code that was used, replaced, expired or never issued', async () => {
    const screenId = await createScreen();
    const claim = (code: string) => new TestDevice(service).claim(code);

    const used = await createCode(a, screenId);
    expect((await claim(used)).status).toBe(201);
    expect(await claim(used)).toMatchObject(notFound);

    const replaced = await createCode(a, screenId);
    const current = await createCode(a, screenId);
    expect(await claim(replaced)).toMatchObject(notFound);
    expect((await claim(current)).status).toBe(201);

    const expired = await createCode(a, screenId);
    await admin.query(
      `UPDATE pairings SET created_at = created_at - interval '11 minutes',
         expires_at = expires_at - interval '11 minutes' WHERE screen_id = $1`,
      [screenId],
    );
    expect(await claim(expired)).toMatchObject(notFound);
    expect(await claim('0000000000')).toMatchObject(notFound);
  });

  it('gives a code to only one of several simultaneous claims', async () => {
    const screenId = await createScreen();
    for (let round = 0; round < 5; round += 1) {
      const code = await createCode(a, screenId);
      const answers = await Promise.all(
        Array.from({ length: 8 }, () => new TestDevice(service).claim(code)),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([
        201,
        ...Array.from({ length: 7 }, () => 404),
      ]);
    }
    expect(await bindings(screenId)).toHaveLength(5);
  });

  it('stops guessing after ten claims a minute, also malformed ones', async () => {
    const attacker = new TestDevice(service);
    const code = await createCode(a, await createScreen());
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(await attacker.claim('ZZZZZZZZZZ')).toMatchObject(notFound);
      expect((await attacker.post('/devices/claim', {})).status).toBe(422);
    }
    const answer = await attacker.claim(code);
    expect(answer).toMatchObject(failure(429, 'rate_limited'));
    const wait = Number(answer.headers['retry-after']);
    expect(wait).toBeGreaterThan(50);
    expect(wait).toBeLessThanOrEqual(60);
    // The code and other devices are unaffected.
    expect((await new TestDevice(service).claim(code)).status).toBe(201);
  });

  it('never accepts a key twice, and then keeps the code', async () => {
    const { device } = await pair();
    const code = await createCode(b, b.screens[1]);
    expect(await device.claim(code)).toMatchObject(
      failure(409, 'public_key_in_use'),
    );
    expect((await new TestDevice(service).claim(code)).status).toBe(201);
  });

  it.each([
    ['a short key', { publicKey: 'AAAA' }],
    ['a padded key', { publicKey: `${'A'.repeat(43)}=` }],
    ['a non-canonical key', { publicKey: `${'A'.repeat(42)}B` }],
    ['a key of small order', { publicKey: `AQ${'A'.repeat(41)}` }],
    ['a key that is no point', { publicKey: `Ag${'A'.repeat(41)}` }],
    ['no key', { publicKey: undefined }],
    ['a screen', { screenId: unknownId }],
  ])('refuses a claim with %s', async (_, change) => {
    const device = new TestDevice(service);
    const publicKey = device.publicKey.toString('base64url');
    expect(
      await device.post('/devices/claim', { code: 'x', publicKey, ...change }),
    ).toMatchObject(failure(422, 'invalid_request'));
  });

  it('refuses a wrong fingerprint, a late confirmation and a second one', async () => {
    const screenId = await createScreen();
    const device = await claimScreen(service, a, screenId);
    const other = new TestDevice(service);
    const route = `/bindings/${device.bindingId}/confirm`;
    expect(
      await a.administrator.request('POST', route, {
        body: { fingerprint: other.fingerprint },
      }),
    ).toMatchObject({
      status: 422,
      body: {
        fieldErrors: [{ path: 'fingerprint', code: 'fingerprint_mismatch' }],
      },
    });
    await admin.query(
      `UPDATE bindings SET created_at = now() - interval '2 hours',
         expires_at = now() - interval '1 hour' WHERE id = $1`,
      [device.bindingId],
    );
    expect(await confirm(a, device)).toMatchObject(
      failure(409, 'binding_not_pending'),
    );
    expect(await bindings(screenId)).toMatchObject([{ status: 'expired' }]);
    // It has to be paired again, and nothing tells it to remove content.
    expect(await device.authenticate()).toMatchObject(invalidToken);

    const second = await pairScreen(service, a, screenId);
    expect(await confirm(a, second)).toMatchObject(
      failure(409, 'binding_not_pending'),
    );
  });
});

describe('replacement', () => {
  it('revokes the previous and any other pending binding', async () => {
    const { screenId, device, client } = await pair();
    const pending = await claimScreen(service, a, screenId);
    const next = await claimScreen(service, a, screenId);
    // A claim alone changes nothing for the current device.
    await client.expect('POST', '/device/heartbeat', { body: heartbeat() });
    expect((await confirm(a, next)).status).toBe(200);

    await expectAll(client, device.bindingId, revoked);
    expect(await device.authenticate()).toMatchObject(revoked);
    expect(await pending.authenticate()).toMatchObject(revoked);
    expect(await confirm(a, pending)).toMatchObject(
      failure(409, 'binding_not_pending'),
    );
    expect(await bindings(screenId)).toMatchObject([
      { id: device.bindingId, status: 'revoked', revocationReason: 'replaced' },
      { id: pending.bindingId, status: 'revoked' },
      { id: next.bindingId, status: 'current' },
    ]);
    await next.connect();
  });

  it('leaves one current binding when two are confirmed at once', async () => {
    const screenId = await createScreen();
    await pairScreen(service, a, screenId);
    const candidates = await Promise.all(
      [1, 2, 3].map(() => claimScreen(service, a, screenId).catch(() => null)),
    );
    const devices = candidates.filter((device) => device !== null);
    expect(devices.length).toBeGreaterThan(0);
    while (devices.length < 3) {
      devices.push(await claimScreen(service, a, screenId));
    }
    const answers = await Promise.all(
      devices.map((device) => confirm(a, device)),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    const statuses = (await bindings(screenId)).map(({ status }) => status);
    expect(statuses.filter((status) => status === 'current')).toHaveLength(1);
  });

  it('shows the queued events that a replacement would lose', async () => {
    const { screenId, client } = await pair();
    await client.expect('POST', '/device/heartbeat', {
      body: heartbeat({ events: { queued: 7, lost: null, gaps: [] } }),
    });
    expect(await bindings(screenId)).toMatchObject([
      { queuedEvents: 7, lastContactAt: expect.any(String) as string },
    ]);
  });
});

describe('device authentication', () => {
  it('gives a token for 15 minutes', async () => {
    const { device } = await pair();
    const challenge = await device.challenge();
    expect(challenge.nonce).toMatch(/^[\w-]{43}$/);
    const life = (Date.parse(challenge.expiresAt) - Date.now()) / 1000;
    expect(life).toBeGreaterThan(55);
    expect(life).toBeLessThanOrEqual(61);
    const { status, body } = await device.redeem(challenge);
    expect(status).toBe(200);
    const token = body as unknown as { accessToken: string; expiresAt: string };
    expect(token).toMatchObject({ tokenType: 'Bearer' });
    expect(token.accessToken).toMatch(/^[\w-]{43}$/);
    const minutes = (Date.parse(token.expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14.9);
    expect(minutes).toBeLessThan(15.1);

    const client = new Client(service.app, token.accessToken);
    await client.expect('POST', '/device/heartbeat', { body: heartbeat() });
    await admin.query(
      `UPDATE device_tokens SET created_at = created_at - interval '16 minutes',
         expires_at = expires_at - interval '16 minutes' WHERE binding_id = $1`,
      [device.bindingId],
    );
    await expectAll(client, device.bindingId, invalidToken);
  });

  it('accepts a nonce once, also from simultaneous requests', async () => {
    const { device } = await pair();
    for (let round = 0; round < 3; round += 1) {
      const challenge = await device.challenge();
      const answers = await Promise.all(
        Array.from({ length: 6 }, () => device.redeem(challenge)),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([
        200, 401, 401, 401, 401, 401,
      ]);
    }
  });

  it('uses the nonce up with a wrong signature', async () => {
    const { device } = await pair();
    const challenge = await device.challenge();
    const other = new TestDevice(service);
    const forged = other.sign(challenge, { bindingId: device.bindingId });
    expect(await device.redeem(challenge, forged)).toMatchObject(invalidToken);
    expect(await device.redeem(challenge)).toMatchObject(invalidToken);
  });

  it('checks every line of the signed message', async () => {
    const { device } = await pair();
    const { device: other } = await pair();
    const late = new Date(Date.now() + 3_600_000).toISOString();
    for (const [name, sign] of [
      ['audience', (c) => device.sign(c, { audience: 'other' })],
      ['binding', (c) => device.sign(c, { bindingId: other.bindingId })],
      ['expiry', (c) => device.sign({ ...c, expiresAt: late })],
      ['nonce', (c) => device.sign({ ...c, nonce: 'A'.repeat(43) })],
    ] as [
      string,
      (challenge: Awaited<ReturnType<typeof device.challenge>>) => string,
    ][]) {
      const challenge = await device.challenge();
      expect([
        name,
        await device.redeem(challenge, sign(challenge)),
      ]).toMatchObject([name, invalidToken]);
    }
  });

  it('refuses an expired nonce and a nonce of another binding', async () => {
    const { device } = await pair();
    const { device: other } = await pair();
    const foreign = await other.challenge();
    expect(await device.redeem(foreign)).toMatchObject(invalidToken);
    // The failed attempt did not take it away from its device.
    expect((await other.redeem(foreign)).status).toBe(200);

    // The device signs the stored expiry, so only the time can be wrong.
    for (const [offset, status] of [
      ['1 minute', 200],
      ['-1 second', 401],
    ] as const) {
      const { nonce } = await device.challenge();
      const { rows } = await admin.query<{ expires_at: Date }>(
        `UPDATE device_challenges SET expires_at = now() + $2::interval
         WHERE binding_id = $1 RETURNING expires_at`,
        [device.bindingId, offset],
      );
      const expiresAt = rows[0]!.expires_at.toISOString();
      const answer = await device.redeem({ nonce, expiresAt });
      expect([offset, answer.status]).toEqual([offset, status]);
    }
  });

  it('counts a token that is still being issued', async () => {
    const { device } = await pair();
    const issue = (client: pg.Client, limit = 2) =>
      client.query<{ outcome: string }>(
        'SELECT outcome FROM app.issue_device_token($1, $2, $3)',
        [device.bindingId, randomBytes(32), limit],
      );
    const other = new pg.Client({
      connectionString: service.database.adminUrl,
    });
    await other.connect();
    try {
      // One token exists. The second one is not committed yet.
      await admin.query('BEGIN');
      expect((await issue(admin)).rows).toEqual([{ outcome: 'issued' }]);
      const third = issue(other);
      await Promise.race([third, waitForLocks(1)]);
      await admin.query('COMMIT');
      expect((await third).rows).toEqual([{ outcome: 'limited' }]);
    } finally {
      await admin.query('ROLLBACK');
      await other.end();
    }
  });

  it('issues a token only for a current binding', async () => {
    const pending = await claimScreen(service, a, await createScreen());
    const { device: ended } = await pair();
    await revoke(a.administrator, ended.bindingId);
    for (const bindingId of [pending.bindingId, ended.bindingId, unknownId]) {
      const { rows } = await admin.query(
        'SELECT outcome FROM app.issue_device_token($1, $2, 10)',
        [bindingId, randomBytes(32)],
      );
      expect(rows).toEqual([{ outcome: 'not_current' }]);
    }
  });

  it('answers an unknown binding like a known one, and stores nothing', async () => {
    const { device } = await pair();
    const known = await device.post('/devices/challenges', {
      bindingId: device.bindingId,
    });
    const unknown = await device.post('/devices/challenges', {
      bindingId: unknownId,
    });
    expect(unknown.status).toBe(known.status);
    expect(Object.keys(unknown.body)).toEqual(Object.keys(known.body));
    expect(unknown.text).toHaveLength(known.text.length);
    device.bindingId = unknownId;
    expect(await device.redeem(await device.challenge())).toMatchObject(
      invalidToken,
    );
  });

  it('is not blocked by strangers who know the binding ID', async () => {
    const { device } = await pair();
    const own = await device.challenge();
    const stranger = new TestDevice(service);
    stranger.bindingId = device.bindingId;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      expect(await stranger.authenticate()).toMatchObject(invalidToken);
    }
    expect((await device.redeem(own)).status).toBe(200);
  });

  it('removes expired challenges and tokens of the binding', async () => {
    const { device } = await pair();
    await device.connect();
    await device.challenge();
    await admin.query(
      `UPDATE device_challenges SET expires_at = now() - interval '1 second'
       WHERE binding_id = $1`,
      [device.bindingId],
    );
    await admin.query(
      `UPDATE device_tokens SET created_at = created_at - interval '16 minutes',
         expires_at = expires_at - interval '16 minutes' WHERE binding_id = $1`,
      [device.bindingId],
    );
    await device.connect();
    await device.challenge();
    for (const table of ['device_challenges', 'device_tokens']) {
      const { rowCount } = await admin.query(
        `SELECT FROM ${table} WHERE binding_id = $1`,
        [device.bindingId],
      );
      expect([table, rowCount]).toEqual([table, 1]);
    }
  });

  it('issues ten tokens a minute for a binding, wherever it asks from', async () => {
    const { device } = await pair();
    // One token exists. The requests are simultaneous.
    const answers = await Promise.all(
      Array.from({ length: 12 }, async () => device.authenticate()),
    );
    const limited = answers.filter(({ status }) => status === 429);
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(9);
    expect(limited).toHaveLength(3);
    expect(limited[0]).toMatchObject(failure(429, 'rate_limited'));
    const wait = Number(limited[0]?.headers['retry-after']);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
    await admin.query(
      `UPDATE device_tokens SET created_at = created_at - interval '1 minute',
         expires_at = expires_at - interval '1 minute' WHERE binding_id = $1`,
      [device.bindingId],
    );
    await device.connect();
  });
});

describe('token scope', () => {
  it('separates the tokens of devices and people', async () => {
    const { screenId, device, client } = await pair();
    for (const [method, route, options] of [
      ['GET', '/me'],
      ['GET', '/venues'],
      ['GET', `/screens/${screenId}`],
      ['GET', `/screens/${screenId}/bindings`],
      ['POST', `/screens/${screenId}/pairings`],
      [
        'POST',
        `/bindings/${device.bindingId}/revoke`,
        { body: { reason: 'lost' } },
      ],
      ['GET', '/operator/devices'],
    ] as [string, string, RequestOptions?][]) {
      expect([
        route,
        await client.request(method, route, { ...options, organization: a.id }),
      ]).toMatchObject([route, invalidToken]);
    }
    for (const person of [a.administrator, operator]) {
      await expectAll(person, device.bindingId, invalidToken);
    }
    await expectAll(
      new Client(service.app, randomBytes(32).toString('base64url')),
      device.bindingId,
      invalidToken,
    );
  });

  it('gives each device only its own manifest and events', async () => {
    const first = await pair(a, 0);
    const second = await pair(a, 1);
    const foreign = await pair(b, 0);
    const texts = [];
    for (const [tenant, { screenId, device, client }] of [
      [a, first],
      [a, second],
      [b, foreign],
    ] as const) {
      await compiler.publish(tenant.id, screenId, key);
      const { text } = await client.request('GET', '/device/manifest');
      expect(decode(text)).toMatchObject({ bindingId: device.bindingId });
      texts.push(text);
    }
    expect(new Set(texts).size).toBe(3);

    // An event for another binding is refused and stored nowhere.
    for (const { device } of [second, foreign]) {
      const event = playbackEvent(device.bindingId);
      expect(
        await first.client.expect('POST', '/device/events', {
          body: { events: [event] },
        }),
      ).toEqual({
        acknowledged: [],
        errors: [
          {
            index: 0,
            id: event.id,
            fieldErrors: [{ path: 'bindingId', code: 'binding_mismatch' }],
          },
        ],
      });
      const { rowCount } = await admin.query(
        'SELECT FROM playback_events WHERE id = $1',
        [event.id],
      );
      expect(rowCount).toBe(0);
    }
  });
});

describe('access of people', () => {
  const requests = (
    screenId: string,
    device: TestDevice,
  ): [string, string, RequestOptions?][] => [
    ['GET', `/screens/${screenId}/bindings`],
    ['POST', `/screens/${screenId}/pairings`],
    [
      'POST',
      `/bindings/${device.bindingId}/confirm`,
      { body: { fingerprint: device.fingerprint } },
    ],
    [
      'POST',
      `/bindings/${device.bindingId}/revoke`,
      { body: { reason: 'lost' } },
    ],
  ];

  it('is refused across organizations and unassigned venues', async () => {
    const own = await createScreen(a, 1);
    const device = await claimScreen(service, a, own);
    for (const [client, organization] of [
      [b.administrator, b.id],
      [b.administrator, a.id],
      [b.editor, b.id],
      // The editor is assigned to the first venue only.
      [a.editor, a.id],
    ] as const) {
      for (const [method, route, options] of requests(own, device)) {
        expect([
          route,
          await client.request(method, route, { ...options, organization }),
        ]).toMatchObject([route, notFound]);
      }
    }
    expect(await bindings(own)).toMatchObject([{ status: 'pending' }]);
  });

  it('lets an editor of the venue read only', async () => {
    const screenId = await createScreen(a, 0);
    const device = await claimScreen(service, a, screenId);
    const [list, ...changes] = requests(screenId, device);
    expect((await a.editor.request(...list!)).status).toBe(200);
    for (const [method, route, options] of changes) {
      expect([
        route,
        await a.editor.request(method, route, options),
      ]).toMatchObject([route, failure(403, 'forbidden')]);
    }
  });

  it('needs MFA', async () => {
    const screenId = await createScreen();
    const device = await claimScreen(service, a, screenId);
    const weak = service.client('a-administrator', { mfa: false });
    for (const [method, route, options] of requests(screenId, device)) {
      expect([route, await weak.request(method, route, options)]).toMatchObject(
        [route, failure(403, 'mfa_required')],
      );
    }
  });

  it('records who paired, confirmed and revoked', async () => {
    const screenId = await createScreen();
    const device = await pairScreen(service, a, screenId);
    await revoke(a.administrator, device.bindingId, 'retired');
    const profile = await a.administrator.expect('GET', '/me');
    for (const [targetId, actions] of [
      [screenId, ['pairing.created', 'screen.created']],
      [device.bindingId, ['binding.revoked', 'binding.confirmed']],
    ] as const) {
      const { items } = await a.administrator.expect(
        'GET',
        `/audit-events?targetId=${targetId}`,
      );
      expect(items.map(({ action }) => action)).toEqual(actions);
      expect(items[0]).toMatchObject({ actorId: profile.id });
    }
  });
});

describe('revocation', () => {
  it('denies every request of the device from then on', async () => {
    const { screenId, device, client } = await pair();
    await compiler.publish(a.id, screenId, key);
    const pendingChallenge = await device.challenge();
    expect(await revoke(a.administrator, device.bindingId)).toMatchObject({
      status: 200,
      body: { id: device.bindingId, status: 'revoked' },
    });
    await expectAll(client, device.bindingId, revoked);
    expect(await device.redeem(pendingChallenge)).toMatchObject(revoked);
    expect(await device.authenticate()).toMatchObject(revoked);
    // Only the key holder learns about the revocation.
    const stranger = new TestDevice(service);
    stranger.bindingId = device.bindingId;
    expect(await stranger.authenticate()).toMatchObject(invalidToken);
    // A repeated revocation succeeds and keeps the first record.
    expect(
      (await revoke(a.administrator, device.bindingId, 'other')).status,
    ).toBe(200);
    expect(await bindings(screenId)).toMatchObject([
      { status: 'revoked', revocationReason: 'lost' },
    ]);
    expect(await gaps(screenId)).toHaveLength(1);
  });

  it('waits for an upload in progress, and stops one that comes later', async () => {
    const { screenId, device, client } = await pair();
    // The open transaction stands for a revocation that is not committed.
    await admin.query('BEGIN');
    const uploads = [];
    try {
      await admin.query(
        `UPDATE bindings SET status = 'revoked', revoked_at = now(),
           revocation_reason = 'lost' WHERE id = $1`,
        [device.bindingId],
      );
      uploads.push(
        client.request('POST', '/device/events', {
          body: { events: [playbackEvent(device.bindingId)] },
        }),
        client.request('POST', '/device/heartbeat', { body: heartbeat() }),
      );
      await waitForLocks(2);
    } finally {
      await admin.query('COMMIT');
    }
    for (const answer of await Promise.all(uploads)) {
      expect(answer).toMatchObject(revoked);
    }
    for (const table of ['playback_events', 'heartbeats']) {
      const { rowCount } = await admin.query(
        `SELECT FROM ${table} WHERE screen_id = $1`,
        [screenId],
      );
      expect([table, rowCount]).toEqual([table, 0]);
    }
  });

  it.each([
    ['/device/manifest', 'manifests', undefined],
    ['/device/heartbeat', 'heartbeats', heartbeat()],
  ])(
    'answers %s with 401 when the session ends inside it',
    async (route, table, body) => {
      // The request has passed every check when it waits for the table.
      for (const [change, answer] of [
        [
          `UPDATE device_tokens SET created_at = created_at - interval '16 minutes',
           expires_at = expires_at - interval '16 minutes' WHERE binding_id = $1`,
          invalidToken,
        ],
        ...(table === 'manifests'
          ? ([
              [
                `UPDATE bindings SET status = 'revoked', revoked_at = now(),
                 revocation_reason = 'lost' WHERE id = $1`,
                revoked,
              ],
            ] as const)
          : []),
      ] as const) {
        const { screenId, device, client } = await pair();
        await compiler.publish(a.id, screenId, key);
        await admin.query('BEGIN');
        let request;
        try {
          await admin.query(`LOCK TABLE ${table}`);
          request = client.request(body ? 'POST' : 'GET', route, { body });
          await waitForLocks(1);
          await admin.query(change, [device.bindingId]);
        } finally {
          await admin.query('COMMIT');
        }
        expect(await request).toMatchObject(answer);
      }
    },
  );

  it('never causes an internal error in simultaneous requests', async () => {
    for (let round = 0; round < 10; round += 1) {
      const { screenId, device, client } = await pair();
      await compiler.publish(a.id, screenId, key);
      const [ending, ...answers] = await Promise.all([
        revoke(a.administrator, device.bindingId),
        ...Array.from({ length: 30 }, () =>
          client.request('GET', '/device/manifest'),
        ),
      ]);
      expect(ending.status).toBe(200);
      for (const answer of answers) {
        if (answer.status !== 200) expect(answer).toMatchObject(revoked);
      }
    }
  });

  it('marks reporting incomplete from the last acknowledged event', async () => {
    const { screenId, device, client } = await pair();
    await confirmEarlier(device);
    const startedAt = new Date(Date.now() - 3_600_000);
    await client.expect('POST', '/device/events', {
      body: {
        events: [
          playbackEvent(device.bindingId, {
            startedAt: startedAt.toISOString(),
          }),
          playbackEvent(device.bindingId, {
            startedAt: new Date(startedAt.getTime() - 60_000).toISOString(),
          }),
        ],
      },
    });
    await revoke(a.administrator, device.bindingId);
    const [gap, ...others] = await gaps(screenId);
    expect(others).toEqual([]);
    expect(gap).toMatchObject({
      reason: 'binding_revoked',
      starts_at: startedAt,
      lost_events: null,
    });
    expect(Date.now() - gap!.ends_at.getTime()).toBeLessThan(10_000);
  });

  it('ignores the time of an event that was already stored', async () => {
    const { screenId, device, client } = await pair();
    await confirmEarlier(device);
    const startedAt = new Date(Date.now() - 3_600_000);
    const event = playbackEvent(device.bindingId, {
      startedAt: startedAt.toISOString(),
    });
    const repeated = { ...event, startedAt: new Date().toISOString() };
    for (const events of [[event, repeated], [repeated]]) {
      expect(
        await client.expect('POST', '/device/events', { body: { events } }),
      ).toEqual({ acknowledged: [event.id], errors: [] });
    }
    await revoke(a.administrator, device.bindingId);
    expect(await gaps(screenId)).toMatchObject([{ starts_at: startedAt }]);
  });

  it('counts from the confirmation without an event, and not at all if pending', async () => {
    const { screenId, device } = await pair();
    const { rows } = await admin.query<{ confirmed_at: Date }>(
      'SELECT confirmed_at FROM bindings WHERE id = $1',
      [device.bindingId],
    );
    await pairScreen(service, a, screenId);
    expect(await gaps(screenId)).toMatchObject([
      { reason: 'binding_revoked', starts_at: rows[0]!.confirmed_at },
    ]);

    const other = await createScreen();
    const pending = await claimScreen(service, a, other);
    expect((await revoke(a.administrator, pending.bindingId)).status).toBe(200);
    expect(await gaps(other)).toEqual([]);
    expect(await confirm(a, pending)).toMatchObject(
      failure(409, 'binding_not_pending'),
    );
  });

  it('accepts only listed reasons', async () => {
    const { device } = await pair();
    for (const reason of ['replaced', 'It was stolen by', undefined]) {
      expect(
        await a.administrator.request(
          'POST',
          `/bindings/${device.bindingId}/revoke`,
          { body: { reason } },
        ),
      ).toMatchObject(failure(422, 'invalid_request'));
    }
  });
});

describe('impossible device times', () => {
  const day = 86_400_000;
  const upload = (client: Client, bindingId: string, times: Date[]) =>
    client.expect('POST', '/device/events', {
      body: {
        events: times.map((time) =>
          playbackEvent(bindingId, { startedAt: time.toISOString() }),
        ),
      },
    });
  const stored = async (bindingId: string) => {
    const { rows } = await admin.query<{
      started_at: Date;
      reported_started_at: Date | null;
      received_at: Date;
    }>(
      `SELECT started_at, reported_started_at, received_at
       FROM playback_events WHERE binding_id = $1 ORDER BY started_at`,
      [bindingId],
    );
    return rows;
  };

  it('are kept as reported, beside a possible start', async () => {
    const { device, client } = await pair();
    const confirmedAt = await confirmEarlier(device);
    const early = new Date('1970-01-02T00:00:00Z');
    const late = new Date('2099-01-01T00:00:00Z');
    const plausible = new Date(Date.now() - day / 2);
    const { acknowledged } = (await upload(client, device.bindingId, [
      early,
      late,
      plausible,
    ])) as unknown as { acknowledged: string[] };
    expect(acknowledged).toHaveLength(3);
    const [first, second, third] = await stored(device.bindingId);
    expect(first).toMatchObject({
      started_at: confirmedAt,
      reported_started_at: early,
    });
    expect(second).toMatchObject({
      started_at: plausible,
      reported_started_at: null,
    });
    expect(third).toMatchObject({ reported_started_at: late });
    expect(third!.started_at.getTime()).toBeLessThanOrEqual(
      third!.received_at.getTime(),
    );
  });

  it('do not shorten the gap of a revocation', async () => {
    const minute = 60_000;
    for (const [offset, gapStart] of [
      // Alone, it proves no delivery.
      [365 * day, 'confirmation'],
      [-365 * day, 'confirmation'],
      // Within the drift budget, the true time can be two minutes earlier.
      [minute, 'two minutes ago'],
    ] as const) {
      const { screenId, device, client } = await pair();
      const confirmedAt = await confirmEarlier(device);
      const before = Date.now();
      await upload(client, device.bindingId, [new Date(before + offset)]);
      await revoke(a.administrator, device.bindingId);
      const [gap] = await gaps(screenId);
      const start = gap!.starts_at.getTime();
      if (gapStart === 'confirmation') {
        expect(start).toBe(confirmedAt.getTime());
      } else {
        expect(start).toBeGreaterThanOrEqual(before - 2 * minute - 1_000);
        expect(start).toBeLessThan(before - minute);
      }
    }
  });

  it('extend the gap of lost events to what is certain', async () => {
    const hour = 3_600_000;
    for (const [from, to, knownFrom, knownTo] of [
      ['1970-01-02', '9999-01-01', false, false],
      ['2099-01-01', '2099-01-02', false, false],
      ['1970-01-02', '1970-01-03', false, false],
      [-2 * hour, '2099-01-01', true, false],
      ['1970-01-02', -hour, false, true],
      [-2 * hour, -hour, true, true],
    ] as const) {
      const { screenId, device, client } = await pair();
      const confirmedAt = await confirmEarlier(device);
      const time = (value: string | number) =>
        typeof value === 'number'
          ? new Date(Date.now() + value)
          : new Date(value);
      const lost = { count: 4, from: time(from), to: time(to) };
      await client.expect('POST', '/device/heartbeat', {
        body: heartbeat({ events: { queued: 0, lost, gaps: [] } }),
      });
      const { rows } = await admin.query<{
        lost_from: Date;
        lost_to: Date;
        received_at: Date;
      }>(
        `SELECT lost_from, lost_to, received_at FROM heartbeats
         WHERE binding_id = $1`,
        [device.bindingId],
      );
      // The heartbeat keeps what the device said.
      expect(rows[0]).toMatchObject({ lost_from: lost.from, lost_to: lost.to });
      expect(await gaps(screenId)).toMatchObject([
        {
          starts_at: knownFrom ? lost.from : confirmedAt,
          ends_at: knownTo ? lost.to : rows[0]!.received_at,
          lost_events: 4,
        },
      ]);
    }
  });

  it('do not date an activation before its manifest', async () => {
    const { screenId, device, client } = await pair();
    await compiler.publish(a.id, screenId, key);
    await client.expect('POST', '/device/heartbeat', {
      body: heartbeat({
        active: { generation: 1, activatedAt: '1970-01-02T00:00:00Z' },
      }),
    });
    const { rows } = await admin.query<{ same: boolean }>(
      `SELECT activated_at = issued_at AS same FROM manifests
       WHERE binding_id = $1`,
      [device.bindingId],
    );
    expect(rows).toEqual([{ same: true }]);
  });
});

describe('limits for a device', () => {
  it('allow ten heartbeats and 120 batches a minute for each binding', async () => {
    const { device, client } = await pair();
    const { device: other, client: neighbor } = await pair();
    for (const [route, limit, body, otherBody] of [
      ['/device/heartbeat', 10, heartbeat(), heartbeat()],
      [
        '/device/events',
        120,
        { events: [playbackEvent(device.bindingId)] },
        { events: [playbackEvent(other.bindingId)] },
      ],
    ] as const) {
      const answers = [];
      for (let count = 0; count < limit + 1; count += 1) {
        // Malformed requests count as well.
        const isMalformed = count === 0;
        answers.push(
          await client.request('POST', route, {
            body: isMalformed ? {} : body,
          }),
        );
      }
      const refused = answers.pop();
      expect(answers.map(({ status }) => status)).toEqual([
        422,
        ...Array.from({ length: limit - 1 }, () => 200),
      ]);
      expect(refused).toMatchObject(failure(429, 'rate_limited'));
      const wait = Number(refused?.headers['retry-after']);
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(60);
      // A new token does not help, and other devices are unaffected.
      const again = await device.connect();
      expect((await again.request('POST', route, { body })).status).toBe(429);
      expect(
        (await neighbor.request('POST', route, { body: otherBody })).status,
      ).toBe(200);
    }
    expect((await client.request('GET', '/device/manifest')).status).toBe(404);
  });
});

describe('platform operator', () => {
  it('revokes a binding without a grant, with MFA', async () => {
    const { screenId, device, client } = await pair();
    const weak = service.client('operator', { mfa: false });
    expect(await revoke(weak, device.bindingId)).toMatchObject(
      failure(403, 'mfa_required'),
    );
    expect(await revoke(operator, unknownId)).toMatchObject(notFound);
    expect(
      await revoke(operator, device.bindingId, 'compromised'),
    ).toMatchObject({ status: 200, body: { status: 'revoked' } });
    expect((await revoke(operator, device.bindingId)).status).toBe(200);
    await expectAll(client, device.bindingId, revoked);
    expect(await gaps(screenId)).toHaveLength(1);
    const { items } = await a.administrator.expect(
      'GET',
      `/audit-events?targetId=${device.bindingId}&action=binding.revoked`,
    );
    expect(items).toMatchObject([
      {
        actorType: 'operator',
        actorId: operatorId,
        details: { reason: 'compromised' },
      },
    ]);
    expect(
      service.logs.some(
        (line) =>
          line.includes('"audit":{') &&
          line.includes('binding.revoked') &&
          line.includes(device.bindingId) &&
          line.includes(operatorId),
      ),
    ).toBe(true);
  });

  it('reads device health without names or content', async () => {
    const { screenId, device, client } = await pair(b, 1);
    const list = async (query = '') => {
      const page = await operator.expect(
        'GET',
        `/operator/devices?organizationId=${b.id}&limit=100${query}`,
      );
      return page.items as unknown as Record<string, unknown>[];
    };
    const find = async () =>
      (await list()).find(({ bindingId }) => bindingId === device.bindingId);
    expect(await find()).toMatchObject({
      lastContactAt: null,
      highestAcceptedGeneration: null,
      generationBehind: false,
    });
    await client.expect('POST', '/device/heartbeat', {
      body: heartbeat({ errors: ['disk-low'] }),
    });
    const health = await find();
    expect(health).toEqual({
      bindingId: device.bindingId,
      organizationId: b.id,
      screenId,
      confirmedAt: expect.any(String) as string,
      lastContactAt: expect.any(String) as string,
      issuedGeneration: 0,
      activeGeneration: null,
      stagedGeneration: null,
      highestAcceptedGeneration: 0,
      generationBehind: false,
      supportedSchemas: [1],
      queuedEvents: 0,
      lostEvents: 0,
      diagnostics: {
        softwareVersion: '1.2.3',
        clock: {
          trusted: true,
          source: 'synchronized',
          differenceMs: expect.any(Number) as number,
        },
        lastProgressAt: null,
        disk: { totalBytes: 64_000_000_000, freeBytes: 40_000_000_000 },
        temperatureCelsius: 51.5,
        errors: ['disk-low'],
      },
    });
    expect((await list()).every((item) => item.organizationId === b.id)).toBe(
      true,
    );

    // Revoked devices are not listed, and pages do not overlap.
    await revoke(b.administrator, device.bindingId);
    expect(await find()).toBeUndefined();
    const seen: unknown[] = [];
    let cursor: string | null = null;
    do {
      const page = await operator.expect(
        'GET',
        `/operator/devices?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(
        ...(page.items as unknown as { bindingId: string }[]).map(
          ({ bindingId }) => bindingId,
        ),
      );
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    const { rowCount } = await admin.query(
      `SELECT FROM bindings WHERE status = 'current'`,
    );
    expect(seen).toHaveLength(rowCount ?? 0);
  });

  it('is the only one who reads it, with MFA and an audit entry', async () => {
    const count = async () => {
      const { rows } = await admin.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM platform_audit_events
         WHERE action = 'devices.listed' AND operator_id = $1`,
        [operatorId],
      );
      return rows[0]!.count;
    };
    const before = await count();
    for (const person of [a.administrator, a.editor]) {
      expect(await person.request('GET', '/operator/devices')).toMatchObject(
        failure(403, 'forbidden'),
      );
    }
    expect(
      await service
        .client('operator', { mfa: false })
        .request('GET', '/operator/devices'),
    ).toMatchObject(failure(403, 'mfa_required'));
    expect(await count()).toBe(before);
    await operator.expect('GET', '/operator/devices');
    expect(await count()).toBe(before + 1);
    expect(
      service.logs.filter((line) => line.includes('"devices.listed"')),
    ).toHaveLength(await count());
  });
});

const decode = (jws: string) =>
  JSON.parse(Buffer.from(jws.split('.')[1]!, 'base64url').toString()) as Record<
    string,
    unknown
  >;

describe('manifest delivery', () => {
  const get = (client: Client, tag?: string) =>
    client.request('GET', '/device/manifest', {
      ...(tag !== undefined && { headers: { 'if-none-match': tag } }),
    });

  it('answers 200 with an ETag, and 304 while nothing changed', async () => {
    const { screenId, device, client } = await pair();
    expect(await get(client)).toMatchObject(
      failure(404, 'manifest_not_available'),
    );

    const slot = await compiler.publish(a.id, screenId, key);
    expect(slot).toEqual({ bindingId: device.bindingId, generation: 1 });
    const first = await get(client);
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toBe('application/jose');
    const { rows } = await admin.query<{ jws: string }>(
      'SELECT jws FROM manifests WHERE screen_id = $1',
      [screenId],
    );
    expect(first.text).toBe(rows[0]!.jws);
    const { payload, protectedHeader } = await compactVerify(
      first.text,
      await importJWK(
        {
          kty: 'OKP',
          crv: 'Ed25519',
          ...key.verificationKey,
        },
        'EdDSA',
      ),
    );
    expect(protectedHeader).toEqual({
      alg: 'EdDSA',
      kid: 'test-1',
      typ: 'lumora-manifest+jws',
    });
    const digest = Buffer.from(
      await crypto.subtle.digest('SHA-256', new Uint8Array(payload)),
    ).toString('hex');
    const etag = `"${digest}"`;
    expect(first.headers.etag).toBe(etag);

    for (const tag of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      const cached = await get(client, tag);
      expect([tag, cached.status, cached.text]).toEqual([tag, 304, '']);
      expect(cached.headers.etag).toBe(etag);
    }
    expect((await get(client, '"other"')).status).toBe(200);

    await compiler.publish(a.id, screenId, key);
    const second = await get(client, etag);
    expect(second.status).toBe(200);
    expect(second.headers.etag).not.toBe(etag);
    expect(decode(second.text)).toMatchObject({ generation: 2 });
  });

  it('starts empty for a replaced device and continues the counter', async () => {
    const { screenId } = await pair();
    await compiler.publish(a.id, screenId, key);
    const next = await pairScreen(service, a, screenId);
    const client = await next.connect();
    expect(await get(client)).toMatchObject(
      failure(404, 'manifest_not_available'),
    );
    expect(await compiler.publish(a.id, screenId, key)).toEqual({
      bindingId: next.bindingId,
      generation: 2,
    });
    expect(decode((await get(client)).text)).toMatchObject({
      bindingId: next.bindingId,
      generation: 2,
    });
  });

  it('rotates keys with an overlap, and recovers from a compromise', async () => {
    const { screenId, client } = await pair();
    const standby = createManifestKey('test-2');
    const release =
      (...keys: { verificationKey: { kid: string; x: string } }[]) =>
      async (jws: string) => {
        // Like the player, it finds the key only by its ID in the pinned set.
        const { protectedHeader } = await compactVerify(jws, async (header) => {
          const pinned = keys.find(
            ({ verificationKey }) => verificationKey.kid === header.kid,
          );
          if (!pinned) throw new Error('not pinned');
          return importJWK(
            {
              kty: 'OKP',
              crv: 'Ed25519',
              ...pinned.verificationKey,
            },
            'EdDSA',
          );
        });
        return protectedHeader.kid;
      };
    const before = release(key);
    const overlap = release(key, standby);
    const after = release(standby);

    await compiler.publish(a.id, screenId, key);
    const old = await get(client);
    expect(await before(old.text)).toBe('test-1');
    expect(await overlap(old.text)).toBe('test-1');

    // Signing switches once every player has the overlapping release.
    await compiler.publish(a.id, screenId, standby);
    const rotated = await get(client, String(old.headers.etag));
    expect(rotated.status).toBe(200);
    expect(await overlap(rotated.text)).toBe('test-2');
    expect(await after(rotated.text)).toBe('test-2');
    await expect(before(rotated.text)).rejects.toThrow('not pinned');
    // Without the compromised key, everything it signed is refused.
    await expect(after(old.text)).rejects.toThrow('not pinned');
    // The other key cannot sign under this ID.
    const impostor = await compiler.publish(a.id, screenId, {
      ...key,
      kid: 'test-2',
    });
    expect(impostor).not.toBeNull();
    await expect(overlap((await get(client)).text)).rejects.toThrow(
      'signature verification failed',
    );
  });
});

describe('generations', () => {
  const counter = async (screenId: string) => {
    const { rows } = await admin.query<{ generation: string | null }>(
      'SELECT generation FROM screens WHERE id = $1',
      [screenId],
    );
    return Number(rows[0]!.generation ?? 0);
  };

  it('increase by one for each manifest, also under concurrency', async () => {
    const { screenId } = await pair();
    const slots = await Promise.all(
      Array.from({ length: 6 }, () => compiler.publish(a.id, screenId, key)),
    );
    expect(slots.map((slot) => slot?.generation).sort()).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it('are not used up without a device or by a failure', async () => {
    const screenId = await createScreen();
    expect(await compiler.publish(a.id, screenId, key)).toBeNull();
    const device = await pairScreen(service, a, screenId);
    // The organization must match the screen.
    expect(await compiler.publish(b.id, screenId, key)).toBeNull();
    await expect(
      compiler.publish(a.id, screenId, key, () =>
        Promise.reject(new Error('x')),
      ),
    ).rejects.toThrow('x');
    expect(await counter(screenId)).toBe(0);
    expect(await compiler.publish(a.id, screenId, key)).toEqual({
      bindingId: device.bindingId,
      generation: 1,
    });
  });

  it('refuse a manifest for another slot, a past slot or a revoked device', async () => {
    const { screenId, device } = await pair();
    const { signManifest } = await import('@lumora/signing');
    for (const change of [{ generation: 7 }, { bindingId: randomUUID() }]) {
      await expect(
        compiler.publish(a.id, screenId, key, (slot) =>
          signManifest(fixturePayload({ ...slot, ...change }), key),
        ),
      ).rejects.toThrow('does not match');
    }
    await compiler.publish(a.id, screenId, key);
    const job = await compiler.lease(a.id, screenId);
    const store = (generation: number) =>
      withJob(
        compiler.database,
        job,
        (transaction) =>
          transaction.$queryRaw`SELECT app.store_manifest(${a.id}::uuid,
            ${screenId}::uuid, ${device.bindingId}::uuid, ${generation}::bigint, 1,
            'x', sha256('x'), now(), now() + interval '1 hour') AS stored`,
      );
    expect(await store(5)).toEqual([{ stored: false }]);
    await expect(store(1)).rejects.toThrow();

    // A revocation waits for the running compilation, which ends first.
    let revocation: ReturnType<typeof revoke> | undefined;
    const slot = await compiler.publish(a.id, screenId, key, async (next) => {
      revocation = revoke(a.administrator, device.bindingId);
      void revocation.catch(() => {});
      await delay(200);
      return signManifest(fixturePayload(next), key);
    });
    expect(slot?.generation).toBe(2);
    expect((await revocation)?.status).toBe(200);
    expect(await store(2)).toEqual([{ stored: false }]);
    expect(await compiler.publish(a.id, screenId, key)).toBeNull();
    expect(await counter(screenId)).toBe(2);
  });

  it('come only from the leased compile job of the same screen', async () => {
    const { screenId } = await pair();
    const other = await pair();
    const job = await compiler.lease(a.id, screenId);
    const reserve = (organizationId: string, target: string) =>
      withJob(
        compiler.database,
        job,
        (transaction) => transaction.$queryRaw<unknown[]>`
          SELECT * FROM app.reserve_generation(${organizationId}::uuid, ${target}::uuid)`,
      );
    expect(await reserve(a.id, other.screenId)).toEqual([]);
    expect(await reserve(b.id, b.screens[0])).toEqual([]);
    expect(
      await compiler.database.$queryRaw`
        SELECT * FROM app.reserve_generation(${a.id}::uuid, ${screenId}::uuid)`,
    ).toEqual([]);
    await admin.query(`UPDATE jobs SET kind = 'asset.clean' WHERE id = $1`, [
      job.id,
    ]);
    expect(await reserve(a.id, screenId)).toEqual([]);
    expect(await counter(screenId)).toBe(0);
  });

  it('exceed what a player accepted before a restore', async () => {
    const { screenId, client } = await pair();
    await compiler.publish(a.id, screenId, key);
    // A restore to a backup that is older than generations 2 to 4.
    for (let index = 0; index < 3; index += 1) {
      await compiler.publish(a.id, screenId, key);
    }
    const accepted = 4;
    await admin.query(
      'DELETE FROM manifests WHERE screen_id = $1 AND generation > 1',
      [screenId],
    );
    await admin.query('UPDATE screens SET generation = 1 WHERE id = $1', [
      screenId,
    ]);

    const report = () =>
      client.expect('POST', '/device/heartbeat', {
        body: heartbeat({ highestAcceptedGeneration: accepted }),
      });
    const alerts = () =>
      service.logs
        .map((line) => JSON.parse(line) as { alert?: Record<string, unknown> })
        .flatMap(({ alert }) => (alert?.screenId === screenId ? [alert] : []));
    await report();
    expect(alerts()).toMatchObject([
      {
        code: 'generation_behind',
        organizationId: a.id,
        issuedGeneration: 1,
        highestAcceptedGeneration: accepted,
      },
    ]);
    // The number of the device is never adopted.
    expect(await counter(screenId)).toBe(1);
    const health = async () =>
      (
        (await operator.expect('GET', '/operator/devices?limit=100'))
          .items as unknown as { screenId: string; generationBehind: boolean }[]
      ).find((item) => item.screenId === screenId);
    expect(await health()).toMatchObject({ generationBehind: true });

    expect(await advanceGenerations(service.database.ownerUrl, screenId)).toBe(
      1,
    );
    expect(await counter(screenId)).toBe(1_000_001);
    await report();
    expect(alerts()).toHaveLength(1);
    expect(await health()).toMatchObject({ generationBehind: false });
    const slot = await compiler.publish(a.id, screenId, key);
    expect(slot?.generation).toBe(1_000_002);
    expect(slot!.generation).toBeGreaterThan(accepted);
    const answer = await client.request('GET', '/device/manifest');
    expect(decode(answer.text)).toMatchObject({ generation: 1_000_002 });
  });

  it('advance for every screen or a known one', async () => {
    const before = await counter(b.screens[0]);
    const { rowCount } = await admin.query('SELECT FROM screens');
    expect(await advanceGenerations(service.database.ownerUrl)).toBe(rowCount);
    expect(await counter(b.screens[0])).toBe(before + 1_000_000);
    await expect(
      advanceGenerations(service.database.ownerUrl, unknownId),
    ).rejects.toThrow('No such screen');
  });
});

describe('heartbeat', () => {
  it('returns a receipt and server time, and records the contact', async () => {
    const { screenId, device, client } = await pair();
    await compiler.publish(a.id, screenId, key);
    const activatedAt = new Date().toISOString();
    const before = await a.administrator.expect('GET', `/screens/${screenId}`);
    expect(before).toMatchObject({ lastContactAt: null });
    const send = (change: object) =>
      client.expect('POST', '/device/heartbeat', { body: heartbeat(change) });
    const receipt = (await send({
      active: { generation: 1, activatedAt },
      highestAcceptedGeneration: 1,
    })) as unknown as { id: string; serverTime: string };
    expect(Object.keys(receipt)).toEqual(['id', 'serverTime']);
    expect(Math.abs(Date.parse(receipt.serverTime) - Date.now())).toBeLessThan(
      5_000,
    );
    const after = await a.administrator.expect('GET', `/screens/${screenId}`);
    expect(after).toMatchObject({
      lastContactAt: expect.any(String) as string,
      version: before.version,
    });

    // The first report of an activation stays.
    await send({ active: { generation: 1, activatedAt: null } });
    const { rows } = await admin.query(
      'SELECT activated_at FROM manifests WHERE binding_id = $1',
      [device.bindingId],
    );
    expect(rows).toEqual([{ activated_at: new Date(activatedAt) }]);
  });

  it('marks reporting incomplete when the player lost events', async () => {
    const { screenId, device, client } = await pair();
    await confirmEarlier(device);
    const start = Date.now() - 7_200_000;
    const at = (minutes: number) =>
      new Date(start + minutes * 60_000).toISOString();
    const send = (count: number, from: number, to: number) =>
      client.expect('POST', '/device/heartbeat', {
        body: heartbeat({
          events: {
            queued: 1,
            lost: { count, from: at(from), to: at(to) },
            gaps: [],
          },
        }),
      });
    await send(3, 10, 20);
    await send(5, 10, 40);
    await send(3, 10, 20);
    expect(await gaps(screenId)).toEqual([
      {
        reason: 'events_lost',
        starts_at: new Date(at(10)),
        ends_at: new Date(at(40)),
        lost_events: 5,
      },
    ]);
  });

  it('keeps each time without a record as a separate gap', async () => {
    const { screenId, device, client } = await pair();
    const confirmedAt = await confirmEarlier(device);
    const start = Date.now() - 7_200_000;
    const at = (minutes: number) =>
      new Date(start + minutes * 60_000).toISOString();
    const send = (...gaps: object[]) =>
      client.expect('POST', '/device/heartbeat', {
        body: heartbeat({ events: { queued: 0, lost: null, gaps } }),
      });
    const night = { from: at(10), to: at(20), reason: 'stopped' };
    await send({ from: null, to: at(5), reason: 'no-saved-time' }, night);
    // The player did not receive the answer.
    await send(night, { from: at(50), to: at(60), reason: null });
    await send();
    const row = (starts_at: Date, to: number) => ({
      reason: 'not_recorded',
      starts_at,
      ends_at: new Date(at(to)),
      lost_events: null,
    });
    expect(await gaps(screenId)).toEqual([
      row(confirmedAt, 5),
      row(new Date(at(10)), 20),
      row(new Date(at(50)), 60),
    ]);
  });

  it('extends a time without a record to what is certain', async () => {
    const { screenId, device, client } = await pair();
    const confirmedAt = await confirmEarlier(device);
    const { body } = await client.request('POST', '/device/heartbeat', {
      body: heartbeat({
        events: {
          queued: 0,
          lost: null,
          gaps: [
            {
              from: '1970-01-02T00:00:00Z',
              to: '2099-01-01T00:00:00Z',
              reason: null,
            },
          ],
        },
      }),
    });
    const [gap, ...others] = await gaps(screenId);
    expect(others).toEqual([]);
    expect(gap?.starts_at).toEqual(confirmedAt);
    const { serverTime } = body as unknown as { serverTime: string };
    expect(
      Math.abs(gap!.ends_at.getTime() - Date.parse(serverTime)),
    ).toBeLessThan(1_000);
  });

  it('raises an alert for a clock difference above 60 seconds', async () => {
    const { device, client } = await pair();
    const alerts = () =>
      service.logs.filter(
        (line) =>
          line.includes('clock_difference') && line.includes(device.bindingId),
      );
    const send = (differenceMs: number) =>
      client.expect('POST', '/device/heartbeat', {
        body: heartbeat({
          sentAt: new Date(Date.now() + differenceMs).toISOString(),
        }),
      });
    await send(-50_000);
    expect(alerts()).toHaveLength(0);
    await send(-70_000);
    await send(70_000);
    expect(alerts()).toHaveLength(2);
  });

  it.each([
    ['an unknown field', { notice: 'text' }, 'notice', 'unknown_field'],
    [
      'an empty gap',
      {
        events: {
          queued: 0,
          lost: null,
          gaps: [
            {
              from: '2027-01-01T00:00:00Z',
              to: '2027-01-01T00:00:00Z',
              reason: null,
            },
          ],
        },
      },
      'events.gaps.0.to',
      'invalid_value',
    ],
    [
      'a message as an error',
      { errors: ['Water is off'] },
      'errors.0',
      'invalid_value',
    ],
    ['no schema', { supportedSchemas: [] }, 'supportedSchemas', 'too_short'],
    [
      'a time without an offset',
      { sentAt: '2027-01-01T00:00:00' },
      'sentAt',
      'invalid_value',
    ],
    ['generation 0', { stagedGeneration: 0 }, 'stagedGeneration', 'too_short'],
    [
      'a fraction',
      { highestAcceptedGeneration: 1.5 },
      'highestAcceptedGeneration',
      'invalid_value',
    ],
  ])('refuses %s', async (_, change, path, code) => {
    const { client } = shared;
    expect(
      await client.request('POST', '/device/heartbeat', {
        body: heartbeat(change),
      }),
    ).toMatchObject({ status: 422, body: { fieldErrors: [{ path, code }] } });
  });

  let shared: Awaited<ReturnType<typeof pair>>;
  beforeAll(async () => {
    shared = await pair();
  });
});

describe('playback events', () => {
  const upload = (client: Client, events: unknown) =>
    client.request('POST', '/device/events', { body: { events } });
  const stored = async (bindingId: string) => {
    const { rows } = await admin.query<{ id: string; outcome: string }>(
      'SELECT id, outcome FROM playback_events WHERE binding_id = $1',
      [bindingId],
    );
    return rows;
  };

  it('are stored once, however often they arrive', async () => {
    const { device, client } = await pair();
    const events = Array.from({ length: 100 }, () =>
      playbackEvent(device.bindingId),
    );
    const ids = events.map(({ id }) => id);
    const answers = await Promise.all([
      upload(client, events),
      upload(client, [...events].reverse()),
    ]);
    answers.push(await upload(client, events));
    for (const { status, body } of answers) {
      const { acknowledged, errors } = body as unknown as {
        acknowledged: string[];
        errors: unknown[];
      };
      expect(status).toBe(200);
      expect([...acknowledged].sort()).toEqual([...ids].sort());
      expect(errors).toEqual([]);
    }
    expect(await stored(device.bindingId)).toHaveLength(100);
  });

  it('keep the first report of a play', async () => {
    const { device, client } = await pair();
    const event = playbackEvent(device.bindingId, { outcome: 'interrupted' });
    // The same play twice in one batch, and again later.
    const changed = { ...event, outcome: 'completed' };
    expect((await upload(client, [event, changed])).body).toEqual({
      acknowledged: [event.id],
      errors: [],
    });
    expect((await upload(client, [changed])).body).toEqual({
      acknowledged: [event.id],
      errors: [],
    });
    expect(await stored(device.bindingId)).toEqual([
      { id: event.id, outcome: 'interrupted' },
    ]);
  });

  it('do not collide with the same ID from another device', async () => {
    const id = randomUUID();
    for (const tenant of [a, b]) {
      const { device, client } = await pair(tenant);
      await upload(client, [playbackEvent(device.bindingId, { id })]);
      expect(await stored(device.bindingId)).toHaveLength(1);
    }
  });

  it('come in batches of 1 to 100', async () => {
    const { device, client } = await pair();
    const events = Array.from({ length: 101 }, () =>
      playbackEvent(device.bindingId),
    );
    expect(await upload(client, events)).toMatchObject({
      status: 422,
      body: { fieldErrors: [{ path: 'events', code: 'too_long' }] },
    });
    expect(await upload(client, [])).toMatchObject({
      status: 422,
      body: { fieldErrors: [{ path: 'events', code: 'too_short' }] },
    });
    expect(await stored(device.bindingId)).toEqual([]);
  });

  it('report the errors of single items and store the others', async () => {
    const { device, client } = await pair();
    const event = (change?: object) => playbackEvent(device.bindingId, change);
    const good = event();
    const long = event({ playedMs: 30_001 });
    const { status, body } = await upload(client, [
      long,
      good,
      event({ id: 'x', outcome: 'seen' }),
      null,
      event({ startedAt: '2027-01-01T00:00:00', title: 'Water service' }),
    ]);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      acknowledged: [good.id],
      errors: [
        {
          index: 0,
          id: long.id,
          fieldErrors: [{ path: 'playedMs', code: 'too_long' }],
        },
        {
          index: 2,
          id: null,
          fieldErrors: [
            { path: 'id', code: 'invalid_value' },
            { path: 'outcome', code: 'invalid_value' },
          ],
        },
        { index: 3, id: null, fieldErrors: [{ path: '' }] },
        {
          index: 4,
          fieldErrors: [
            { path: 'startedAt', code: 'invalid_value' },
            { path: 'title', code: 'unknown_field' },
          ],
        },
      ],
    });
    expect(await stored(device.bindingId)).toHaveLength(1);
  });
});

describe('secrets', () => {
  it('never enter the log', async () => {
    const screenId = await createScreen();
    const code = await createCode(a, screenId);
    const device = new TestDevice(service);
    await device.claim(code);
    await confirm(a, device);
    const challenge = await device.challenge();
    const signature = device.sign(challenge);
    const { body } = await device.redeem(challenge, signature);
    const { accessToken } = body as unknown as { accessToken: string };
    const client = new Client(service.app, accessToken);
    await compiler.publish(a.id, screenId, key);
    const { text: jws } = await client.request('GET', '/device/manifest');
    await expectAll(client, device.bindingId, { status: 200 });

    const log = service.logs.join('');
    expect(log).toContain('device claimed');
    for (const secret of [
      code,
      challenge.nonce,
      signature,
      accessToken,
      device.publicKey.toString('base64url'),
      device.address,
      jws.split('.')[1]!,
      key.pem.split('\n')[1]!,
      'Water service',
      'Private ',
      'Bearer',
    ]) {
      expect(log).not.toContain(secret);
    }
  });

  it('are stored as hashes only', async () => {
    const device = await claimScreen(service, a, await createScreen());
    await confirm(a, device);
    const code = await createCode(a, await createScreen());
    const challenge = await device.challenge();
    const client = await device.connect();
    for (const table of ['pairings', 'device_challenges', 'device_tokens']) {
      const { rows } = await admin.query<{ row: string }>(
        `SELECT t::text AS row FROM ${table} t`,
      );
      expect(rows).not.toEqual([]);
      const text = rows.map(({ row }) => row).join('');
      for (const secret of [code, challenge.nonce, client.token]) {
        expect(text).not.toContain(secret);
        expect(text).not.toContain(Buffer.from(secret).toString('hex'));
        expect(text).not.toContain(
          Buffer.from(secret, 'base64url').toString('hex'),
        );
      }
    }
  });
});
