import { readFileSync } from 'node:fs';
import { consoleLog, messageOf } from '@lumora/agent/src/log.ts';
import { chromiumCommand } from './chromium.ts';
import { keepRunning, runKiosk } from './kiosk.ts';
import { paths } from './paths.ts';
import { DEFAULT_ROTATION, kioskConfigSchema } from './provision.ts';

/** The session of labwc. The compositor ends when this process ends. */

let rotation = DEFAULT_ROTATION;
try {
  ({ rotation } = kioskConfigSchema.parse(
    JSON.parse(readFileSync(paths.kioskConfig, 'utf8')),
  ));
} catch (error) {
  consoleLog('no-kiosk-config', { message: messageOf(error) });
}

// The neutral slate lies behind the browser. It is on screen before the first
// start, between two starts and during the fallback.
keepRunning(
  'kanshi',
  ['-c', `/opt/lumora/kiosk/rotate-${rotation}`],
  consoleLog,
);
keepRunning('swaybg', ['-i', paths.slate, '-m', 'fill'], consoleLog);

const stop = runKiosk({
  statusFile: paths.status,
  alertFile: paths.alert,
  profileDirectory: paths.profile,
  browser: chromiumCommand,
  log: consoleLog,
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    stop();
    process.exit(0);
  });
}
