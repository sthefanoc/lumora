import type { Server } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateSchedule } from '@lumora/schedule';
import {
  activateManifest,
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
import { Store } from './store.ts';

/** What tests replace. The command line always uses the system. */
export interface Environment {
  clock: ClockSource;
  disk: Disk;
}

export const systemEnvironment = (): Environment => ({
  clock: systemClockSource(),
  disk: systemDisk,
});

export function openContent(config: Config, disk: Disk): Content {
  mkdirSync(config.dataDirectory, { recursive: true });
  return {
    directory: config.dataDirectory,
    store: new Store(join(config.dataDirectory, 'agent.db')),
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
  const content = openContent(config, disk);
  const { store } = content;
  try {
    // The agent owns the saved time. An import only reads it.
    const active = readSet(content, 'active');
    const trusted = new TrustedClock(
      clock,
      { clock: () => store.clock(), saveClock: () => {} },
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

/** Runs the player and its loopback server until `stop`. */
export async function startAgent(
  config: Config,
  environment: Environment,
  log: Log,
): Promise<RunningAgent> {
  let content: Content | null = null;
  let timer: NodeJS.Timeout | undefined;
  let isStopped = false;
  let playback: Playback;
  try {
    content = openContent(config, environment.disk);
    const player = new Player({
      content,
      journal: new Journal(content.store),
      clock: environment.clock,
      buildTimeMs: Date.parse(config.buildTime),
      schedule: evaluateSchedule,
      wake,
      log,
    });
    await player.load();
    playback = player;

    function wake(delayMs: number) {
      clearTimeout(timer);
      if (!isStopped) timer = setTimeout(step, delayMs);
    }
    function step() {
      try {
        player.step();
      } catch (error) {
        // Without a new state the renderer shows its slate. Keep trying.
        log('step-failed', { message: messageOf(error) });
        wake(1_000);
      }
    }
    step();
  } catch (error) {
    clearTimeout(timer);
    content?.store.close();
    content = null;
    log('storage-failed', { message: messageOf(error) });
    playback = slateOnly();
  }

  const server = await startLoopbackServer({ ...config, playback, log });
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
      content?.store.close();
    },
  };
}
