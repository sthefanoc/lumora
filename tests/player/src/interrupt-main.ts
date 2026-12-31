import { parseArgs } from 'node:util';
import { systemEnvironment } from '@lumora/agent/src/agent.ts';
import { readConfig } from '@lumora/agent/src/config.ts';
import { importUntil, STAGES, type Stage } from './staged-import.ts';

/** For the lab only: stops an import at a stage, so that power can be cut. */

const PAUSE_MS = 60_000;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { config: { type: 'string', default: '/etc/lumora/agent.json' } },
});
const [stage, directory] = positionals;
if (!STAGES.includes(stage as Stage) || directory === undefined) {
  console.error(`Usage: interrupt.mjs <${STAGES.join('|')}> <schedule>`);
  process.exit(2);
}
await importUntil(
  readConfig(values.config),
  systemEnvironment(),
  directory,
  stage as Stage,
  async () => {
    console.log(`CUT THE POWER NOW (stage: ${stage})`);
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    console.log('The power was not cut. The import continues.');
  },
);
