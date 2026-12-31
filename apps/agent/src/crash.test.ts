import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activateManifest, readSet } from './activate.ts';
import { openContent } from './agent.ts';
import { readConfig } from './config.ts';
import { digestOf } from './media-cache.ts';
import {
  BINDING,
  manifestWith,
  mediaItem,
  memorySource,
  MINUTE,
  simulatedDisk,
  START,
  syntheticAsset,
  testKey,
} from './testing/support.ts';

/**
 * Kills a real import process between every two operations, then opens what it
 * left behind. Losing unflushed data is simulated, because killing a process
 * does not empty the page cache. Runs on a real player remain necessary.
 */

const child = fileURLToPath(
  new URL('./testing/crash-child.ts', import.meta.url),
);
const NOW = START + MINUTE;
const old = syntheticAsset('old'.repeat(100));
const fresh = [
  syntheticAsset('new'.repeat(100)),
  syntheticAsset('newer'.repeat(100)),
];
const manifest = (generation: number, files: (typeof old)[]) =>
  manifestWith({
    generation,
    assets: files.map(({ asset }) => asset),
    items: files.map(({ asset }, index) => mediaItem(asset, index)),
  });
const first = manifest(1, [old]);
const next = manifest(2, fresh);

interface Step {
  name: string;
  path?: string;
  from?: string;
}

let root: string;
let trace: Step[];

/** Runs the import on a copy of the device up to the step. */
async function importUntil(step: number) {
  const run = join(root, `run-${step}`);
  cpSync(join(root, 'device'), run, { recursive: true });
  const tracePath = join(run, 'trace');
  const process = spawn(
    'node',
    [
      child,
      join(run, 'config.json'),
      join(root, 'next.jws'),
      join(root, 'media'),
      String(NOW),
      tracePath,
      String(step),
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let errors = '';
  process.stderr.on('data', (data: Buffer) => (errors += data.toString()));
  const result = await new Promise((resolve) =>
    process.on('close', (code, signal) => {
      resolve(signal ?? code);
    }),
  );
  expect(result, errors).toBe(step === 0 ? 0 : 'SIGKILL');
  return {
    run,
    trace: readFileSync(tracePath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Step),
  };
}

const open = (run: string) =>
  openContent(readConfig(join(run, 'config.json')), simulatedDisk());

/** Undoes every change that was not flushed when the power failed. */
function losePower(steps: Step[], run: string, copy: string) {
  const inCopy = (path = '') => path.replace(run, copy);
  const unflushed = new Set<string>();
  let renames: Step[] = [];
  for (const step of steps) {
    if (step.name === 'write') unflushed.add(step.path ?? '');
    if (step.name === 'flushed') unflushed.delete(step.path ?? '');
    if (step.name === 'renamed') renames.push(step);
    if (step.name === 'flushed directory') {
      renames = renames.filter(
        ({ path }) => !path?.startsWith(`${step.path}/`),
      );
    }
  }
  for (const path of unflushed) {
    // The step before the write marks a file that does not exist yet.
    if (existsSync(inCopy(path))) truncateSync(inCopy(path), 0);
  }
  for (const { from, path } of renames) renameSync(inCopy(path), inCopy(from));
}

const commitsIn = (steps: Step[]) =>
  steps.filter(({ name }) => name === 'after COMMIT').length;

/** Opens the storage as a restarted agent does, then imports again. */
async function expectRecovery(run: string, steps: Step[]) {
  const content = open(run);
  try {
    // The last commit activates and the one before it accepts.
    const missing = commitsIn(trace) - commitsIn(steps);
    const active = readSet(content, 'active');
    expect(active?.payload.generation).toBe(missing === 0 ? 2 : 1);
    expect(content.store.highestAccepted(BINDING)).toBe(missing <= 1 ? 2 : 1);
    for (const slot of ['active', 'previous'] as const) {
      for (const { digest } of readSet(content, slot)?.payload.assets ?? []) {
        expect(await digestOf(content.cache.path(digest))).toBe(digest);
      }
    }

    await activateManifest(content, next, memorySource(...fresh), NOW);
    expect(readSet(content, 'active')?.payload.generation).toBe(2);
    await expect(
      activateManifest(content, first, memorySource(old), NOW),
    ).rejects.toThrow(expect.objectContaining({ code: 'old-generation' }));
  } finally {
    content.store.close();
  }
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'lumora-crash-'));
  mkdirSync(join(root, 'device'));
  mkdirSync(join(root, 'media'));
  writeFileSync(join(root, 'next.jws'), next);
  fresh.forEach(({ bytes }, index) => {
    writeFileSync(join(root, 'media', `${index}.png`), bytes);
  });
  writeFileSync(
    join(root, 'device', 'config.json'),
    JSON.stringify({
      dataDirectory: 'data',
      rendererDirectory: 'renderer',
      port: 1,
      bindingId: BINDING,
      softwareVersion: 'test',
      buildTime: '2027-01-01T00:00:00Z',
      manifestKeys: [{ ...testKey, kty: 'OKP', crv: 'Ed25519' }],
    }),
  );
  const device = open(join(root, 'device'));
  await activateManifest(device, first, memorySource(old), NOW);
  device.store.close();
  ({ trace } = await importUntil(0));
}, 30_000);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

it('stops at every kind of step', () => {
  expect(new Set(trace.map(({ name }) => name))).toEqual(
    new Set([
      'before BEGIN IMMEDIATE',
      'after BEGIN IMMEDIATE',
      'statement',
      'before COMMIT',
      'after COMMIT',
      'created',
      'write',
      'wrote part',
      'flushed',
      'renamed',
      'flushed directory',
    ]),
  );
});

describe('an import that stops at any step', () => {
  it('leaves a complete set, keeps the generation and can be repeated', async () => {
    const remaining = trace.map((_, index) => index + 1);
    const worker = async () => {
      for (;;) {
        const step = remaining.shift();
        if (step === undefined) return;
        const crashed = await importUntil(step);
        const unpowered = `${crashed.run}-unpowered`;
        cpSync(crashed.run, unpowered, { recursive: true });
        losePower(crashed.trace, crashed.run, unpowered);
        await expectRecovery(crashed.run, crashed.trace);
        await expectRecovery(unpowered, crashed.trace);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }, 120_000);
});
