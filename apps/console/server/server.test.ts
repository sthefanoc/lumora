import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';
import { createConsoleServer } from './server.ts';

const production = {
  LUMORA_ENV: 'production',
  OIDC_ISSUER: 'https://identity.lumora.dev/realm',
  OIDC_CLIENT_ID: 'console',
  STORAGE_ENDPOINT: 'https://storage.lumora.dev',
};
const development = {
  LUMORA_ENV: 'development',
  OIDC_ISSUER: 'http://localhost:59080',
  OIDC_CLIENT_ID: 'console',
  STORAGE_ENDPOINT: 'http://localhost:59000',
};

describe('loadConfig', () => {
  it('accepts production and development', () => {
    expect(
      loadConfig({ ...production, OIDC_ORIGINS: 'https://token.lumora.dev' }),
    ).toMatchObject({
      host: '0.0.0.0',
      port: 8080,
      identityOrigins: [
        'https://identity.lumora.dev',
        'https://token.lumora.dev',
      ],
      apiProxyUrl: null,
    });
    expect(loadConfig(development).host).toBe('127.0.0.1');
  });

  it.each([
    ['OIDC_ISSUER', { ...production, OIDC_ISSUER: 'http://identity.dev' }],
    ['OIDC_ISSUER', { ...production, OIDC_ISSUER: 'https://localhost' }],
    ['OIDC_ISSUER', { ...production, OIDC_ISSUER: 'identity' }],
    ['OIDC_CLIENT_ID', { ...production, OIDC_CLIENT_ID: '' }],
    ['OIDC_ORIGINS', { ...production, OIDC_ORIGINS: '*' }],
    ['OIDC_ORIGINS', { ...production, OIDC_ORIGINS: 'https://a.dev/path' }],
    [
      'STORAGE_ENDPOINT',
      { ...production, STORAGE_ENDPOINT: 'https://10.0.0.1' },
    ],
    ['STORAGE_ENDPOINT', { ...production, STORAGE_ENDPOINT: 'https://a.dev;' }],
    ['OIDC_ISSUER', { ...production, OIDC_ISSUER: 'https://a.dev;x.dev/' }],
    ['API_PROXY_URL', { ...production, API_PROXY_URL: 'https://api.dev' }],
    ['HOST', { ...development, HOST: '0.0.0.0' }],
    ['OIDC_ISSUER', { ...development, OIDC_ISSUER: 'https://identity.dev' }],
    ['LUMORA_ENV', { ...production, LUMORA_ENV: undefined }],
  ])('refuses a wrong %s without its value', (name, env) => {
    const problem = new RegExp(
      `^Invalid configuration\\n${name}(\\.0)?: .+$`,
      'm',
    );
    expect(() => loadConfig(env)).toThrow(problem);
    const value = (env as Record<string, string | undefined>)[name];
    // One character is part of any message.
    if (value && value.length > 1) {
      expect(() => loadConfig(env)).not.toThrow(value);
    }
  });
});

describe('createConsoleServer', () => {
  let directory: string;
  let origin: string;
  let close: () => void;

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'lumora-console-'));
    await mkdir(path.join(directory, 'assets'));
    await writeFile(path.join(directory, 'index.html'), 'the page');
    await writeFile(path.join(directory, 'assets/app-1.js'), 'code');
    const server = await createConsoleServer(loadConfig(production), directory);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(async () => {
    close();
    await rm(directory, { recursive: true });
  });

  it('allows only its own code and the configured origins', async () => {
    const { headers } = await fetch(origin);
    expect(headers.get('content-security-policy')).toBe(
      [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "font-src 'self'",
        "img-src 'self' https://storage.lumora.dev",
        'media-src https://storage.lumora.dev',
        "connect-src 'self' https://identity.lumora.dev https://storage.lumora.dev",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join('; '),
    );
    expect(headers.get('referrer-policy')).toBe('no-referrer');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
  });

  it.each([
    ['/', 200, 'the page', 'no-store'],
    ['/organizations/1/members', 200, 'the page', 'no-store'],
    ['/index.html', 404, '', 'no-store'],
    ['/assets/app-1.js', 200, 'code', 'public, max-age=31536000, immutable'],
    ['/assets/app-0.js', 404, '', 'no-store'],
    ['/..%2fpackage.json', 404, '', 'no-store'],
    // Without a reverse proxy a request to the API must not get the page.
    ['/v1/me', 404, '', 'no-store'],
    ['/healthz', 200, 'ok', 'no-store'],
  ])('answers %s with %d', async (address, status, body, cache) => {
    const answer = await fetch(`${origin}${address}`);
    expect(answer.status).toBe(status);
    expect(await answer.text()).toBe(body);
    expect(answer.headers.get('cache-control')).toBe(cache);
    expect(answer.headers.has('content-security-policy')).toBe(true);
  });

  it('gives the page its configuration and refuses to write', async () => {
    expect(await (await fetch(`${origin}/config.json`)).json()).toEqual({
      issuer: production.OIDC_ISSUER,
      clientId: 'console',
      scope: 'openid',
      mfaAcrValues: [],
    });
    expect((await fetch(origin, { method: 'POST' })).status).toBe(405);
  });
});
