import { Storage } from './index.ts';
import type { StorageConfig } from './config.ts';

/** The storage of deploy/dev. Override the endpoint to use another one. */
export const testStorageConfig: StorageConfig = {
  endpoint:
    process.env.LUMORA_TEST_STORAGE_ENDPOINT ?? 'http://localhost:59000',
  region: 'us-east-1',
  bucket: 'lumora-development',
  accessKeyId: 'lumora-development',
  secretAccessKey: 'lumora-development',
};

/** Fails when storage is away, so that no test is skipped silently. */
export async function openTestStorage(): Promise<Storage> {
  const storage = new Storage(testStorageConfig);
  try {
    await storage.size('availability');
  } catch (error) {
    throw new Error(
      'Tests need storage. Run `pnpm dev:up` or set LUMORA_TEST_STORAGE_ENDPOINT',
      { cause: error },
    );
  }
  return storage;
}
