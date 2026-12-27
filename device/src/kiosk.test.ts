import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runKiosk } from './kiosk.ts';
import { monotonicMs, writeStatus } from './status.ts';

const MINUTE = 60_000;
let directory: string;
let stop: () => void;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'lumora-kiosk-test-'));
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'hrtime'] });
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  rmSync(directory, { recursive: true, force: true });
});

it('removes an alert that an earlier run left, but not at once', () => {
  const statusFile = join(directory, 'status.json');
  const alertFile = join(directory, 'alert.json');
  const old = JSON.stringify({ code: 'renderer-fallback' });
  writeFileSync(alertFile, old);
  const browser = join(directory, 'browser');
  writeFileSync(browser, '#!/bin/sh\nexec sleep 60\n', { mode: 0o755 });
  const healthy = () => {
    const now = monotonicMs();
    writeStatus(statusFile, {
      pid: 1,
      aliveAtMs: now,
      progressAtMs: now,
      disconnectedAtMs: null,
    });
  };
  const pass = (ms: number) => {
    for (let passed = 0; passed < ms; passed += 1_000) {
      healthy();
      vi.advanceTimersByTime(1_000);
    }
  };

  healthy();
  stop = runKiosk({
    statusFile,
    alertFile,
    profileDirectory: join(directory, 'profile'),
    browser: [browser],
    log: () => {},
  });
  pass(4 * MINUTE);
  expect(readFileSync(alertFile, 'utf8')).toBe(old);
  pass(2 * MINUTE);
  expect(existsSync(alertFile)).toBe(false);
});
