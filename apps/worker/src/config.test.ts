import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

const development = {
  LUMORA_ENV: 'development',
  DATABASE_URL: 'postgresql://worker:secret@localhost:5432/lumora',
  STORAGE_ENDPOINT: 'http://localhost:59000',
  STORAGE_BUCKET: 'lumora-media',
  STORAGE_ACCESS_KEY_ID: 'key-id',
  STORAGE_SECRET_ACCESS_KEY: 'storage-secret',
  MANIFEST_KEY_ID: 'manifest-1',
  MANIFEST_SIGNING_KEY_FILE: '/run/secrets/manifest-1.pem',
};
const production = {
  ...development,
  LUMORA_ENV: 'production',
  DATABASE_URL: 'postgresql://worker:secret@database.internal:5432/lumora',
  STORAGE_ENDPOINT: 'https://storage.lumora.net',
};

describe('the configuration', () => {
  it('is read from the environment', () => {
    for (const env of [development, production]) {
      expect(loadConfig(env)).toMatchObject({
        environment: env.LUMORA_ENV,
        databaseUrl: env.DATABASE_URL,
        storage: { endpoint: env.STORAGE_ENDPOINT, bucket: 'lumora-media' },
        manifestKey: { kid: 'manifest-1', file: '/run/secrets/manifest-1.pem' },
      });
    }
  });

  it.each([
    [development, 'DATABASE_URL', production.DATABASE_URL],
    [development, 'STORAGE_ENDPOINT', production.STORAGE_ENDPOINT],
    [production, 'STORAGE_ENDPOINT', 'http://storage.lumora.net'],
    [production, 'STORAGE_ENDPOINT', 'https://localhost'],
    [production, 'STORAGE_BUCKET', undefined],
    [production, 'LUMORA_ENV', 'test'],
    [production, 'MANIFEST_KEY_ID', 'not a key'],
    [production, 'MANIFEST_SIGNING_KEY_FILE', undefined],
  ])('refuses an unsafe value without repeating it', (env, name, value) => {
    let message = '';
    try {
      loadConfig({ ...env, [name]: value });
    } catch (error) {
      ({ message } = error as Error);
    }
    expect(message).toContain(name);
    expect(message).not.toContain('secret');
    if (value) expect(message).not.toContain(value);
  });
});
