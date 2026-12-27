import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

const production = {
  LUMORA_ENV: 'production',
  DATABASE_URL: 'postgresql://api:database-secret@db.lumora.net/lumora',
  OIDC_ISSUER: 'https://identity.lumora.net/realm',
  OIDC_AUDIENCE: 'lumora-api',
  OIDC_MFA_AMR_VALUES: 'otp, hwk',
  CONSOLE_URL: 'https://console.lumora.net/',
  STORAGE_ENDPOINT: 'https://storage.lumora.net/',
  STORAGE_BUCKET: 'lumora-media',
  STORAGE_ACCESS_KEY_ID: 'storage-key-id',
  STORAGE_SECRET_ACCESS_KEY: 'storage-secret',
};
const development = {
  LUMORA_ENV: 'development',
  DATABASE_URL: 'postgresql://api:x@127.0.0.1:5432/lumora',
  OIDC_ISSUER: 'http://localhost:59080',
  OIDC_AUDIENCE: 'lumora-api',
  OIDC_MFA_ACR_VALUES: 'mfa',
  CONSOLE_URL: 'http://localhost:5173',
  STORAGE_ENDPOINT: 'http://localhost:59000',
  STORAGE_BUCKET: 'lumora-media',
  STORAGE_ACCESS_KEY_ID: 'storage-key-id',
  STORAGE_SECRET_ACCESS_KEY: 'storage-secret',
};

describe('loadConfig', () => {
  it('reads a production configuration', () => {
    expect(loadConfig(production)).toEqual({
      environment: 'production',
      host: '0.0.0.0',
      port: 8080,
      databaseUrl: production.DATABASE_URL,
      oidc: {
        issuer: production.OIDC_ISSUER,
        audience: 'lumora-api',
        mfaAcrValues: [],
        mfaAmrValues: ['otp', 'hwk'],
      },
      consoleUrl: 'https://console.lumora.net',
      storage: {
        endpoint: 'https://storage.lumora.net',
        region: 'us-east-1',
        bucket: 'lumora-media',
        accessKeyId: 'storage-key-id',
        secretAccessKey: 'storage-secret',
      },
      pendingUploadLimit: 20,
      trustedProxies: [],
      rateLimits: {
        claims: 10,
        deviceAuthentication: 600,
        deviceTokens: 10,
        eventBatches: 120,
        heartbeats: 10,
        failedSignIns: 30,
      },
    });
  });

  it('reads trusted proxies and rate limits', () => {
    expect(
      loadConfig({
        ...production,
        TRUSTED_PROXIES: '10.0.0.0/8, 2001:db8::1',
        RATE_LIMIT_CLAIMS: '20',
      }),
    ).toMatchObject({
      trustedProxies: ['10.0.0.0/8', '2001:db8::1'],
      rateLimits: { claims: 20 },
    });
  });

  it.each([
    ['TRUSTED_PROXIES', 'proxy.lumora.net'],
    ['TRUSTED_PROXIES', '0.0.0.0/0'],
    ['TRUSTED_PROXIES', '10.0.0.0/33'],
    ['RATE_LIMIT_CLAIMS', '0'],
    ['PENDING_UPLOAD_LIMIT', '0'],
    ['RATE_LIMIT_DEVICE_TOKENS', 'none'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => loadConfig({ ...production, [name]: value })).toThrow(name);
  });

  it('listens on loopback in development', () => {
    expect(loadConfig(development).host).toBe('127.0.0.1');
  });

  describe.each(['staging', 'production'])('%s', (environment) => {
    it.each([
      'http://localhost:59080',
      'https://localhost:59080',
      'https://127.0.0.1',
      'https://[::1]',
      'https://10.0.0.5',
      'https://issuer',
      'https://issuer.localhost',
      'https://issuer.test',
      'https://issuer.test.',
      'http://identity.lumora.net',
      'https://user:secret@identity.lumora.net',
    ])('refuses the issuer %s', (issuer) => {
      expect(() =>
        loadConfig({
          ...production,
          LUMORA_ENV: environment,
          OIDC_ISSUER: issuer,
        }),
      ).toThrow('OIDC_ISSUER');
    });
  });

  it.each([
    ['DATABASE_URL', production.DATABASE_URL],
    ['OIDC_ISSUER', production.OIDC_ISSUER],
    ['CONSOLE_URL', production.CONSOLE_URL],
    ['HOST', '0.0.0.0'],
  ])('development refuses a public %s', (name, value) => {
    expect(() => loadConfig({ ...development, [name]: value })).toThrow(name);
  });

  it.each([
    'LUMORA_ENV',
    'DATABASE_URL',
    'OIDC_ISSUER',
    'OIDC_AUDIENCE',
    'OIDC_MFA_AMR_VALUES',
    'CONSOLE_URL',
  ])('requires %s', (name) => {
    expect(() => loadConfig({ ...production, [name]: undefined })).toThrow(
      'Invalid configuration',
    );
  });

  it('does not repeat values in an error', () => {
    const load = () =>
      loadConfig({ ...production, DATABASE_URL: 'database-secret' });
    expect(load).toThrow('DATABASE_URL');
    expect(load).not.toThrow('database-secret');
  });
});
