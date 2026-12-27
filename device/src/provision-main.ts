import { consoleLog, messageOf } from '@lumora/agent/src/log.ts';
import { paths, PORT } from './paths.ts';
import { provision } from './provision.ts';

try {
  provision(paths, PORT);
  consoleLog('provisioned');
} catch (error) {
  consoleLog('not-provisioned', { message: messageOf(error) });
  process.exitCode = 1;
}
