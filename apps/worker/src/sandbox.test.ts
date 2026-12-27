import { execFile } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assertSandbox, runInSandbox, type SandboxFiles } from './sandbox.ts';

// These run ordinary system programs in place of a media tool that an attacker
// controls.

vi.setConfig({ testTimeout: 60_000 });

let directory: string;
let source: string;
let output: string;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'lumora-sandbox-test-'));
  source = path.join(directory, 'source');
  output = path.join(directory, 'output');
  await writeFile(source, 'original');
  await writeFile(output, '');
});

afterAll(async () => {
  await rm(directory, { recursive: true });
});

const run = (
  program: string,
  args: string[],
  files: SandboxFiles = { source, output },
) => runInSandbox(program, args, files, AbortSignal.timeout(20_000));

describe('the sandbox', () => {
  it('contains the media tools', async () => {
    await assertSandbox();
  });

  it('shows no host files, variables or processes', async () => {
    process.env.LUMORA_TEST_SECRET = 'secret';
    const { stdout } = await run('env', []);
    expect(stdout.trim().split('\n').sort()).toEqual([
      'MALLOC_ARENA_MAX=1',
      'PWD=/',
    ]);
    const root = await run('ls', ['/']);
    expect(root.stdout.trim().split('\n').sort()).toEqual([
      'etc',
      'lib',
      'lib64',
      'output',
      'source',
      'usr',
    ]);
    for (const file of ['/etc/passwd', '/proc/1/environ', source]) {
      expect((await run('cat', [file])).exitCode).toBe(1);
    }
  });

  it('runs as an unprivileged user', async () => {
    expect((await run('id', ['-u'])).stdout.trim()).toBe('65534');
    expect((await run('unshare', ['--user', 'true'])).exitCode).not.toBe(0);
  });

  it('writes to the output file only', async () => {
    for (const file of ['/source', '/new', '/usr/new', '/etc/new']) {
      expect((await run('cp', ['/usr/bin/env', file])).exitCode).toBe(1);
    }
    expect((await run('cp', ['/source', '/output'])).exitCode).toBe(0);
    expect(await readFile(output, 'utf8')).toBe('original');
    expect(await readFile(source, 'utf8')).toBe('original');
  });

  it('has no network, not even to this machine', async () => {
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    try {
      const url = `tcp://127.0.0.1:${port}`;
      expect((await run('ffprobe', [url])).exitCode).not.toBe(0);
      expect(connections).toBe(0);
    } finally {
      server.close();
    }
  });

  it('limits memory, file size and text', async () => {
    const large = path.join(directory, 'large');
    await writeFile(large, '');
    await truncate(large, 200 * 1024 * 1024);
    const files = { source: large, output };
    const memory = await run('dd', ['if=/source', 'of=/output', 'bs=1100M']);
    expect(memory.exitCode).toBe(1);
    expect(memory.stderr).toContain('memory exhausted');
    // 128 plus SIGXFSZ
    const size = await run('dd', ['if=/source', 'of=/output', 'bs=1M'], files);
    expect(size.exitCode).toBe(153);
    expect((await stat(output)).size).toBe(110 * 1024 * 1024);
    expect((await run('cat', ['/source'], files)).exitCode).toBeNull();
  });

  it('ends when it is aborted', async () => {
    const controller = new AbortController();
    const reason = new Error('stop');
    const running = runInSandbox('sleep', ['60'], {}, controller.signal);
    setTimeout(() => controller.abort(reason), 200);
    await expect(running).rejects.toBe(reason);
    await expect(
      runInSandbox('sleep', ['60'], {}, controller.signal),
    ).rejects.toBe(reason);
  });

  it('is required: the worker does not start without it', async () => {
    // Inside a namespace that forbids more of them, bubblewrap cannot start.
    const main = path.join(import.meta.dirname, 'main.ts');
    const child = execFile('/usr/bin/bwrap', [
      ...['--unshare-user', '--disable-userns', '--ro-bind', '/', '/'],
      ...['--dev', '/dev', '--proc', '/proc', '--clearenv'],
      ...['--setenv', 'LUMORA_ENV', 'development'],
      ...['--setenv', 'DATABASE_URL', 'postgresql://x:x@127.0.0.1:1/x'],
      ...['--setenv', 'STORAGE_ENDPOINT', 'http://127.0.0.1:1'],
      ...['--setenv', 'STORAGE_BUCKET', 'media'],
      ...['--setenv', 'STORAGE_ACCESS_KEY_ID', 'x'],
      ...['--setenv', 'STORAGE_SECRET_ACCESS_KEY', 'x'],
      ...[process.execPath, main],
    ]);
    let errors = '';
    child.stderr!.on('data', (chunk: string) => (errors += chunk));
    const [exitCode] = (await once(child, 'close')) as [number];
    expect(errors).toContain('The media sandbox does not start');
    expect(exitCode).toBe(1);
  });
});
