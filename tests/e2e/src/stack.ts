import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { addOperator } from '@lumora/db/deploy';
import { createTestDatabase, type TestDatabase } from '@lumora/db/testing';
import {
  localManifestKey,
  type ManifestVerificationKey,
} from '@lumora/signing';
import { createTestIssuer } from '../../../deploy/dev/issuer/issuer.ts';

/** The storage of deploy/dev accepts uploads from this origin. */
export const CONSOLE_URL = 'http://localhost:5174';
export const AUDIENCE = 'lumora-api-e2e';
export const CLIENT_ID = 'lumora-console-e2e';

/** Everyone who can sign in. Each test uses its own organization. */
export const SUBJECTS = [
  'operator',
  ...[
    ...['onboarding', 'access', 'other', 'campaign', 'keyboard', 'language'],
    ...['pages', 'session', 'time'],
    ...['matrix-pt-BR', 'matrix-en', 'matrix-es', 'matrix-fr'],
  ].flatMap((name) => [`${name}-administrator`, `${name}-editor`]),
];

/** What the tests need to know. Passed through the environment. */
export interface StackInfo {
  apiUrl: string;
  issuer: string;
  manifestKey: ManifestVerificationKey;
}

const root = path.resolve(import.meta.dirname, '../../..');

/**
 * The real API, worker and console with their own database. Only the identity
 * provider is the test issuer.
 */
export class Stack {
  readonly #processes: ChildProcess[] = [];
  readonly #cleanups: (() => Promise<unknown>)[] = [];

  async start(): Promise<StackInfo> {
    const database = await createTestDatabase();
    this.#cleanups.push(database.drop);

    const issuer = await this.#startIssuer();
    await addOperator(database.ownerUrl, { issuer, subject: 'operator' });

    const keys = await mkdtemp(path.join(tmpdir(), 'lumora-e2e-'));
    this.#cleanups.push(() => rm(keys, { recursive: true }));
    const pem = generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString();
    const keyFile = path.join(keys, 'manifest.pem');
    await writeFile(keyFile, pem, { mode: 0o600 });

    const apiUrl = await this.#startServices(database, issuer, keyFile);
    const { verificationKey } = localManifestKey('e2e', pem);
    return { apiUrl, issuer, manifestKey: verificationKey };
  }

  async stop(): Promise<void> {
    await Promise.all(
      this.#processes.map(async (child) => {
        if (child.exitCode !== null) return;
        const exit = once(child, 'exit');
        child.kill();
        await exit;
      }),
    );
    for (const clean of this.#cleanups.reverse()) await clean();
  }

  async #startIssuer(): Promise<string> {
    const port = await freePort();
    const issuer = `http://localhost:${port}`;
    const { server } = createTestIssuer({
      issuer,
      audience: AUDIENCE,
      clientId: CLIENT_ID,
      redirectUris: [`${CONSOLE_URL}/callback`],
      subjects: SUBJECTS,
    });
    server.listen(port, 'localhost');
    await once(server, 'listening');
    this.#cleanups.push(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });
    return issuer;
  }

  async #startServices(
    { apiUrl: apiDatabase, workerUrl }: TestDatabase,
    issuer: string,
    keyFile: string,
  ): Promise<string> {
    // The storage of deploy/dev, or another one with the same credentials.
    const endpoint =
      process.env.LUMORA_TEST_STORAGE_ENDPOINT ?? 'http://localhost:59000';
    const storage = {
      STORAGE_ENDPOINT: endpoint,
      STORAGE_BUCKET: 'lumora-development',
      STORAGE_ACCESS_KEY_ID: 'lumora-development',
      STORAGE_SECRET_ACCESS_KEY: 'lumora-development',
    };
    const port = String(await freePort());
    const apiUrl = `http://127.0.0.1:${port}`;
    this.#run('apps/api/dist/main.js', {
      ...storage,
      PORT: port,
      DATABASE_URL: apiDatabase,
      OIDC_ISSUER: issuer,
      OIDC_AUDIENCE: AUDIENCE,
      OIDC_MFA_ACR_VALUES: 'mfa',
      CONSOLE_URL,
      // Every simulated device has the same address.
      RATE_LIMIT_CLAIMS: '1000',
    });
    this.#run('apps/worker/dist/main.js', {
      ...storage,
      DATABASE_URL: workerUrl,
      MANIFEST_KEY_ID: 'e2e',
      MANIFEST_SIGNING_KEY_FILE: keyFile,
    });
    this.#run('apps/console/server/main.ts', {
      PORT: new URL(CONSOLE_URL).port,
      OIDC_ISSUER: issuer,
      OIDC_CLIENT_ID: CLIENT_ID,
      OIDC_SCOPE: 'openid offline_access',
      OIDC_MFA_ACR_VALUES: 'mfa',
      STORAGE_ENDPOINT: endpoint,
      API_PROXY_URL: apiUrl,
    });
    await Promise.all(
      [apiUrl, CONSOLE_URL].map((url) => this.#waitFor(`${url}/healthz`)),
    );
    return apiUrl;
  }

  #run(script: string, variables: Record<string, string>): void {
    const child = spawn(process.execPath, [script], {
      cwd: root,
      env: { PATH: process.env.PATH, LUMORA_ENV: 'development', ...variables },
      stdio: ['ignore', process.env.E2E_LOGS ? 'inherit' : 'ignore', 'inherit'],
    });
    this.#processes.push(child);
  }

  async #waitFor(url: string): Promise<void> {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const ended = this.#processes.find(({ exitCode }) => exitCode !== null);
      if (ended) throw new Error(`${ended.spawnargs.join(' ')} ended`);
      const isReady = await fetch(url).then(
        ({ ok }) => ok,
        () => false,
      );
      if (isReady) return;
      await delay(100);
    }
    throw new Error(`${url} did not start`);
  }
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
