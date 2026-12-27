import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { messageOf, type Log } from '@lumora/agent/src/log.ts';
import { monotonicMs, readStatus } from './status.ts';
import { Supervision } from './supervision.ts';

const STEP_MS = 250;

export interface KioskOptions {
  statusFile: string;
  alertFile: string;
  /** Emptied before every start, so no crash message or cache survives. */
  profileDirectory: string;
  /** The browser and its arguments. It must accept `--user-data-dir`. */
  browser: string[];
  log: Log;
}

/** Runs the browser under supervision until the returned function is called. */
export function runKiosk(options: KioskOptions): () => void {
  const { statusFile, alertFile, profileDirectory, browser, log } = options;
  let current: ChildProcess | null = null;
  let hasExited = false;

  const stop = () => {
    const child = current;
    current = null;
    hasExited = false;
    if (child) killGroup(child);
  };

  const start = () => {
    stop();
    try {
      rmSync(profileDirectory, { recursive: true, force: true });
      mkdirSync(profileDirectory, { recursive: true, mode: 0o700 });
    } catch (error) {
      log('profile-failed', { message: messageOf(error) });
    }
    const [command = '', ...args] = browser;
    // Its own group, so that every process of the browser can be ended.
    const child = spawn(
      command,
      [`--user-data-dir=${profileDirectory}`, ...args],
      { detached: true, stdio: ['ignore', 'ignore', 'inherit'] },
    );
    current = child;
    log('browser-started', { pid: child.pid ?? null });
    const ended = (reason: string) => {
      if (current !== child || hasExited) return;
      hasExited = true;
      log('browser-exited', { reason });
    };
    child.on('error', (error) => {
      ended(error.message);
    });
    child.on('exit', (code, signal) => {
      ended(signal ?? String(code));
    });
  };

  const supervision = new Supervision(monotonicMs(), {
    start,
    stop,
    log,
    alert(alert) {
      const record = alert && {
        ...alert,
        // Diagnosis only. The clock may be wrong.
        at: new Date().toISOString(),
      };
      log(alert ? 'alert' : 'alert-cleared', {
        code: alert?.code ?? null,
        failures: alert?.failures.join(' ') ?? null,
      });
      try {
        if (record) writeDurably(alertFile, JSON.stringify(record));
        else rmSync(alertFile, { force: true });
      } catch (error) {
        log('alert-failed', { message: messageOf(error) });
      }
    },
  });
  const step = () => {
    supervision.step(monotonicMs(), readStatus(statusFile), hasExited);
  };
  step();
  const timer = setInterval(step, STEP_MS);
  return () => {
    clearInterval(timer);
    stop();
  };
}

function killGroup({ pid }: ChildProcess): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // The group has already ended.
  }
}

function writeDurably(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.new`, content, { flush: true });
  renameSync(`${path}.new`, path);
}

/** Keeps a helper such as the wallpaper running. */
export function keepRunning(command: string, args: string[], log: Log): void {
  const child = spawn(command, args, {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  let isDone = false;
  const restart = (reason: string) => {
    if (isDone) return;
    isDone = true;
    log('helper-exited', { command, reason });
    setTimeout(() => {
      keepRunning(command, args, log);
    }, 1_000);
  };
  child.on('error', (error) => {
    restart(error.message);
  });
  child.on('exit', (code, signal) => {
    restart(signal ?? String(code));
  });
}
