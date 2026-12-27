import { spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { createFilter } from './seccomp.ts';

/**
 * Decision 0013. The first limit counts private memory. The second one adds
 * everything else, such as libraries and shared memory. The system call filter
 * allows a single process, so both hold for the whole sandbox.
 */
const MEMORY_BYTES = 1024 ** 3;
const ADDRESS_SPACE_BYTES = 2 * MEMORY_BYTES;
/** Largest file a process may write: a source and room for another index. */
const MAX_OUTPUT_BYTES = 110 * 1024 * 1024;
const MAX_TEXT_BYTES = 256 * 1024;

export interface SandboxFiles {
  /** Host path that appears as `/source`, read-only. */
  source?: string;
  /** Existing host file that appears as `/output`, the only writable one. */
  output?: string;
}

export interface SandboxResult {
  exitCode: number | null;
  stdout: string;
  /** May repeat metadata of the file. Never log it. */
  stderr: string;
}

/** The host cannot isolate media tools. Nothing runs without isolation. */
export class SandboxUnavailableError extends Error {
  constructor() {
    super(
      'The media sandbox does not start. It needs an x86-64 processor, bubblewrap, util-linux, ffmpeg and permission for bubblewrap to create user namespaces',
    );
    this.name = 'SandboxUnavailableError';
  }
}

/**
 * Runs one program from `/usr/bin` as an unprivileged user in its own network,
 * process, user and mount namespaces. There is no network device except an
 * unconnected loopback, no environment, no other process and no file except
 * the system libraries and the ones given here. No shell is involved. A filter
 * refuses every system call that the tools do not need, such as `socket` for
 * families that a network namespace does not cover.
 *
 * When `signal` aborts, every process in the sandbox is killed and the promise
 * rejects with its reason. The same happens to the processes when the worker
 * itself dies.
 */
export function runInSandbox(
  program: string,
  args: readonly string[],
  { source, output }: SandboxFiles,
  signal: AbortSignal,
): Promise<SandboxResult> {
  const filter = createFilter(process.arch);
  if (!filter) return Promise.reject(new SandboxUnavailableError());
  const isolation = [
    '--unshare-all',
    // Unlike --unshare-all alone, this fails without user namespaces.
    '--unshare-user',
    '--disable-userns',
    ...['--uid', '65534', '--gid', '65534'],
    ...['--cap-drop', 'ALL'],
    '--die-with-parent',
    '--new-session',
    '--clearenv',
    // Each thread would otherwise reserve 64 MiB of the address space.
    ...['--setenv', 'MALLOC_ARENA_MAX', '1'],
    ...['--ro-bind', '/usr', '/usr'],
    ...['--symlink', 'usr/lib', '/lib'],
    ...['--symlink', 'usr/lib64', '/lib64'],
    // The dynamic linker finds some libraries through these.
    ...['--ro-bind-try', '/etc/ld.so.cache', '/etc/ld.so.cache'],
    ...['--ro-bind-try', '/etc/alternatives', '/etc/alternatives'],
    ...(source === undefined ? [] : ['--ro-bind', source, '/source']),
    ...(output === undefined ? [] : ['--bind', output, '/output']),
    ...['--remount-ro', '/'],
    ...['--chdir', '/'],
    ...['--seccomp', '3', '--json-status-fd', '4'],
  ];
  const limits = [
    '/usr/bin/prlimit',
    `--data=${MEMORY_BYTES}`,
    `--as=${ADDRESS_SPACE_BYTES}`,
    `--fsize=${MAX_OUTPUT_BYTES}`,
    '--core=0',
    '--nofile=64',
    // Counts threads as well.
    '--nproc=64',
  ];
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn(
      '/usr/bin/bwrap',
      [...isolation, '--', ...limits, '--', `/usr/bin/${program}`, ...args],
      // The environment holds credentials, so not even bubblewrap gets it.
      { env: {}, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] },
    );
    const kill = () => child.kill('SIGKILL');
    signal.addEventListener('abort', kill, { once: true });

    // bubblewrap closes both before the program starts. If it ends without
    // reading the filter, the missing status tells the reason.
    const filterInput = child.stdio[3] as Writable;
    const statusOutput = child.stdio[4] as Readable;
    filterInput.on('error', () => {});
    filterInput.end(filter);
    let status = '';
    statusOutput
      .setEncoding('utf8')
      .on('error', () => {})
      .on('data', (chunk: string) => (status += chunk));

    const text = { stdout: '', stderr: '' };
    let overflow = false;
    for (const name of ['stdout', 'stderr'] as const) {
      child[name]!.setEncoding('utf8').on('data', (chunk: string) => {
        text[name] += chunk;
        if (text[name].length <= MAX_TEXT_BYTES) return;
        // The end of stderr names the last error. No tool prints as much text
        // on stdout.
        text[name] = text[name].slice(-MAX_TEXT_BYTES);
        if (name === 'stdout') {
          overflow = true;
          kill();
        }
      });
    }
    child.on('error', () => {
      signal.removeEventListener('abort', kill);
      reject(new SandboxUnavailableError());
    });
    child.on('close', (exitCode, killedBy) => {
      signal.removeEventListener('abort', kill);
      if (signal.aborted) reject(signal.reason as Error);
      // Text of the program proves nothing. Only bubblewrap can write a status,
      // and it does so only for a program that it started.
      else if (killedBy === null && !status.includes('"exit-code"')) {
        reject(new SandboxUnavailableError());
      } else resolve({ exitCode: overflow ? null : exitCode, ...text });
    });
  });
}

/** Throws unless the sandbox works and contains the media tools. */
export async function assertSandbox(): Promise<void> {
  for (const program of ['ffmpeg', 'ffprobe']) {
    const { exitCode } = await runInSandbox(
      program,
      ['-version'],
      {},
      AbortSignal.timeout(30_000),
    );
    if (exitCode !== 0) throw new SandboxUnavailableError();
  }
}
