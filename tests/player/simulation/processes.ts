import { parseArgs } from 'node:util';
import { directorySource } from '@lumora/agent/src/activate.ts';
import { importManifest, type Environment } from '@lumora/agent/src/agent.ts';
import { readConfig } from '@lumora/agent/src/config.ts';
import { systemDisk, type Disk } from '@lumora/agent/src/disk.ts';
import { consoleLog } from '@lumora/agent/src/log.ts';
import { Rejection } from '@lumora/agent/src/rejection.ts';
import { runKiosk } from '@lumora/device/src/kiosk.ts';
import { runPlayer } from '@lumora/device/src/player.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { importUntil, type Stage } from '../src/staged-import.ts';
import { simulatedClock } from './clock.ts';

/**
 * The processes of the simulated device. They run the code of the agent and
 * the supervisor. Only the clocks, the size of the disk and the command of the
 * browser differ from the device.
 */

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: 'string', default: '' },
    run: { type: 'string', default: '' },
    schedule: { type: 'string', default: '' },
    stage: { type: 'string' },
    full: { type: 'boolean', default: false },
  },
});
const { root, run, schedule, stage, full } = values;
const config = () => readConfig(join(root, 'agent.json'));

// A fixed size, so that the free space of the host does not matter.
const disk: Disk = {
  ...systemDisk,
  space: () => Promise.resolve({ total: 1e10, available: full ? 1_000 : 9e9 }),
};
const environment = (): Environment => ({
  clock: simulatedClock(join(root, 'clock.json')),
  disk,
  watchNetwork: () => () => {},
});

switch (positionals[0]) {
  case 'player': {
    const player = await runPlayer(
      config(),
      environment(),
      join(run, 'status.json'),
      consoleLog,
    );
    process.once('SIGTERM', () => void player.stop());
    break;
  }
  case 'kiosk': {
    const stop = runKiosk({
      statusFile: join(run, 'status.json'),
      alertFile: join(root, 'alert.json'),
      profileDirectory: join(run, 'profile'),
      browser: positionals.slice(1),
      log: consoleLog,
    });
    process.once('SIGTERM', () => {
      stop();
      process.exit(0);
    });
    break;
  }
  case 'import':
    try {
      if (stage === undefined) {
        const jws = readFileSync(join(schedule, 'schedule.jws'), 'utf8');
        const media = directorySource(join(schedule, 'media'));
        await importManifest(config(), environment(), jws, media);
      } else {
        await importUntil(
          config(),
          environment(),
          schedule,
          stage as Stage,
          () => {
            process.kill(process.pid, 'SIGKILL');
            return new Promise(() => {});
          },
        );
      }
      consoleLog('activated');
    } catch (error) {
      if (!(error instanceof Rejection)) throw error;
      consoleLog('rejected', { code: error.code });
      process.exitCode = 1;
    }
    break;
  default:
    throw new Error('Unknown process');
}
