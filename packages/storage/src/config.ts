import { z } from 'zod';

export interface StorageConfig {
  /** Origin that browsers, players and services all reach. */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Environment variables of every service that uses storage. */
export const storageVariables = {
  STORAGE_ENDPOINT: z.url({ protocol: /^https?$/ }).refine((value) => {
    const { origin } = new URL(value);
    return value === origin || value === `${origin}/`;
  }, 'Expected an origin without a path or credentials'),
  STORAGE_REGION: z.string().min(1).default('us-east-1'),
  STORAGE_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
  STORAGE_ACCESS_KEY_ID: z.string().min(1),
  STORAGE_SECRET_ACCESS_KEY: z.string().min(1),
};

export const readStorageConfig = (env: {
  [Name in keyof typeof storageVariables]: z.infer<
    (typeof storageVariables)[Name]
  >;
}): StorageConfig => ({
  endpoint: new URL(env.STORAGE_ENDPOINT).origin,
  region: env.STORAGE_REGION,
  bucket: env.STORAGE_BUCKET,
  accessKeyId: env.STORAGE_ACCESS_KEY_ID,
  secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
});
