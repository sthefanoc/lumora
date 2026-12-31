import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { localeSchema } from '@lumora/contracts';
import { build } from 'vite';
import { CASES, kitSchedules, type Case } from './kit.ts';
import { HOUR, labKey, QUOTES_MS, writeSchedule } from './schedules.ts';

/** Makes the files for T01–T03 on a Raspberry Pi (docs/player-test-kit.md). */

const USAGE = `Usage:
  kit keys --out <directory>
  kit <${CASES.join('|')}> --key <private.pem> --locale <locale> --out <directory>
      [--minutes <until the end, for expiry>]
      [--clip <file.mp4> --seconds <length>, for decode]`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    key: { type: 'string' },
    locale: { type: 'string' },
    minutes: { type: 'string', default: '10' },
    clip: { type: 'string' },
    seconds: { type: 'string' },
  },
});
const command = positionals[0];
const { out, key, clip, seconds } = values;
const locale = localeSchema.safeParse(values.locale);

if (command === 'keys' && out !== undefined) {
  mkdirSync(out, { recursive: true });
  const lab = labKey();
  const path = join(out, 'lab-private.pem');
  writeFileSync(path, lab.privateKey.export({ type: 'pkcs8', format: 'pem' }), {
    mode: 0o600,
    flag: 'wx',
  });
  writeFileSync(join(out, 'lab-keys.json'), JSON.stringify([lab.jwk]));
  console.log(`${path} signs lab schedules. Keep it out of the repository.`);
} else if (
  CASES.includes(command as Case) &&
  out !== undefined &&
  key !== undefined &&
  locale.success
) {
  if (existsSync(out)) throw new Error(`${out} exists`);
  // Everything starts and ends in the middle of a minute. The clock on screen
  // changes at its start, which would disturb the measurement of expiry.
  const startMs = Math.floor((Date.now() - 30_000) / 60_000) * 60_000 + 30_000;
  const endMs = Number(values.minutes) * 60_000;
  const schedules = kitSchedules(command as Case, {
    locale: locale.data,
    startMs,
    // Later kits always have higher generations than earlier ones.
    generation: Math.floor(startMs / 1000) * 1000,
    endMs,
    clip:
      clip === undefined || seconds === undefined
        ? null
        : { path: clip, durationMs: Math.round(Number(seconds) * 1000) },
  });
  const lab = labKey(readFileSync(key, 'utf8'));
  for (const [name, schedule] of schedules) {
    writeSchedule(join(out, name), schedule, lab);
  }
  if (command === 't03') {
    // The digest in the schedule stays, so the file no longer matches it.
    writeFileSync(
      join(out, 'corrupt/media/bulk-200.png'),
      Buffer.alloc(1_000_000),
    );
    const root = fileURLToPath(new URL('..', import.meta.url));
    await build({ root, logLevel: 'error' });
    copyFileSync(join(root, 'dist/interrupt.js'), join(out, 'interrupt.mjs'));
  }
  const lengthMs =
    command === 'expiry' ? endMs : command === 'quotes' ? QUOTES_MS : 96 * HOUR;
  const end = new Date(startMs + lengthMs);
  console.log(`End: ${end.toISOString()}`);
  console.log(`${schedules.size} schedules in ${out}`);
} else {
  console.error(USAGE);
  process.exitCode = 2;
}
