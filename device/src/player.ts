import { loopbackPaths } from '@lumora/contracts';
import {
  startAgent,
  type Environment,
  type RunningAgent,
} from '@lumora/agent/src/agent.ts';
import type { Config } from '@lumora/agent/src/config.ts';
import { messageOf, type Log } from '@lumora/agent/src/log.ts';
import { monotonicMs, writeStatus } from './status.ts';

const STATUS_INTERVAL_MS = 1_000;

/**
 * Runs the agent and records for the supervisor whether the agent responds and
 * whether the page still draws frames. It only observes the requests that the
 * agent has already checked and answered.
 */
export async function runPlayer(
  config: Config,
  environment: Environment,
  statusFile: string,
  log: Log,
): Promise<RunningAgent> {
  const agent = await startAgent(config, environment, log);
  const pages = new Set<object>();
  let progressAtMs: number | null = null;
  let disconnectedAtMs: number | null = monotonicMs();
  let failure: string | null = null;

  const publish = () => {
    try {
      writeStatus(statusFile, {
        pid: process.pid,
        aliveAtMs: monotonicMs(),
        progressAtMs,
        disconnectedAtMs,
      });
      failure = null;
    } catch (error) {
      const message = messageOf(error);
      if (message !== failure) log('status-failed', { message });
      failure = message;
    }
  };

  agent.server.on('request', (request, response) => {
    if (request.url === loopbackPaths.progress) {
      response.once('finish', () => {
        if (response.statusCode === 204) progressAtMs = monotonicMs();
      });
    }
    // The agent has already sent the headers of an accepted stream.
    if (
      request.url === loopbackPaths.state &&
      response.headersSent &&
      response.statusCode === 200
    ) {
      pages.add(response);
      disconnectedAtMs = null;
      publish();
      response.once('close', () => {
        pages.delete(response);
        if (pages.size > 0) return;
        disconnectedAtMs = monotonicMs();
        publish();
      });
    }
  });

  publish();
  const timer = setInterval(publish, STATUS_INTERVAL_MS);
  return {
    server: agent.server,
    async stop() {
      clearInterval(timer);
      await agent.stop();
    },
  };
}
