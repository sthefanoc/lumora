import { execFile } from 'node:child_process';
import { systemEnvironment } from '@lumora/agent/src/agent.ts';
import { readConfig } from '@lumora/agent/src/config.ts';
import { consoleLog } from '@lumora/agent/src/log.ts';
import { paths } from './paths.ts';
import { runPlayer } from './player.ts';

const WATCHDOG_INTERVAL_MS = 10_000;

/** Node.js cannot write to the notification socket itself. */
const notify = (state: string) => {
  execFile('systemd-notify', [state], (error) => {
    if (error) consoleLog('notify-failed', { message: error.message });
  });
};

const player = await runPlayer(
  readConfig(paths.agentConfig),
  systemEnvironment(),
  paths.status,
  consoleLog,
);
notify('READY=1');
const watchdog = setInterval(() => {
  notify('WATCHDOG=1');
}, WATCHDOG_INTERVAL_MS);

const stop = () => {
  clearInterval(watchdog);
  void player.stop();
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
