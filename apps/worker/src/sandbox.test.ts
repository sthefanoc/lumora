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
import {
  assertSandbox,
  runInSandbox,
  SandboxUnavailableError,
  type SandboxFiles,
} from './sandbox.ts';
import { createFilter } from './seccomp.ts';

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

/** Perl can make any system call by its number. It reads a file, not `-e`. */
async function perl(code: string) {
  const script = path.join(directory, 'script.pl');
  await writeFile(script, `use strict; ${code}`);
  return run('perl', ['/source'], { source: script, output });
}

/** The error number of a system call, or 0 when it works. */
const errorOf = (...call: number[]) =>
  `$! = 0; syscall(${call.join(', ')}); print $! + 0, "\\n";`;
const EPERM = 1;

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
    const memory = await perl(`my $text = 'x' x (1100 * 1024 * 1024);`);
    expect(memory.exitCode).not.toBe(0);
    expect(memory.stderr).toContain('Out of memory');
    // Shared memory counts for the address space: 1.5 GiB fit, 3 GiB do not.
    const share = (size: number) => errorOf(9, 0, size, 3, 0x21, -1, 0);
    const shared = await perl(share(1.5 * 1024 ** 3) + share(3 * 1024 ** 3));
    expect(shared.stdout).toBe('0\n12\n');
    // 128 plus SIGXFSZ
    const size = await perl(
      `open(my $file, '>', '/output'); my $part = 'x' x 1048576;
       syswrite($file, $part) for 1 .. 200;`,
    );
    expect(size.exitCode).toBe(153);
    expect((await stat(output)).size).toBe(110 * 1024 * 1024);
    expect((await run('cat', ['/source'], files)).exitCode).toBeNull();
  });

  it('refuses sockets of every family', async () => {
    // Only their creation is tried. Nothing connects to anything.
    const families = [
      ['unix', 1],
      ['inet', 2],
      ['inet6', 10],
      ['netlink', 16],
      ['packet', 17],
      ['alg', 38],
      ['vsock', 40],
    ] as const;
    for (const [name, family] of families) {
      const { stdout } = await perl(errorOf(41, family, 1, 0));
      expect([name, stdout]).toEqual([name, `${EPERM}\n`]);
    }
    const pair = await perl(errorOf(53, 1, 1, 0));
    expect(pair.stdout).toBe(`${EPERM}\n`);
  });

  it.each([
    ['ptrace', 101],
    ['unshare', 272],
    ['mount', 165],
    ['bpf', 321],
    ['perf_event_open', 298],
    ['add_key', 248],
    ['request_key', 249],
    ['keyctl', 250],
    ['memfd_create', 319],
    ['userfaultfd', 323],
    ['io_uring_setup', 425],
    ['shmget', 29],
  ])('refuses the system call %s', async (_, number) => {
    const { stdout } = await perl(errorOf(39) + errorOf(number, 0, 0, 0));
    // The first call is getpid, which shows that the probe works.
    expect(stdout).toBe(`0\n${EPERM}\n`);
  });

  it('runs a single process, so its limits hold in total', async () => {
    const SIGCHLD = 17;
    const { stdout } = await perl(
      errorOf(57) + errorOf(58) + errorOf(56, SIGCHLD, 0, 0, 0, 0),
    );
    expect(stdout).toBe(`${EPERM}\n${EPERM}\n${EPERM}\n`);
    // clone3 answers ENOSYS, so that the C library uses clone for threads.
    expect((await perl(errorOf(435, 0, 0))).stdout).toBe('38\n');
  });

  it('ends a program that uses the calls of another architecture', async () => {
    const { exitCode, stdout } = await perl(
      `$| = 1; print 'before'; syscall(0x40000000 + 39); print 'after';`,
    );
    expect(stdout).toBe('before');
    // 128 plus SIGSYS
    expect(exitCode).toBe(159);
    expect(createFilter('x64')).not.toBeNull();
    expect(createFilter('arm64')).toBeNull();
  });

  it('gives the program no way to imitate a failed start', async () => {
    const { exitCode, stderr } = await perl(
      `print STDERR "bwrap: No permissions to create new namespace\\n";
       for (3 .. 63) { open(my $file, '>&=', $_) and print STDERR "open $_\\n"; }
       exit 1;`,
    );
    expect(exitCode).toBe(1);
    // Descriptor 3 is the script, which perl holds open.
    expect(stderr).toMatch(/^bwrap: .*\n(open 3\n)?$/);
    await expect(run('true', [], { source: '/missing' })).rejects.toThrow(
      SandboxUnavailableError,
    );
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
      ...['--setenv', 'MANIFEST_KEY_ID', 'x'],
      ...['--setenv', 'MANIFEST_SIGNING_KEY_FILE', '/dev/null'],
      ...[process.execPath, main],
    ]);
    let errors = '';
    child.stderr!.on('data', (chunk: string) => (errors += chunk));
    const [exitCode] = (await once(child, 'close')) as [number];
    expect(errors).toContain('The media sandbox does not start');
    expect(exitCode).toBe(1);
  });
});
