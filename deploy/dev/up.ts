import { generateKeyPairSync } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { addOperator, execute, prisma } from '../../packages/db/src/deploy.ts';
import { localManifestKey } from '../../packages/signing/src/index.ts';
import {
  adminUrl,
  issuer,
  keysDirectory,
  ownerUrl,
  run,
  withApi,
} from './environment.ts';
import { seed } from './seed.ts';

// Starts the development services, applies migrations and creates two
// unrelated organizations. Running it again is safe.

const compose = path.join(import.meta.dirname, 'compose.yaml');
console.log('Starting services');
await run('docker', ['compose', '--file', compose, 'up', '--wait']);

console.log('Applying migrations');
// Tests on the same server may have created the group roles first.
await execute(
  adminUrl,
  `DO $$ BEGIN
     IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'lumora_functions') THEN
       GRANT lumora_functions TO lumora_owner;
     END IF;
   END $$`,
);
await prisma(ownerUrl, 'migrate', 'deploy');
await execute(
  adminUrl,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'lumora_api_login') THEN
       CREATE ROLE lumora_api_login LOGIN PASSWORD 'lumora-development' IN ROLE lumora_api;
     END IF;
     IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'lumora_worker_login') THEN
       CREATE ROLE lumora_worker_login LOGIN PASSWORD 'lumora-development' IN ROLE lumora_worker;
     END IF;
   END $$`,
);

await createManifestKey();
await addOperator(ownerUrl, { issuer, subject: 'operator' });
await withApi(seed);
console.log(
  'Ready. Run `pnpm dev:api` and `pnpm dev:worker` to start the services.',
);

/** Every checkout has its own key, so none is in the repository. */
async function createManifestKey(): Promise<void> {
  await mkdir(keysDirectory, { recursive: true });
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  try {
    await writeFile(path.join(keysDirectory, 'manifest.pem'), pem, {
      flag: 'wx',
      mode: 0o600,
    });
  } catch (error) {
    // Players that were paired before still trust the existing key.
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
    throw error;
  }
  const { verificationKey } = localManifestKey('development', pem);
  await writeFile(
    path.join(keysDirectory, 'manifest.json'),
    `${JSON.stringify(verificationKey)}\n`,
  );
}
