import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { createDatabase, type PrismaClient } from '@lumora/db';
import { addOperator } from '@lumora/db/deploy';
import { createTestDatabase, type TestDatabase } from '@lumora/db/testing';
import { testStorageConfig } from '@lumora/storage/testing';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  createTestIssuer,
  type TestIssuer,
} from '../../../deploy/dev/issuer/issuer.ts';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

/** The fields that tests read. Which ones exist depends on the route. */
interface Fields {
  id: string;
  version: number;
  requestId: string;
  consoleLanguage: string;
  memberships: unknown;
  operator: unknown;
  status: string;
  invitationLink: string;
  invitationExpiresAt: string;
  administratorInvitation: { link: string; membershipId: string };
  action: string;
  targetId: string;
  occurredAt: string;
}

export interface Body extends Fields {
  items: Fields[];
  nextCursor: string | null;
}

export interface Answer {
  status: number;
  body: Body;
  text: string;
  headers: Record<string, unknown>;
}

export interface RequestOptions {
  body?: unknown;
  /** Sent as X-Organization-Id. */
  organization?: string;
  headers?: Record<string, string>;
  /** Source address of the connection. */
  address?: string;
}

/** A person with the token that their requests use. */
export class Client {
  readonly #app: NestFastifyApplication;
  readonly token: string;

  constructor(app: NestFastifyApplication, token: string) {
    this.#app = app;
    this.token = token;
  }

  async request(
    method: string,
    route: string,
    { body, organization, headers, address }: RequestOptions = {},
  ): Promise<Answer> {
    const response = await this.#app.inject({
      method: method as 'GET',
      url: `/v1${route}`,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(organization && { 'x-organization-id': organization }),
        ...headers,
      },
      ...(body !== undefined && { payload: body as object }),
      ...(address !== undefined && { remoteAddress: address }),
    });
    const isJson = String(response.headers['content-type']).includes('json');
    return {
      status: response.statusCode,
      body: (isJson ? response.json() : {}) as Body,
      text: response.body,
      headers: response.headers,
    };
  }

  /** Fails unless the request succeeds. Returns the body. */
  async expect(...request: Parameters<Client['request']>): Promise<Body> {
    const { status, body, text } = await this.request(...request);
    if (status >= 300) {
      throw new Error(`${request[0]} ${request[1]}: ${status} ${text}`);
    }
    return body;
  }
}

export interface Tenant {
  id: string;
  administrator: Client;
  editor: Client;
  administratorMembershipId: string;
  editorMembershipId: string;
  /** The editor is assigned to the first venue only. */
  venues: [string, string];
  screens: [string, string];
  groups: [string, string];
}

/** The API with a real database and a real token issuer. */
export class TestService {
  readonly app: NestFastifyApplication;
  readonly database: TestDatabase;
  readonly issuer: TestIssuer;
  readonly issuerUrl: string;
  readonly logs: string[];
  /** The pool of the API, as the runtime role. */
  readonly connection: PrismaClient;

  private constructor(fields: {
    app: NestFastifyApplication;
    database: TestDatabase;
    issuer: TestIssuer;
    issuerUrl: string;
    logs: string[];
    connection: PrismaClient;
  }) {
    this.app = fields.app;
    this.database = fields.database;
    this.issuer = fields.issuer;
    this.issuerUrl = fields.issuerUrl;
    this.logs = fields.logs;
    this.connection = fields.connection;
  }

  static async start(
    environment: NodeJS.ProcessEnv = {},
  ): Promise<TestService> {
    const issuerUrl = `http://127.0.0.1:${await freePort()}`;
    const issuer = createTestIssuer({
      issuer: issuerUrl,
      audience: 'lumora-api',
      clientId: 'lumora-console',
      redirectUris: [],
      subjects: [],
    });
    issuer.server.listen(Number(new URL(issuerUrl).port), '127.0.0.1');
    await once(issuer.server, 'listening');

    const database = await createTestDatabase();
    const config = loadConfig({
      LUMORA_ENV: 'development',
      DATABASE_URL: database.apiUrl,
      OIDC_ISSUER: issuerUrl,
      OIDC_AUDIENCE: 'lumora-api',
      OIDC_MFA_ACR_VALUES: 'mfa',
      CONSOLE_URL: 'http://localhost:5173',
      STORAGE_ENDPOINT: testStorageConfig.endpoint,
      STORAGE_BUCKET: testStorageConfig.bucket,
      STORAGE_ACCESS_KEY_ID: testStorageConfig.accessKeyId,
      STORAGE_SECRET_ACCESS_KEY: testStorageConfig.secretAccessKey,
      // Tests fail to sign in more often than the default allows. The tests of
      // the limits use the defaults.
      RATE_LIMIT_FAILED_SIGN_INS: '1000',
      PENDING_UPLOAD_LIMIT: '1000',
      ...environment,
    });
    const connection = createDatabase({
      role: 'lumora_api',
      url: config.databaseUrl,
    });
    const logs: string[] = [];
    const app = await createApp(config, connection, {
      write: (line) => logs.push(line),
    });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return new TestService({
      app,
      database,
      issuer,
      issuerUrl,
      logs,
      connection,
    });
  }

  async stop(): Promise<void> {
    await this.app.close();
    await this.connection.$disconnect();
    this.issuer.server.close();
    await this.database.drop();
  }

  client(subject: string, { mfa = true } = {}): Client {
    const claims = this.issuer.accessClaims(subject, mfa);
    return new Client(this.app, this.issuer.signToken(claims));
  }

  /** Adds an operator through the deployment command. */
  addOperator(subject: string): Promise<string> {
    return addOperator(this.database.ownerUrl, {
      issuer: this.issuerUrl,
      subject,
    });
  }

  /** Creates an organization through the API. Names are not to be logged. */
  async createTenant(operator: Client, name: string): Promise<Tenant> {
    const administrator = this.client(`${name}-administrator`);
    const editor = this.client(`${name}-editor`, { mfa: false });
    const organization = await operator.expect('POST', '/organizations', {
      body: { name: `Organization ${name}`, administratorName: 'First Person' },
    });
    await acceptInvitation(
      administrator,
      organization.administratorInvitation.link,
    );

    const venues: string[] = [];
    const screens: string[] = [];
    const groups: string[] = [];
    const create = async (route: string, body: object) => {
      const { id } = await administrator.expect('POST', route, {
        body,
        organization: organization.id,
      });
      return id;
    };
    for (const label of ['First', 'Second']) {
      const venue = await create('/venues', venueBody(`${label} venue`));
      const screen = await create(`/venues/${venue}/screens`, {
        placement: `${label} lobby`,
        orientation: 'portrait',
      });
      const group = await create(`/venues/${venue}/groups`, {
        name: `${label} group`,
        screenIds: [screen],
      });
      venues.push(venue);
      screens.push(screen);
      groups.push(group);
    }
    const membership = await administrator.expect('POST', '/memberships', {
      body: { name: 'Second Person', role: 'editor', venueIds: [venues[0]] },
      organization: organization.id,
    });
    await acceptInvitation(editor, membership.invitationLink);
    return {
      id: organization.id,
      administrator,
      editor,
      administratorMembershipId:
        organization.administratorInvitation.membershipId,
      editorMembershipId: membership.id,
      venues: venues as [string, string],
      screens: screens as [string, string],
      groups: groups as [string, string],
    };
  }
}

export const venueBody = (name: string) => ({
  name,
  timeZone: 'America/Sao_Paulo',
  locale: 'pt-BR',
  hours: [{ day: 1, open: '08:00', close: '22:00' }],
  branding: { name, logoDigest: null },
});

export const invitationToken = (link: string) =>
  new URLSearchParams(new URL(link).hash.slice(1)).get('token') ?? '';

export const acceptInvitation = (person: Client, link: string) =>
  person.expect('POST', '/invitations/accept', {
    body: { token: invitationToken(link) },
  });

export const unknownId = randomUUID();

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
