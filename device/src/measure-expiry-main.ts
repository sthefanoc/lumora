import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parseArgs, promisify } from 'node:util';
import { measureExpiry } from './measure-expiry.ts';

/** `lumora-measure-expiry <instant> [--freeze]`, as root on the device. */

const run = promisify(execFile);
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { freeze: { type: 'boolean', default: false } },
});
const untilMs = Date.parse(positionals[0] ?? '');
if (Number.isNaN(untilMs)) {
  console.error('Usage: lumora-measure-expiry <instant> [--freeze]');
  process.exit(2);
}

const KIOSK_USER = 'lumora-kiosk';
const uid = execFileSync('id', ['-u', KIOSK_USER], { encoding: 'utf8' }).trim();
const signalAgent = (signal: string) => {
  execFileSync('systemctl', [
    'kill',
    `--signal=${signal}`,
    '--kill-whom=main',
    'lumora-agent.service',
  ]);
};

const result = await measureExpiry({
  untilMs,
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  async capture() {
    // A small uncompressed picture, so that a capture takes little time.
    const { stdout } = await run(
      'runuser',
      [
        '-u',
        KIOSK_USER,
        '--',
        'env',
        `XDG_RUNTIME_DIR=/run/user/${uid}`,
        'WAYLAND_DISPLAY=wayland-0',
        'grim',
        '-t',
        'ppm',
        '-s',
        '0.25',
        '-',
      ],
      { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
    );
    return createHash('sha256').update(stdout).digest('hex');
  },
  ...(values.freeze && {
    freeze: {
      stop: () => {
        signalAgent('SIGSTOP');
      },
      resume: () => {
        signalAgent('SIGCONT');
      },
    },
  }),
});
console.log(JSON.stringify({ until: positionals[0], ...values, ...result }));
process.exitCode = result.passed ? 0 : 1;
