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
import { Rejection } from './rejection.ts';
import { startLoopbackServer } from './server.ts';
import { slateOnly } from './slate-only.ts';
import {
  isPermanent,
  storageCodeOf,
  type StorageCode,
} from './storage-error.ts';
import { Store } from './store.ts';
import type { Service } from './sync/client.ts';
import {
  readIdentity,
  removeContent,
  removeIdentity,
  writeIdentity,
  type Identity,
} from './sync/identity.ts';
import { watchNetwork } from './sync/network.ts';
import { Sync } from './sync/sync.ts';

const RETRY_MS = 1_000;
/** A longer wait would make the renderer show its slate. */
const DATABASE_TIMEOUT_MS = 100;

/** What tests replace. The command line always uses the system. */
export interface Environment {
  clock: ClockSource;
  disk: Disk;
  /** Calls back when a network returns. The result ends that. */
  watchNetwork: (onReturn: () => void) => () => void;
}

export const systemEnvironment = (): Environment => ({
  clock: systemClockSource(),
  disk: systemDisk,
  watchNetwork,
});

export function openContent(
  config: Config,
  disk: Disk,
  timeoutMs?: number,
): Content {
  mkdirSync(config.dataDirectory, { recursive: true });
  const bindingId = config.bindingId ?? pairedBinding(config.dataDirectory);
  if (bindingId === null) {
    throw new Rejection('not-paired', 'The player has no binding');
  }
  return {
    directory: config.dataDirectory,
    store: new Store(join(config.dataDirectory, 'agent.db'), timeoutMs),
    cache: new MediaCache(config.dataDirectory, disk),
    keys: pinKeys(config.manifestKeys),
    bindingId,
  };
}

function pairedBinding(directory: string): string | null {
  return readIdentity(directory)?.bindingId ?? null;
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

interface Session {
  /** Null when the storage cannot be used. */
  playback: { content: Content; journal: Journal; player: Player } | null;
  sync: Sync | null;
  stop(): void;
}

export interface RunningAgent {
  server: Server;
  stop(): Promise<void>;
}

/**
 * Runs the player, its loopback server and the synchronization until `stop`.
 * While the player cannot start or is not paired, the server shows the slate
 * and the start is repeated.
 */
export async function startAgent(
  config: Config,
  environment: Environment,
  log: Log,
): Promise<RunningAgent> {
  let isStopped = false;
  let running: Session | null = null;
  let timer: NodeJS.Timeout | undefined;
  let failure: StorageCode | 'start-failed' | null = null;
  let isWaiting = false;
  /** Known here even when the disk refuses to remove the identity. */
  let revokedBinding: string | null = null;
  const slate = slateOnly();
  let playback: Playback = slate;
  let starting: Promise<void> = Promise.resolve();

  const startAfter = (delayMs: number) => {
    clearTimeout(timer);
    if (isStopped) return;
    timer = setTimeout(() => {
      starting = start();
    }, delayMs);
  };

  async function start(): Promise<void> {
    let identity: Identity | null = null;
    let session: Session;
    try {
      if (config.service) {
        identity = readIdentity(config.dataDirectory);
        if (identity?.bindingId === revokedBinding) {
          removeIdentity(config.dataDirectory);
          identity = null;
        }
        if (!identity) {
          if (removeContent(config.dataDirectory)) log('content-removed');
          if (!isWaiting) log('not-paired');
          isWaiting = true;
          return startAfter(RETRY_MS);
        }
        isWaiting = false;
      }
      session = await startPlayer(
        openContent(config, environment.disk, DATABASE_TIMEOUT_MS),
      );
    } catch (error) {
      const code = storageCodeOf(error) ?? 'start-failed';
      if (code !== failure) {
        failure = code;
        log(code, { message: messageOf(error) });
      }
      if (code === 'start-failed' || !isPermanent(code)) {
        return startAfter(RETRY_MS);
      }
      // Only new provisioning helps. The service can still learn about it.
      if (!identity) return;
      session = { playback: null, sync: null, stop: () => {} };
    }
    if (isStopped) return session.stop();
    running = session;
    if (config.service && identity) {
      connect(session, config.service, identity);
    }
  }

  async function startPlayer(content: Content): Promise<Session> {
    let wakeTimer: NodeJS.Timeout | undefined;
    let isActive = true;
    const end = () => {
      isActive = false;
      clearTimeout(wakeTimer);
    };
    const wake = (delayMs: number) => {
      clearTimeout(wakeTimer);
      if (isActive) wakeTimer = setTimeout(step, delayMs);
    };
    const step = () => {
      try {
        player.step();
      } catch (error) {
        // Without a new state the renderer shows its slate. Keep trying.
        log('step-failed', { message: messageOf(error) });
        wake(RETRY_MS);
      }
    };
    let player: Player;
    let journal: Journal;
    const session: Session = {
      playback: null,
      sync: null,
      stop() {
        end();
        player.release();
        player.stop();
        content.store.close();
      },
    };
    try {
      journal = new Journal(content.store);
      player = new Player({
        content,
        journal,
        clock: environment.clock,
        buildTimeMs: Date.parse(config.buildTime),
        schedule: evaluateSchedule,
        wake,
        // The activation receipt should not wait for the next heartbeat.
        onSelected: () => session.sync?.report(),
        log,
      });
      await player.load();
    } catch (error) {
      end();
      content.store.close();
      throw error;
    }
    session.playback = { content, journal, player };
    if (isStopped) return session;
    if (failure !== null) {
      content.store.reportProblem('storage', {
        code: failure,
        generation: null,
        atMs: player.now(),
      });
      failure = null;
    }
    playback = player;
    slate.stop();
    step();
    return session;
  }

  /** Whether no later pairing replaced the identity. */
  function isCurrent({ bindingId }: Identity): boolean {
    try {
      return readIdentity(config.dataDirectory)?.bindingId === bindingId;
    } catch {
      return true;
    }
  }

  function connect(
    session: Session,
    service: Service,
    identity: Identity,
  ): void {
    const { dataDirectory } = config;
    let isAccepted = identity.state === 'current';
    let hasEnded = false;
    /** Shows the slate at once, and starts again when nothing uses the files. */
    const end = () => {
      if (hasEnded || isStopped) return;
      hasEnded = true;
      clearInterval(watch);
      playback = slate;
      session.playback?.player.release();
      starting = (async () => {
        await session.sync?.stop();
        if (running === session) running = null;
        try {
          session.stop();
        } catch (error) {
          log('stop-failed', { message: messageOf(error) });
        }
        await start();
      })();
    };
    // Until the confirmation the operator can claim another code.
    const watch = setInterval(() => {
      if (!isAccepted && !isCurrent(identity)) end();
    }, RETRY_MS);
    const stop = session.stop.bind(session);
    session.stop = () => {
      clearInterval(watch);
      stop();
    };
    session.sync = new Sync({
      service,
      identity,
      softwareVersion: config.softwareVersion,
      playback: session.playback,
      failure: session.playback ? null : failure,
      dataDirectory,
      clock: environment.clock,
      disk: environment.disk,
      watchNetwork: environment.watchNetwork,
      onAccepted() {
        if (isAccepted || !isCurrent(identity)) return;
        try {
          writeIdentity(dataDirectory, { ...identity, state: 'current' });
        } catch (error) {
          // Tried again with the next token.
          log('identity-not-saved', { message: messageOf(error) });
          return;
        }
        isAccepted = true;
        log('paired');
      },
      onRevoked() {
        log('revoked');
        revokedBinding = identity.bindingId;
        try {
          // At once, so that a power cut cannot bring the content back.
          if (isCurrent(identity)) removeIdentity(dataDirectory);
        } catch (error) {
          // Tried again before the next start.
          log('identity-not-removed', { message: messageOf(error) });
        }
        end();
      },
      log,
    });
  }

  starting = start();
  await starting;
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
      await starting;
      const session = running;
      await session?.sync?.stop();
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
      session?.stop();
    },
  };
}
