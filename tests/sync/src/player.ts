import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  startAgent,
  type Environment,
  type RunningAgent,
} from '@lumora/agent/src/agent.ts';
import type { Config } from '@lumora/agent/src/config.ts';
import { systemDisk } from '@lumora/agent/src/disk.ts';
import { Journal } from '@lumora/agent/src/journal.ts';
import { Store } from '@lumora/agent/src/store.ts';
import { pair, type Pairing } from '@lumora/agent/src/sync/identity.ts';
import { displayStateSchema, type DisplayState } from '@lumora/contracts';

const TOTAL_BYTES = 1e10;

/**
 * The agent of the repository in this process, with a page that only reads the
 * states. The clocks, the size of the disk and the news of a returned network
 * are simulated.
 */
export class ConnectedPlayer {
  readonly root = mkdtempSync(join(tmpdir(), 'lumora-sync-'));
  readonly data = join(this.root, 'data');
  readonly log: { event: string; [detail: string]: unknown }[] = [];
  readonly states: DisplayState[] = [];
  /** Error of the clock of the device. */
  skewMs = 0;
  freeBytes = 0.9 * TOTAL_BYTES;
  readonly #config: Config;
  #onReturn = new Set<() => void>();
  #agent: RunningAgent | null = null;
  #page: Promise<void> | null = null;

  constructor(
    service: NonNullable<Config['service']>,
    manifestKeys: Config['manifestKeys'],
  ) {
    const rendererDirectory = join(this.root, 'renderer');
    mkdirSync(rendererDirectory);
    writeFileSync(join(rendererDirectory, 'index.html'), '<!doctype html>');
    this.#config = {
      dataDirectory: this.data,
      rendererDirectory,
      port: 0,
      service,
      softwareVersion: 'sync-test',
      buildTime: new Date(Date.now() - 24 * 60 * 60_000).toISOString(),
      manifestKeys,
    };
  }

  pair(code: string): Promise<Pairing> {
    return pair(this.data, this.#config.service!, code);
  }

  async start(): Promise<void> {
    const wallMs = () => Date.now() + this.skewMs;
    const synchronizedMs = wallMs();
    const environment: Environment = {
      clock: {
        bootId: 'sync-test',
        wallMs,
        monotonicMs: () => performance.now(),
        synchronizedMs: () => synchronizedMs,
        rtcMs: () => null,
      },
      disk: {
        ...systemDisk,
        space: () =>
          Promise.resolve({ total: TOTAL_BYTES, available: this.freeBytes }),
      },
      watchNetwork: (onReturn) => {
        this.#onReturn.add(onReturn);
        return () => this.#onReturn.delete(onReturn);
      },
    };
    this.#agent = await startAgent(
      this.#config,
      environment,
      (event, details) => this.log.push({ event, ...details }),
    );
    this.#page = this.#read();
  }

  get #address(): string {
    const { port } = this.#agent!.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  /** Reads states like the page, which connects again after every end. */
  async #read(): Promise<void> {
    while (this.#agent) {
      try {
        const response = await fetch(`${this.#address}/v1/state`);
        let text = '';
        for await (const chunk of response.body!.pipeThrough(
          new TextDecoderStream(),
        )) {
          const events = (text + chunk).split('\n\n');
          text = events.pop()!;
          for (const event of events) {
            this.states.push(
              displayStateSchema.parse(JSON.parse(event.slice(6))),
            );
          }
        }
      } catch {
        // The agent stops, or replaces its player.
      }
    }
  }

  get state(): DisplayState | undefined {
    return this.states.at(-1);
  }

  networkReturns(): void {
    for (const onReturn of [...this.#onReturn]) onReturn();
  }

  media(digest: string): Promise<Response> {
    return fetch(`${this.#address}/media/${digest}`);
  }

  has(event: string, details: object = {}): boolean {
    return this.count(event, details) > 0;
  }

  count(event: string, details: object = {}): number {
    return this.log.filter(
      (entry) =>
        entry.event === event &&
        Object.entries(details).every(([name, value]) => entry[name] === value),
    ).length;
  }

  /** Uses the database of the stopped agent. */
  withJournal<T>(work: (journal: Journal, store: Store) => T): T {
    const store = new Store(join(this.data, 'agent.db'));
    try {
      return work(new Journal(store), store);
    } finally {
      store.close();
    }
  }

  files(): string[] {
    return readdirSync(this.data, { recursive: true }) as string[];
  }

  async stop(): Promise<void> {
    const agent = this.#agent;
    this.#agent = null;
    await agent?.stop();
    await this.#page;
  }

  async remove(): Promise<void> {
    await this.stop();
    rmSync(this.root, { recursive: true, force: true });
  }
}
