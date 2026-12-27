import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import settings from './issuer/settings.json' with { type: 'json' };

export const issuer = settings.issuer;
export const apiUrl = 'http://127.0.0.1:58080';
export const ownerUrl =
  'postgresql://lumora_owner:lumora-development@127.0.0.1:55432/lumora';
export const adminUrl = 'postgresql://postgres:postgres@127.0.0.1:55432/lumora';

/** Holds the manifest key that `pnpm dev:up` creates. */
export const keysDirectory = path.join(import.meta.dirname, 'keys');

const root = path.resolve(import.meta.dirname, '../..');
export const run = promisify(execFile);

const isRunning = () =>
  fetch(`${apiUrl}/healthz`).then(
    ({ ok }) => ok,
    () => false,
  );

/** Runs `work` against the development API, and starts it if necessary. */
export async function withApi(work: () => Promise<void>): Promise<void> {
  if (await isRunning()) return work();
  await run('pnpm', ['--filter', '@lumora/api', 'build'], { cwd: root });
  const api = spawn(
    process.execPath,
    ['--env-file=deploy/dev/api.env', 'apps/api/dist/main.js'],
    { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const exit = once(api, 'exit');
  try {
    for (let attempt = 0; !(await isRunning()); attempt += 1) {
      if (api.exitCode !== null || attempt === 100) {
        throw new Error('The API did not start');
      }
      await delay(100);
    }
    await work();
  } finally {
    api.kill();
    await exit;
  }
}

/** Runs `work` while a built worker processes uploads and compiles schedules. */
export async function withWorker(work: () => Promise<void>): Promise<void> {
  await run('pnpm', ['--filter', '@lumora/worker', 'build'], { cwd: root });
  const worker = spawn(
    process.execPath,
    ['--env-file=deploy/dev/worker.env', 'apps/worker/dist/main.js'],
    { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const exit = once(worker, 'exit');
  try {
    await Promise.race([
      work(),
      exit.then(() => {
        throw new Error('The worker ended');
      }),
    ]);
  } finally {
    worker.kill();
    await exit;
  }
}

/** Signs in through the authorization code flow with PKCE, like the console. */
export async function signIn(subject: string, mfa: boolean): Promise<string> {
  const verifier = randomBytes(32).toString('base64url');
  const redirectUri = settings.redirectUris[0] ?? '';
  const authorize = new URL('/authorize', issuer);
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: settings.clientId,
    redirect_uri: redirectUri,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  const answer = await fetch(authorize, {
    method: 'POST',
    redirect: 'manual',
    body: new URLSearchParams({ subject, ...(mfa && { mfa: 'on' }) }),
  });
  const code = new URL(answer.headers.get('location') ?? '').searchParams.get(
    'code',
  );
  const response = await fetch(new URL('/token', issuer), {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: settings.clientId,
      redirect_uri: redirectUri,
      code: code ?? '',
      code_verifier: verifier,
    }),
  });
  const body = (await response.json()) as { access_token?: string };
  if (!body.access_token) throw new Error(`Cannot sign in as ${subject}`);
  return body.access_token;
}

export interface Reply {
  status: number;
  body: unknown;
}

export async function call(
  token: string,
  method: string,
  route: string,
  body?: object,
  organizationId?: string,
  headers: Record<string, string> = {},
): Promise<Reply> {
  const response = await fetch(`${apiUrl}/v1${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body && { 'Content-Type': 'application/json' }),
      ...(organizationId && { 'X-Organization-Id': organizationId }),
      ...headers,
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text === '' ? undefined : (JSON.parse(text) as unknown),
  };
}

/** Like `call`, but a failure ends the script. */
export async function expectSuccess<Body>(
  ...request: Parameters<typeof call>
): Promise<Body> {
  const { status, body } = await call(...request);
  if (status >= 300) {
    const [, method, route] = request;
    throw new Error(`${method} ${route}: ${status} ${JSON.stringify(body)}`);
  }
  return body as Body;
}
