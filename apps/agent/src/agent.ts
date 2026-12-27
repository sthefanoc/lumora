import type { Server } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateSchedule } from '@lumora/schedule';
import {
  activateManifest,
  asRejection,
  earliestTime,
  readSet,
  type Content,
} from './activate.ts';
import { systemClockSource, TrustedClock, type ClockSource } from './clock.ts';
import type { Config } from './config.ts';
import { systemDisk, type Disk } from './disk.ts';
import { Journal } from './journal.ts';
import { messageOf, type Log } from './log.ts';
import { pinKeys, type VerifiedManifest } from './manifest.ts';
import { MediaCache, type MediaSource } from './media-cache.ts';
import { Player, type Playback } from './player.ts';
import { startLoopbackServer } from './server.ts';
import { slateOnly } from './slate-only.ts';
import {
  isPermanent,
  storageCodeOf,
  type StorageCode,
} from './storage-error.ts';
import { Store } from './store.ts';

const RETRY_MS = 1_000;
/** A longer wait would make the renderer show its slate. */
const DATABASE_TIMEOUT_MS = 100;

/** What tests replace. The command line always uses the system. */
export interface Environment {
  clock: ClockSource;
  disk: Disk;
}

export const systemEnvironment = (): Environment => ({
  clock: systemClockSource(),
  disk: systemDisk,
});

export function openContent(
  config: Config,
  disk: Disk,
  timeoutMs?: number,
): Content {
  mkdirSync(config.dataDirectory, { recursive: true });
  return {
    directory: config.dataDirectory,
    store: new Store(join(config.dataDirectory, 'agent.db'), timeoutMs),
    cache: new MediaCache(config.dataDirectory, disk),
    keys: pinKeys(config.manifestKeys),
    bindingId: config.bindingId,
  };
}

/** Imports a manifest without a service, also while the agent runs. */
export async function importManifest(
  config: Config,
  { clock, disk }: Environment,
  jws: string,
  source: MediaSource,
): Promise<VerifiedManifest> {
  let content: Content;
  try {
    content = openContent(config, disk);
  } catch (error) {
    throw asRejection(error) ?? error;
  }
  const { store } = content;
  try {
    // The agent owns the saved time. An import only reads it.
    const active = readSet(content, 'active');
    const trusted = new TrustedClock(
      clock,
      { clock: () => store.clock(), saveClock: () => true },
      () => earliestTime(Date.parse(config.buildTime), active),
    );
    return await activateManifest(content, jws, source, trusted.now());
  } finally {
    store.close();
  }
}

export interface RunningAgent {
  server: Server;
  stop(): Promise<void>;
}

/**
 * Runs the player and its loopback server until `stop`. While the player cannot
 * start, the server shows the slate and the start is repeated.
 */
export async function startAgent(
  config: Config,
  environment: Environment,
  log: Log,
): Promise<RunningAgent> {
  let isStopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: { content: Content; player: Player } | null = null;
  let failure: StorageCode | 'start-failed' | null = null;
  const slate = slateOnly();
  let playback: Playback = slate;

  const wake = (work: () => void, delayMs: number) => {
    clearTimeout(timer);
    if (!isStopped) timer = setTimeout(work, delayMs);
  };

  async function start(): Promise<void> {
    let opened: Content | null = null;
    try {
      opened = openContent(config, environment.disk, DATABASE_TIMEOUT_MS);
      const player = new Player({
        content: opened,
        journal: new Journal(opened.store),
        clock: environment.clock,
        buildTimeMs: Date.parse(config.buildTime),
        schedule: evaluateSchedule,
        wake: (delayMs) => {
          wake(step, delayMs);
        },
        log,
      });
      const step = () => {
        try {
          player.step();
        } catch (error) {
          // Without a new state the renderer shows its slate. Keep trying.
          log('step-failed', { message: messageOf(error) });
          wake(step, RETRY_MS);
        }
      };
      await player.load();
      if (isStopped) return opened.store.close();
      if (failure !== null) {
        opened.store.reportProblem('storage', {
          code: failure,
          generation: null,
          atMs: player.now(),
        });
      }
      running = { content: opened, player };
      playback = player;
      slate.stop();
      step();
    } catch (error) {
      opened?.store.close();
      const code = storageCodeOf(error);
      if ((code ?? 'start-failed') !== failure) {
        failure = code ?? 'start-failed';
        log(failure, { message: messageOf(error) });
      }
      if (!isPermanent(code)) wake(() => void start(), RETRY_MS);
    }
  }

  await start();
  const server = await startLoopbackServer({
    ...config,
    playback: {
      connect: (connection) => playback.connect(connection),
      disconnect: (connection) => playback.disconnect(connection),
      progress: (report) => playback.progress(report),
      outcome: (report) => playback.outcome(report),
      media: (digest) => playback.media(digest),
    },
    log,
  });
  log('ready', { port: config.port });
  return {
    server,
    async stop() {
      if (isStopped) return;
      isStopped = true;
      clearTimeout(timer);
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
      running?.player.stop();
      running?.content.store.close();
    },
  };
}
