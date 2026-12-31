import {
  generateKeyPairSync,
  randomUUID,
  sign,
  type KeyObject,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  manifestPayloadSchema,
  MAX_LEASE_MS,
  type Locale,
  type ManifestPayload,
} from '@lumora/contracts';
import {
  createDatabase,
  storeManifest,
  withJob,
  type JobLease,
  type ManifestSlot,
  type PrismaClient,
  type StoredManifest,
} from '@lumora/db';
import type { TestDatabase } from '@lumora/db/testing';
import {
  deviceAuthenticationMessage,
  keyFingerprint,
  localManifestKey,
  rawPublicKey,
  signManifest,
  type ManifestKey,
} from '@lumora/signing';
import pg from 'pg';
import { Client, type Tenant, type TestService } from '../testing.ts';

// A simulated device and a stand-in for the compiler.

export interface Challenge {
  nonce: string;
  expiresAt: string;
}

let addresses = 0;

/** Holds its private key, like a player. Each has its own source address. */
export class TestDevice {
  readonly #service: TestService;
  readonly #privateKey: KeyObject;
  readonly publicKey: Buffer;
  readonly address = `10.1.${(addresses += 1) >> 8}.${addresses & 255}`;
  readonly anonymous: Client;
  bindingId = '';

  constructor(service: TestService) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    this.#service = service;
    this.#privateKey = privateKey;
    this.publicKey = rawPublicKey(publicKey);
    this.anonymous = new Client(service.app, 'none');
  }

  get fingerprint(): string {
    return keyFingerprint(this.publicKey);
  }

  post(route: string, body: unknown) {
    return this.anonymous.request('POST', route, {
      body,
      address: this.address,
    });
  }

  async claim(code: string) {
    const answer = await this.post('/devices/claim', {
      code,
      publicKey: this.publicKey.toString('base64url'),
    });
    if (answer.status === 201) {
      this.bindingId = (answer.body as unknown as Device).bindingId;
    }
    return answer;
  }

  async challenge(bindingId = this.bindingId): Promise<Challenge> {
    const { body } = await this.post('/devices/challenges', { bindingId });
    return body as unknown as Challenge;
  }

  sign(
    { nonce, expiresAt }: Challenge,
    { bindingId = this.bindingId, audience = 'lumora-api' } = {},
  ): string {
    const message = deviceAuthenticationMessage({
      audience,
      bindingId,
      nonce,
      expiresAt,
    });
    return sign(null, message, this.#privateKey).toString('base64url');
  }

  redeem(challenge: Challenge, signature = this.sign(challenge)) {
    return this.post('/devices/tokens', {
      bindingId: this.bindingId,
      nonce: challenge.nonce,
      signature,
    });
  }

  authenticate = async () => this.redeem(await this.challenge());

  /** A client with a new access token. */
  async connect(): Promise<Client> {
    const { status, body, text } = await this.authenticate();
    if (status !== 200) throw new Error(`No token: ${status} ${text}`);
    return new Client(
      this.#service.app,
      (body as unknown as { accessToken: string }).accessToken,
    );
  }
}

interface Device {
  bindingId: string;
}

export async function createCode(
  tenant: Tenant,
  screenId: string,
): Promise<string> {
  const answer = await tenant.administrator.expect(
    'POST',
    `/screens/${screenId}/pairings`,
    { organization: tenant.id },
  );
  return (answer as unknown as { code: string }).code;
}

export const confirm = (tenant: Tenant, device: TestDevice) =>
  tenant.administrator.request(
    'POST',
    `/bindings/${device.bindingId}/confirm`,
    {
      body: { fingerprint: device.fingerprint },
      organization: tenant.id,
    },
  );

/** A device that has claimed a code of the screen. */
export async function claimScreen(
  service: TestService,
  tenant: Tenant,
  screenId: string,
): Promise<TestDevice> {
  const device = new TestDevice(service);
  const answer = await device.claim(await createCode(tenant, screenId));
  if (answer.status !== 201) throw new Error(answer.text);
  return device;
}

/** A confirmed device. */
export async function pairScreen(
  ...target: Parameters<typeof claimScreen>
): Promise<TestDevice> {
  const device = await claimScreen(...target);
  const answer = await confirm(target[1], device);
  if (answer.status !== 200) throw new Error(answer.text);
  return device;
}

export const heartbeat = (change: object = {}) => ({
  sentAt: new Date().toISOString(),
  clock: { trusted: true, source: 'synchronized' },
  softwareVersion: '1.2.3',
  supportedSchemas: [1],
  active: null,
  stagedGeneration: null,
  highestAcceptedGeneration: 0,
  renderer: { lastProgressAt: null },
  disk: { totalBytes: 64_000_000_000, freeBytes: 40_000_000_000 },
  temperatureCelsius: 51.5,
  events: { queued: 0, lost: null },
  errors: [],
  ...change,
});

export const playbackEvent = (bindingId: string, change: object = {}) => ({
  id: randomUUID(),
  bindingId,
  revisionId: randomUUID(),
  startedAt: new Date().toISOString(),
  playedMs: 10_000,
  outcome: 'completed',
  ...change,
});

export function createManifestKey(kid: string) {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  return { ...localManifestKey(kid, pem), pem };
}

/** A contract fixture with a fresh lease for the reserved generation. */
export function fixturePayload(
  slot: ManifestSlot,
  locale: Locale = 'en',
): ManifestPayload {
  const url = import.meta.resolve(`@lumora/contracts/fixtures/${locale}.json`);
  const issuedAt = Date.now();
  return manifestPayloadSchema.parse({
    ...(JSON.parse(readFileSync(new URL(url), 'utf8')) as object),
    ...slot,
    issuedAt: new Date(issuedAt).toISOString(),
    validUntil: new Date(issuedAt + MAX_LEASE_MS).toISOString(),
  });
}

/**
 * Stores manifests with fixed content, under a lease like the worker. Tests of
 * publishing use the real compiler instead.
 */
export class TestCompiler {
  readonly database: PrismaClient;
  readonly #admin: pg.Client;
  readonly #leaseToken = randomUUID();

  private constructor(database: PrismaClient, admin: pg.Client) {
    this.database = database;
    this.#admin = admin;
  }

  static async start({ adminUrl, workerUrl }: TestDatabase) {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    return new TestCompiler(
      createDatabase({ role: 'lumora_worker', url: workerUrl }),
      admin,
    );
  }

  /** Leases the compile job of a screen without waiting until it is due. */
  async lease(organizationId: string, screenId: string): Promise<JobLease> {
    const { rows } = await this.#admin.query<{ id: string }>(
      `INSERT INTO jobs (organization_id, kind, subject_id, lease_token, leased_until)
       VALUES ($1, 'screen.compile', $2, $3, now() + interval '1 hour')
       ON CONFLICT (organization_id, kind, subject_id) DO UPDATE
       SET lease_token = $3, leased_until = now() + interval '1 hour'
       RETURNING id`,
      [organizationId, screenId, this.#leaseToken],
    );
    return { organizationId, id: rows[0]!.id, leaseToken: this.#leaseToken };
  }

  async publish(
    organizationId: string,
    screenId: string,
    key: ManifestKey,
    create: (slot: ManifestSlot) => Promise<StoredManifest> = (slot) =>
      signManifest(fixturePayload(slot), key),
  ): Promise<ManifestSlot | null> {
    const job = await this.lease(organizationId, screenId);
    return withJob(this.database, job, (transaction) =>
      storeManifest(transaction, { organizationId, screenId }, create),
    );
  }

  async stop(): Promise<void> {
    await Promise.all([this.database.$disconnect(), this.#admin.end()]);
  }
}
