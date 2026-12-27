import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { directorySource } from './activate.ts';
import { importManifest, startAgent, systemEnvironment } from './agent.ts';
import { readConfig } from './config.ts';
import { consoleLog } from './log.ts';
import { Rejection } from './rejection.ts';

const USAGE = `Usage:
  agent run --config <file>
  agent import --config <file> --manifest <file.jws> --media <directory>`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string' },
    manifest: { type: 'string' },
    media: { type: 'string' },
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
} else {
  console.error(USAGE);
  process.exitCode = 2;
}
