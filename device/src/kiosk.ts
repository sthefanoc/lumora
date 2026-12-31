import { spawn, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { messageOf, type Log } from '@lumora/agent/src/log.ts';
import { monotonicMs, readStatus } from './status.ts';
import { Supervision, type Effects } from './supervision.ts';

const STEP_MS = 250;

export interface KioskOptions {
  statusFile: string;
  alertFile: string;
  /** Every start gets a new profile here, so no crash message survives. */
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

  const newProfile = (): string => {
    try {
      mkdirSync(profileDirectory, { recursive: true, mode: 0o700 });
      for (const name of readdirSync(profileDirectory)) {
        removeQuietly(join(profileDirectory, name));
      }
      return mkdtempSync(join(profileDirectory, 'start-'));
    } catch (error) {
      log('profile-failed', { message: messageOf(error) });
      return profileDirectory;
    }
  };

  const start = () => {
    stop();
    const profile = newProfile();
    const [command = '', ...args] = browser;
    // Its own group, so that every process of the browser can be ended.
    const child = spawn(command, [`--user-data-dir=${profile}`, ...args], {
      detached: true,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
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

  const effects: Effects = {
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
  };
  // A power cut or a restart can leave an alert that no longer applies.
  const supervision = new Supervision(
    monotonicMs(),
    effects,
    existsSync(alertFile),
  );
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

/** The processes of the previous browser can still write while they end. */
function removeQuietly(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // The next start tries again.
  }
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
