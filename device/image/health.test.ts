import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(
  new URL('files/usr/local/bin/lumora-health', import.meta.url),
);
const RTC = 'sys/class/rtc/rtc0/since_epoch';
const seconds = () => Math.floor(Date.now() / 1000);

let root: string;
let ticking: NodeJS.Timeout | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lumora-health-'));
  for (const path of ['sys/class/rtc/rtc0', 'proc', 'sys/fs/ext4/mmcblk0p2']) {
    mkdirSync(join(root, path), { recursive: true });
  }
  write('proc/mounts', '/dev/mmcblk0p2 / ext4 rw,noatime 0 0\n');
  write('sys/fs/ext4/mmcblk0p2/errors_count', '0\n');
});

afterEach(() => {
  clearInterval(ticking);
  rmSync(root, { recursive: true, force: true });
});

function write(path: string, content: string): void {
  writeFileSync(join(root, path), content);
}

/** A hardware clock that runs with an offset. */
function runClock(offset: number): void {
  const tick = () => {
    write(RTC, `${seconds() + offset}\n`);
  };
  tick();
  ticking = setInterval(tick, 200);
}

const check = () =>
  new Promise<{ code: number | null; faults: string[] }>((resolve, reject) => {
    const child = spawn('sh', [script, root]);
    let output = '';
    child.stdout.on('data', (data: Buffer) => (output += data.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      const faults = [...output.matchAll(/^FAULT ([\w-]+)/gm)];
      resolve({ code, faults: faults.map((match) => match[1] ?? '') });
    });
  });

describe('lumora-health', () => {
  it('finds no fault on a healthy device', async () => {
    runClock(0);
    expect(await check()).toEqual({ code: 0, faults: [] });
  });

  it('reports a missing clock', async () => {
    expect(await check()).toEqual({ code: 1, faults: ['rtc-missing'] });
  });

  it('reports a clock without a time', async () => {
    write(RTC, '');
    expect(await check()).toEqual({ code: 1, faults: ['rtc-invalid'] });
  });

  it('reports a stopped clock', async () => {
    write(RTC, `${seconds()}\n`);
    expect(await check()).toEqual({ code: 1, faults: ['rtc-stopped'] });
  });

  it('reports a clock that is behind', async () => {
    runClock(-60);
    expect(await check()).toEqual({ code: 1, faults: ['rtc-offset'] });
  });

  it('reports a read-only disk and file system errors', async () => {
    runClock(0);
    write(
      'proc/mounts',
      'rootfs / rootfs rw 0 0\n/dev/mmcblk0p2 / ext4 ro,noatime 0 0\n',
    );
    write('sys/fs/ext4/mmcblk0p2/errors_count', '3\n');
    expect(await check()).toEqual({
      code: 1,
      faults: ['storage-read-only', 'storage-errors'],
    });
  });
});
