import { randomBytes, randomUUID } from 'node:crypto';
import type { ManifestPayload } from '@lumora/contracts';
import { createDatabase, type PrismaClient } from '@lumora/db';
import { compactVerify, importJWK } from 'jose';
import pg from 'pg';
import { compileScreens } from '../../../worker/src/compiler/compiler.ts';
import { runNextJob } from '../../../worker/src/queue.ts';
import {
  createManifestKey,
  heartbeat,
  pairScreen,
  type TestDevice,
} from '../devices/testing.ts';
import type { Answer, Client, Tenant, TestService } from '../testing.ts';

// Helpers for tests of publishing. The compiler is the one of the worker, with
// its database role. Devices are simulated.

const HOUR_MS = 60 * 60 * 1000;
export const inHours = (hours: number, from = Date.now()) =>
  new Date(from + hours * HOUR_MS).toISOString();

export const manifestKey = createManifestKey('test-publishing');

export class Workbench {
  readonly service: TestService;
  /** Superuser. Only moves time, adds processed assets and inspects rows. */
  readonly admin: pg.Client;
  readonly worker: PrismaClient;
  readonly workerLogs: unknown[][] = [];

  private constructor(service: TestService, admin: pg.Client) {
    this.service = service;
    this.admin = admin;
    this.worker = createDatabase({ url: service.database.workerUrl });
  }

  static async start(service: TestService): Promise<Workbench> {
    const admin = new pg.Client({
      connectionString: service.database.adminUrl,
    });
    await admin.connect();
    return new Workbench(service, admin);
  }

  async stop(): Promise<void> {
    await Promise.all([this.admin.end(), this.worker.$disconnect()]);
  }

  /** Runs all due compile jobs. Returns how many there were. */
  async compile(now?: () => Date): Promise<number> {
    // Stored times are rounded to milliseconds, so "now" can be just ahead.
    await this.admin.query(
      `UPDATE jobs SET run_at = run_at - interval '1 second'
       WHERE kind = 'screen.compile' AND run_at <= now() + interval '10 ms'`,
    );
    return this.drain(now);
  }

  /** Like `compile`, for jobs that are due by themselves. */
  async drain(now?: () => Date): Promise<number> {
    let count = 0;
    while (
      await runNextJob(
        {
          database: this.worker,
          handlers: {
            'screen.compile': compileScreens({
              database: this.worker,
              key: manifestKey,
              ...(now && { now }),
            }),
          },
          log: (...entry) => this.workerLogs.push(entry),
        },
        new AbortController().signal,
      )
    ) {
      count += 1;
    }
    return count;
  }

  /** A processed file, as the worker leaves it. Its bytes are not stored. */
  async addAsset(
    organizationId: string,
    change: {
      mimeType?: 'image/png' | 'image/jpeg' | 'video/mp4';
      rightsExpireAt?: string | null;
      state?: 'ready' | 'processing';
      digest?: string;
      byteLength?: number;
      durationMs?: number;
    } = {},
  ): Promise<{ id: string; digest: string }> {
    const digest = change.digest ?? randomBytes(32).toString('hex');
    const id = randomUUID();
    const mimeType = change.mimeType ?? 'image/png';
    const ready = (change.state ?? 'ready') === 'ready';
    await this.admin.query(
      `INSERT INTO assets (organization_id, id, state, source_mime_type,
         source_length, source_digest, rights_expire_at, digest, byte_length,
         mime_type, width, height, duration_ms)
       VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10, $10, $11)`,
      [
        organizationId,
        id,
        ready ? 'ready' : 'processing',
        mimeType,
        digest,
        change.rightsExpireAt ?? null,
        ...(ready
          ? [
              digest,
              change.byteLength ?? 5,
              mimeType,
              100,
              change.durationMs ?? 10_000,
            ]
          : [null, null, null, null, null]),
      ],
    );
    return { id, digest };
  }

  async endRights(assetId: string, at = new Date(Date.now() - 1000)) {
    await this.admin.query(
      'UPDATE assets SET rights_expire_at = $2 WHERE id = $1',
      [assetId, at],
    );
  }

  async createScreen(tenant: Tenant, venue: 0 | 1 = 0): Promise<string> {
    const { id } = await tenant.administrator.expect(
      'POST',
      `/venues/${tenant.venues[venue]}/screens`,
      {
        body: { placement: 'Lobby', orientation: 'portrait' },
        organization: tenant.id,
      },
    );
    return id;
  }

  /** A screen with a confirmed device. */
  async addPlayer(tenant: Tenant, screenId: string): Promise<Player> {
    const device = await pairScreen(this.service, tenant, screenId);
    return new Player(device, await device.connect());
  }
}

/** Reads manifests and reports what a player with this state would report. */
export class Player {
  readonly device: TestDevice;
  readonly client: Client;

  constructor(device: TestDevice, client: Client) {
    this.device = device;
    this.client = client;
  }

  async manifest(): Promise<ManifestPayload> {
    const { status, text } = await this.client.request(
      'GET',
      '/device/manifest',
    );
    if (status !== 200) throw new Error(`No manifest: ${status} ${text}`);
    const { payload } = await compactVerify(
      text,
      await importJWK(
        { kty: 'OKP', crv: 'Ed25519', x: manifestKey.verificationKey.x },
        'EdDSA',
      ),
    );
    return JSON.parse(new TextDecoder().decode(payload)) as ManifestPayload;
  }

  async report(change: object = {}): Promise<void> {
    await this.client.expect('POST', '/device/heartbeat', {
      body: heartbeat(change),
    });
  }

  /** Downloads and activates the latest manifest. */
  async activate(): Promise<ManifestPayload> {
    const manifest = await this.manifest();
    await this.report({
      active: {
        generation: manifest.generation,
        activatedAt: new Date().toISOString(),
      },
      highestAcceptedGeneration: manifest.generation,
    });
    return manifest;
  }
}

export interface Revision {
  id: string;
  number: number;
  title: string;
  startsAt: string;
  endsAt: string;
  approval: { status: string; decidedBy: string | null };
}
export interface Content {
  id: string;
  version: number;
  revision: Revision;
}
export interface Target {
  screenId: string;
  status: string;
  removalStatus: string | null;
  error: string | null;
  lastContactAt: string | null;
  activatedAt: string | null;
  leaseEndsAt: string | null;
}
export interface Publication {
  id: string;
  venueId: string;
  screenIds: string[];
  effectiveEndsAt: string;
  endedAt: string | null;
  endReason: string | null;
  targets: Target[];
}

export const bodyOf = <T>({ body }: Pick<Answer, 'body'>) =>
  body as unknown as T;

/** Requests of one person in one organization. */
export class Author {
  readonly client: Client;
  readonly organization: string;

  constructor(client: Client, organization: string) {
    this.client = client;
    this.organization = organization;
  }

  request(
    method: string,
    route: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Answer> {
    return this.client.request(method, route, {
      ...(body !== undefined && { body }),
      organization: this.organization,
      headers,
    });
  }

  async expect<T>(...request: Parameters<Author['request']>): Promise<T> {
    const answer = await this.request(...request);
    if (answer.status >= 300) {
      throw new Error(
        `${request[0]} ${request[1]}: ${answer.status} ${answer.text}`,
      );
    }
    return bodyOf<T>(answer);
  }

  createNotice(venueId: string, change: object = {}): Promise<Content> {
    return this.expect('POST', '/notices', noticeBody(venueId, change));
  }

  createCampaign(assetId: string, change: object = {}): Promise<Content> {
    return this.expect('POST', '/campaigns', campaignBody(assetId, change));
  }

  decide(
    campaign: Content,
    decision: 'approve' | 'reject' = 'approve',
  ): Promise<Answer> {
    return this.request('POST', `/campaigns/${campaign.id}/${decision}`, {
      revisionId: campaign.revision.id,
    });
  }

  async createApproved(assetId: string, change: object = {}) {
    const campaign = await this.createCampaign(assetId, change);
    const { status, text } = await this.decide(campaign);
    if (status !== 200) throw new Error(text);
    return campaign;
  }

  /** `options` replace the headers and fields of a valid request. */
  tryPublish(
    content: Content,
    screenIds: string[],
    {
      key = randomUUID(),
      version = content.version,
      ...change
    }: { key?: string; version?: number } & Record<string, unknown> = {},
  ): Promise<Answer> {
    return this.request(
      'POST',
      '/publications',
      {
        revisionId: content.revision.id,
        screenIds,
        startsAt: content.revision.startsAt,
        endsAt: content.revision.endsAt,
        ...change,
      },
      { 'if-match': `"${version}"`, 'idempotency-key': key },
    );
  }

  async publish(
    ...request: Parameters<Author['tryPublish']>
  ): Promise<Publication> {
    const answer = await this.tryPublish(...request);
    if (answer.status !== 202) throw new Error(answer.text);
    return bodyOf<Publication>(answer);
  }

  tryWithdraw(
    id: string,
    reason = 'incorrect',
    key: string = randomUUID(),
  ): Promise<Answer> {
    return this.request(
      'POST',
      `/publications/${id}/withdraw`,
      { reason },
      { 'idempotency-key': key },
    );
  }

  read(publicationId: string): Promise<Publication> {
    return this.expect('GET', `/publications/${publicationId}`);
  }

  async target(publicationId: string, screenId: string): Promise<Target> {
    const { targets } = await this.read(publicationId);
    const target = targets.find((entry) => entry.screenId === screenId);
    if (!target) throw new Error('The screen is not a target');
    return target;
  }
}

export const noticeBody = (venueId: string, change: object = {}) => ({
  venueId,
  title: 'Water supply',
  body: 'The supply is interrupted on Monday from 9 to 11.',
  priority: 'normal',
  startsAt: inHours(-1),
  endsAt: inHours(48),
  ...change,
});

export const campaignBody = (assetId: string, change: object = {}) => ({
  name: 'House campaign',
  assetId,
  position: 0,
  startsAt: inHours(-1),
  endsAt: inHours(48),
  ...change,
});
