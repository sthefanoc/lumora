import { chromium, expect, type Browser, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locale } from '@lumora/contracts';
import { createTranslator, playerMessages } from '@lumora/i18n';
import {
  BINDING,
  HOUR,
  labKey,
  LOCALES,
  writeSchedule,
  type Schedule,
  type ScheduleOptions,
} from '../src/schedules.ts';
import type { Stage } from '../src/staged-import.ts';
import { writeControl, type Control } from './clock.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export const slateOf = (locale: Locale) =>
  createTranslator(playerMessages, locale)('slate');

/** One entry for each time the visible text changed. */
interface Change {
  /** Time of the host after the frame was drawn. */
  atMs: number;
  text: string;
}

/**
 * SIMULATED device: the agent, the supervisor and the renderer in Chromium run
 * as processes on Linux. A boot starts them again with a new boot ID.
 */
export class SimulatedDevice {
  readonly locale: Locale;
  readonly root = mkdtempSync(join(tmpdir(), 'lumora-simulation-'));
  /** Start of every lease. */
  readonly startMs = Math.floor(Date.now() / 1000) * 1000;
  readonly #key = labKey();
  readonly #control: Control = {
    bootId: randomUUID(),
    offsetMs: 0,
    rtcMs: 0,
  };
  /** Rate of the RTC relative to the system clock. */
  rtcDriftPpm = 0;
  #generation = 0;
  #boots = 0;
  #agentPort = 0;
  #debugPort = 0;
  #player: ChildProcess | null = null;
  #kiosk: ChildProcess | null = null;
  #browser: Browser | null = null;
  readonly logs: { source: string; event: string; code?: string }[] = [];

  constructor(locale: Locale) {
    this.locale = locale;
  }

  async prepare(): Promise<void> {
    [this.#agentPort, this.#debugPort] = [await freePort(), await freePort()];
    writeFileSync(
      join(this.root, 'agent.json'),
      JSON.stringify({
        dataDirectory: 'data',
        rendererDirectory: here('../../../apps/renderer/dist'),
        port: this.#agentPort,
        bindingId: BINDING,
        softwareVersion: 'simulation',
        buildTime: new Date(this.startMs - 24 * HOUR).toISOString(),
        manifestKeys: [this.#key.jwk],
      }),
    );
    this.#saveControl();
  }

  /** Time after the start of the lease, on the clock of the device. */
  get elapsedMs(): number {
    return Date.now() + this.#control.offsetMs - this.startMs;
  }

  options(): ScheduleOptions {
    this.#generation += 1;
    const { locale, startMs } = this;
    return { locale, startMs, generation: this.#generation };
  }

  /** Lets time pass at once, on all clocks. */
  skipTo(elapsedMs: number): void {
    const ms = elapsedMs - this.elapsedMs;
    if (ms < 0) throw new Error(`Already at ${this.elapsedMs} ms`);
    this.#control.offsetMs += ms;
    this.#drift(ms);
    this.#saveControl();
  }

  /** Whether the hardware clock is valid at the next boot. */
  setHardwareClock(isValid: boolean): void {
    this.#control.rtcMs = isValid ? 0 : null;
    this.#saveControl();
  }

  async import(
    value: Schedule,
    { stage, full = false }: { stage?: Stage; full?: boolean } = {},
    spoil: (directory: string) => void = () => {},
  ): Promise<{ signal: string | null; event: string | undefined }> {
    const directory = join(this.root, `schedule-${value.payload.generation}`);
    writeSchedule(directory, value, this.#key);
    spoil(directory);
    const child = this.#spawn('import', [
      `--schedule=${directory}`,
      ...(stage ? [`--stage=${stage}`] : []),
      ...(full ? ['--full'] : []),
    ]);
    const signal = await new Promise<string | null>((resolve) =>
      child.on('close', (_, name) => {
        resolve(name);
      }),
    );
    const last = this.logs.findLast(({ source }) => source === 'import');
    return {
      signal,
      event: signal ? undefined : (last?.code ?? last?.event),
    };
  }

  /** Starts the device without a network and returns when it began. */
  boot(): number {
    const { rtcMs } = this.#control;
    this.#control.bootId = randomUUID();
    if (rtcMs !== null) {
      // The image sets the system clock from the hardware clock.
      this.#control.offsetMs += rtcMs;
      this.#control.rtcMs = 0;
    }
    this.#saveControl();
    this.#boots += 1;
    // Processes of the last boot may still be ending, so /run gets a new name.
    mkdirSync(this.#run);
    const startedMs = Date.now();
    this.startPlayer();
    this.#kiosk = this.#spawn('kiosk', [
      '--',
      chromium.executablePath(),
      '--headless=new',
      '--no-sandbox',
      `--remote-debugging-port=${this.#debugPort}`,
      '--window-size=1080,1920',
      '--hide-scrollbars',
      '--no-first-run',
      '--disable-background-networking',
      `http://127.0.0.1:${this.#agentPort}/`,
    ]);
    return startedMs;
  }

  startPlayer(): void {
    this.#player = this.#spawn('player');
  }

  /** Cuts the power: nothing can clean up. */
  async cutPower(): Promise<void> {
    this.#browser = null;
    for (const child of [this.#kiosk, this.#player]) await end(child);
    // The supervisor could not end its browser, but a power cut would.
    await end(null, `--remote-debugging-port=${this.#debugPort}`);
    this.#kiosk = this.#player = null;
  }

  async killPlayer(): Promise<void> {
    await end(this.#player);
    // systemd removes the runtime directory of a service that ended.
    rmSync(join(this.#run, 'status.json'), { force: true });
  }

  signalPlayer(signal: NodeJS.Signals): void {
    this.#player?.kill(signal);
  }

  /** The page in the browser that the supervisor started. */
  async page(): Promise<Page> {
    const url = `http://127.0.0.1:${this.#debugPort}`;
    for (const endMs = Date.now() + 30_000; Date.now() < endMs;) {
      try {
        if (!this.#browser?.isConnected()) {
          this.#browser = await chromium.connectOverCDP(url);
        }
        const page = this.#browser.contexts()[0]?.pages()[0];
        if (page?.url().startsWith('http://127.0.0.1')) return page;
      } catch {
        this.#browser = null;
      }
      await sleep(50);
    }
    throw new Error('The browser did not start');
  }

  /** Text of the page without its line breaks, or null without a page. */
  async text(): Promise<string | null> {
    try {
      const page = await this.page();
      return await page.evaluate(() =>
        document.body.innerText.replace(/\s+/g, ' '),
      );
    } catch {
      return null;
    }
  }

  async waitForText(text: string, timeout = 30_000): Promise<void> {
    await expect.poll(() => this.text(), { timeout }).toContain(text);
  }

  /** Records from now on when the visible text changes. */
  async watch(): Promise<() => Promise<Change[]>> {
    const page = await this.page();
    await page.evaluate(() => {
      const changes: Change[] = [];
      let last: string | null = null;
      const look = () => {
        const text = document.body.innerText.replace(/\s+/g, ' ');
        if (text !== last) {
          last = text;
          // Two frames later the change has been drawn.
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              changes.push({ atMs: Date.now(), text });
            }),
          );
        }
        requestAnimationFrame(look);
      };
      look();
      Object.assign(window, { changes });
    });
    return () =>
      page.evaluate(() => (window as unknown as { changes: Change[] }).changes);
  }

  /** Milliseconds between an instant of the schedule and a host time. */
  after(elapsedMs: number, hostMs: number): number {
    return hostMs + this.#control.offsetMs - this.startMs - elapsedMs;
  }

  /** The browser never shows an error page of its own. */
  async expectOwnPage(): Promise<void> {
    const text = await this.text();
    if (text !== null) expect(text).not.toMatch(/ERR_|Aw, Snap/);
  }

  count(source: string, event: string): number {
    return this.logs.filter(
      (entry) => entry.source === source && entry.event === event,
    ).length;
  }

  get alert(): { code: string; failures: string[] } | null {
    const path = join(this.root, 'alert.json');
    return existsSync(path)
      ? (JSON.parse(readFileSync(path, 'utf8')) as {
          code: string;
          failures: string[];
        })
      : null;
  }

  async dispose(): Promise<void> {
    await this.cutPower();
    for (let attempt = 0; ; attempt += 1) {
      try {
        rmSync(this.root, { recursive: true, force: true });
        return;
      } catch (error) {
        // Processes that are ending can still write.
        if (attempt === 50) throw error;
        await sleep(100);
      }
    }
  }

  /** Stands for /run, which is empty after a boot. */
  get #run(): string {
    return join(this.root, `run-${this.#boots}`);
  }

  #drift(ms: number): void {
    if (this.#control.rtcMs !== null) {
      this.#control.rtcMs += (ms * this.rtcDriftPpm) / 1e6;
    }
  }

  #saveControl(): void {
    writeControl(join(this.root, 'clock.json'), this.#control);
  }

  #spawn(source: string, args: string[] = []): ChildProcess {
    const child = spawn(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        here('processes.ts'),
        source,
        `--root=${this.root}`,
        `--run=${this.#run}`,
        ...args,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    let rest = '';
    child.stdout.on('data', (chunk: Buffer) => {
      const lines = `${rest}${chunk.toString()}`.split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        this.logs.push({
          source,
          ...(JSON.parse(line) as { event: string }),
        });
      }
    });
    return child;
  }
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Ends a process, or every process with the argument, and waits for it. */
async function end(child: ChildProcess | null, argument?: string) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await closed;
  }
  if (argument === undefined) return;
  await new Promise((resolve) =>
    spawn('pkill', ['-KILL', '-f', '--', argument]).on('close', resolve),
  );
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export { LOCALES };
