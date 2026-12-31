import { startAgent } from '@lumora/agent/src/agent.ts';
import type { Config } from '@lumora/agent/src/config.ts';
import { systemDisk } from '@lumora/agent/src/disk.ts';
import { diskFaults } from '@lumora/agent/src/testing/disk-faults.ts';

/**
 * The agent in a process of its own, so that a test can kill it. The clock is
 * the one of the host and counts as synchronized. A full disk and the return of
 * the network are SIMULATED with a message from the test.
 */
const config = JSON.parse(process.argv[2]!) as Config;
let onReturn = () => {};
const synchronizedMs = Date.now();

process.on('message', (message) => {
  if (message === 'network-returns') onReturn();
  if (message === 'disk-full') diskFaults.isFull = true;
});
await startAgent(
  config,
  {
    clock: {
      bootId: 'sync-test',
      wallMs: () => Date.now(),
      // The same for every process of this boot.
      monotonicMs: () => Number(process.hrtime.bigint() / 1_000n) / 1_000,
      synchronizedMs: () => synchronizedMs,
      rtcMs: () => null,
    },
    disk: {
      ...systemDisk,
      space: () => Promise.resolve({ total: 1e10, available: 9e9 }),
    },
    watchNetwork: (callback) => {
      onReturn = callback;
      return () => {
        onReturn = () => {};
      };
    },
  },
  (event, details) => {
    process.stdout.write(`${JSON.stringify({ event, ...details })}\n`);
  },
);
