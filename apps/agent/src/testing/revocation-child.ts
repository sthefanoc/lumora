import type { AddressInfo } from 'node:net';
import { startAgent } from '../agent.ts';
import type { Config } from '../config.ts';
import { diskFaults } from './disk-faults.ts';
import { SimulatedClock, simulatedDisk } from './device.ts';

/**
 * Runs the agent, whose service refuses it as revoked, and kills it after a
 * number of removals. Only the revocation test starts this program.
 *
 * Arguments: configuration, trusted time, fault of the disk from the revocation
 * on, and the number of the removal, or 0 to continue.
 */
const [, , config = '', time, fault, stop] = process.argv;
const write = (event: string, details: object = {}) => {
  process.stdout.write(`${JSON.stringify({ event, ...details })}\n`);
};

let isRevoked = false;
let removals = 0;
diskFaults.onRemoved = (path) => {
  if (!isRevoked) return;
  removals += 1;
  write('removed', { path });
  if (removals === Number(stop)) process.kill(process.pid, 'SIGKILL');
};

const clock = new SimulatedClock(Number(time));
clock.synchronize(Number(time));
const agent = await startAgent(
  JSON.parse(config) as Config,
  { clock, disk: simulatedDisk(), watchNetwork: () => () => {} },
  (event, details) => {
    if (event === 'revoked') {
      isRevoked = true;
      diskFaults.isFull = fault === 'full';
      diskFaults.isReadOnly = fault === 'read-only';
    }
    write(event, details);
  },
);
write('listening', { port: (agent.server.address() as AddressInfo).port });
