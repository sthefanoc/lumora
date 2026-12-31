import {
  loopbackPaths,
  outcomeReportSchema,
  progressReportSchema,
  type OutcomeReport,
} from '@lumora/contracts';
import { chromium, type Browser, type Page } from '@playwright/test';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Config } from '@lumora/agent/src/config.ts';
import { pair, type Pairing } from '@lumora/agent/src/sync/identity.ts';

/** What the page itself knew about one play. */
export interface SeenPlay {
  /** First progress report, on the clock of the host. */
  seenMs: number;
  /** The agent process that showed it. */
  run: number;
  outcome: OutcomeReport | null;
  /** The process and the status that answered the outcome. */
  answer: { run: number; status: number } | null;
}

/**
 * A player as on the device: the real page in Chromium and the agent in a
 * process that can be killed. It notes what the page reports, independently of
 * the agent.
 */
export class Screen {
  readonly root = mkdtempSync(join(tmpdir(), 'lumora-screen-'));
  readonly plays = new Map<string, SeenPlay>();
  readonly log: { event: string; [detail: string]: unknown }[] = [];
  run = 0;
  #config: Config;
  #agent: ChildProcess | null = null;
  #browser: Browser | null = null;
  #page: Page | null = null;

  constructor(
    service: NonNullable<Config['service']>,
    manifestKeys: Config['manifestKeys'],
  ) {
    this.#config = {
      dataDirectory: join(this.root, 'data'),
      rendererDirectory: join(this.root, 'renderer'),
      port: 0,
      service,
      softwareVersion: 'sync-test',
      buildTime: new Date(Date.now() - 24 * 60 * 60_000).toISOString(),
      manifestKeys,
    };
  }

  async prepare(code: string): Promise<Pairing> {
    await promisify(execFile)(
      'pnpm',
      ['exec', 'vite', 'build', '--outDir', this.#config.rendererDirectory],
      {
        cwd: fileURLToPath(new URL('../../../apps/renderer', import.meta.url)),
      },
    );
    // The page needs the same address after every start.
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    this.#config.port = (server.address() as AddressInfo).port;
    server.close();
    this.#browser = await chromium.launch();
    return pair(this.#config.dataDirectory, this.#config.service!, code);
  }

  async start(): Promise<void> {
    this.run += 1;
    const agent = spawn(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        fileURLToPath(new URL('agent-process.ts', import.meta.url)),
        JSON.stringify(this.#config),
      ],
      { stdio: ['ignore', 'pipe', 'inherit', 'ipc'] },
    );
    this.#agent = agent;
    let rest = '';
    const ready = new Promise<void>((resolve, reject) => {
      agent.once('exit', () => {
        reject(new Error('The agent ended'));
      });
      agent.stdout!.on('data', (chunk: Buffer) => {
        const lines = (rest + chunk.toString()).split('\n');
        rest = lines.pop()!;
        for (const line of lines) {
          const entry = JSON.parse(line) as (typeof this.log)[number];
          this.log.push(entry);
          if (entry.event === 'ready') resolve();
        }
      });
    });
    await ready;
  }

  async kill(): Promise<void> {
    const agent = this.#agent;
    this.#agent = null;
    if (!agent || agent.exitCode !== null || agent.signalCode !== null) return;
    const ended = once(agent, 'exit');
    agent.kill('SIGKILL');
    await ended;
    // The last requests of the page still belong to this run.
    await delay(200);
  }

  send(message: 'network-returns' | 'disk-full'): void {
    this.#agent?.send(message);
  }

  /** Opens the page. An open one goes away without a word, as in a crash. */
  async openPage(): Promise<void> {
    await this.#page?.context().close();
    const context = await this.#browser!.newContext({
      viewport: { width: 540, height: 960 },
    });
    const page = (this.#page = await context.newPage());
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname === loopbackPaths.progress) {
        const { playId } = progressReportSchema.parse(request.postDataJSON());
        if (playId !== null) this.#see(playId);
      }
      if (pathname === loopbackPaths.outcome) {
        const report = outcomeReportSchema.parse(request.postDataJSON());
        this.#see(report.playId).outcome = report;
      }
    });
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      if (pathname !== loopbackPaths.outcome) return;
      const { playId } = outcomeReportSchema.parse(
        response.request().postDataJSON(),
      );
      this.#see(playId).answer ??= {
        run: this.run,
        status: response.status(),
      };
    });
    await page.goto(`http://127.0.0.1:${this.#config.port}/`);
  }

  #see(playId: string): SeenPlay {
    let play = this.plays.get(playId);
    if (!play) {
      play = { seenMs: Date.now(), run: this.run, outcome: null, answer: null };
      this.plays.set(playId, play);
    }
    return play;
  }

  count(outcome: OutcomeReport['outcome'], run = this.run): number {
    return [...this.plays.values()].filter(
      (play) => play.outcome?.outcome === outcome && play.answer?.run === run,
    ).length;
  }

  async remove(): Promise<void> {
    await this.kill();
    await this.#browser?.close();
    rmSync(this.root, { recursive: true, force: true });
  }
}
