import { randomInt } from 'node:crypto';
import { STATE_INTERVAL_MS } from '@lumora/contracts';
import { createSlate } from '@lumora/schedule';
import type { Connection, Playback } from './player.ts';
import { UNKNOWN_VENUE } from './store.ts';

/**
 * Stands in for the player while its database cannot be used. Without the
 * generation history no manifest may be trusted.
 */
export function slateOnly(): Playback & { stop(): void } {
  const sequence = randomInt(1, 2 ** 47);
  let current: Connection | null = null;
  let timer: NodeJS.Timeout | undefined;
  const send = () => {
    current?.send({
      ...createSlate('no-valid-set', Date.now(), UNKNOWN_VENUE),
      sequence,
    });
  };
  const disconnect = (connection: Connection) => {
    if (connection !== current) return;
    clearInterval(timer);
    current = null;
  };
  return {
    connect(connection) {
      current?.close();
      clearInterval(timer);
      current = connection;
      timer = setInterval(send, STATE_INTERVAL_MS);
      send();
    },
    disconnect,
    progress: () => {},
    outcome: () => true,
    media: () => Promise.resolve(null),
    /** Ends the connection, so that the renderer opens one to the player. */
    stop() {
      clearInterval(timer);
      current?.close();
    },
  };
}
