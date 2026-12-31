import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { directorySource } from './activate.ts';
import { importManifest, startAgent, systemEnvironment } from './agent.ts';
import { readConfig } from './config.ts';
import { consoleLog } from './log.ts';
import { Rejection } from './rejection.ts';
import { fingerprintOf, pair, readIdentity } from './sync/identity.ts';
import { codeOf } from './sync/sync.ts';

const USAGE = `Usage:
  agent run --config <file>
  agent import --config <file> --manifest <file.jws> --media <directory>
  agent pair --config <file> --code <code>
  agent identity --config <file>`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string' },
    manifest: { type: 'string' },
    media: { type: 'string' },
    code: { type: 'string' },
  },
});
const [command] = positionals;

if (command === 'run' && values.config !== undefined) {
  const agent = await startAgent(
    readConfig(values.config),
    systemEnvironment(),
    consoleLog,
  );
  const stop = () => void agent.stop();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
} else if (
  command === 'import' &&
  values.config !== undefined &&
  values.manifest !== undefined &&
  values.media !== undefined
) {
  try {
    const { payload } = await importManifest(
      readConfig(values.config),
      systemEnvironment(),
      readFileSync(values.manifest, 'utf8'),
      directorySource(values.media),
    );
    consoleLog('activated', { generation: payload.generation });
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    consoleLog('rejected', { code: error.code, message: error.message });
    process.exitCode = 1;
  }
} else if (
  command === 'pair' &&
  values.config !== undefined &&
  values.code !== undefined
) {
  const { dataDirectory, service } = readConfig(values.config);
  if (!service) throw new Error('The configuration has no service');
  try {
    const pairing = await pair(dataDirectory, service, values.code);
    console.log(`Fingerprint: ${pairing.fingerprint}`);
    console.log(`Binding:     ${pairing.bindingId}`);
    console.log(`Confirm it in the console before ${pairing.expiresAt}`);
  } catch (error) {
    console.error(`Not paired: ${codeOf(error)}`);
    process.exitCode = 1;
  }
} else if (command === 'identity' && values.config !== undefined) {
  const identity = readIdentity(readConfig(values.config).dataDirectory);
  if (identity) {
    console.log(`Fingerprint: ${fingerprintOf(identity)}`);
    console.log(`Binding:     ${identity.bindingId}`);
    console.log(`State:       ${identity.state}`);
  } else {
    console.log('Not paired');
  }
} else {
  console.error(USAGE);
  process.exitCode = 2;
}
