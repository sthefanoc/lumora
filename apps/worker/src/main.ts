import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { assertRuntimeRole, createDatabase } from '@lumora/db';
import { localManifestKey } from '@lumora/signing';
import { Storage } from '@lumora/storage';
import {
  cleanAssets,
  processAssets,
  removeStaleDirectories,
} from './assets.ts';
import { compileScreens } from './compiler/compiler.ts';
import { loadConfig } from './config.ts';
import { createLog } from './log.ts';
import { assertHostLimits } from './host.ts';
import { runQueue } from './queue.ts';
import { assertSandbox } from './sandbox.ts';

const config = loadConfig(process.env);
const log = createLog((line) => process.stdout.write(line));
if (config.environment !== 'development') {
  if (process.getuid?.() === 0) {
    throw new Error('The worker must not run as root');
  }
  await assertHostLimits();
}
// There is no way to process media without the sandbox.
await assertSandbox();
const manifestKey = localManifestKey(
  config.manifestKey.kid,
  await readFile(config.manifestKey.file, 'utf8'),
);
const database = createDatabase({
  role: 'lumora_worker',
  url: config.databaseUrl,
});
await assertRuntimeRole(database, 'lumora_worker');

const workDirectory = tmpdir();
await removeStaleDirectories(workDirectory);

const shutdown = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => shutdown.abort());
}

const assets = {
  database,
  storage: new Storage(config.storage),
  log,
  workDirectory,
};
log('info', 'worker_started');
// Separate loops, so that a long conversion does not hold up the others.
await Promise.all(
  [
    { 'asset.process': processAssets(assets) },
    { 'asset.clean': cleanAssets(assets) },
    { 'screen.compile': compileScreens({ database, key: manifestKey }) },
  ].map((handlers) => runQueue({ database, handlers, log }, shutdown.signal)),
);
await database.$disconnect();
log('info', 'worker_stopped');
