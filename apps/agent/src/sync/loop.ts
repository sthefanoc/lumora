import { MAX_WAIT_MS, RevokedError, ServiceError } from './client.ts';

const FIRST_RETRY_MS = 5_000;
/** An administrator is about to confirm the device. */
const PENDING_MS = 10_000;

export interface LoopOptions {
  /** Does one round of work and returns the time until the next one. */
  run: (signal: AbortSignal) => Promise<number>;
  onFailure: (error: unknown) => void;
  onSuccess: () => void;
  /** The device must stop to use its identity. The loop has ended. */
  onRevoked: () => void;
  /** From 0 to 1. */
  random: () => number;
}

/** Repeats work. After failures it waits longer each time, up to 5 minutes. */
export class Loop {
  readonly #options: LoopOptions;
  #failures = 0;
  #isStopped = false;
  #retryAt = 0;
  #isDue = false;
  #round = new AbortController();
  #endSleep: () => void = () => {};
  readonly #done: Promise<void>;

  constructor(options: LoopOptions) {
    this.#options = options;
    this.#done = this.#start();
  }

  /** The next round starts at once, or after the current one. */
  nudge(): void {
    this.#isDue = true;
    this.#endSleep();
  }

  /** Forgets the failures and any request that waits on an old connection. */
  restart(): void {
    this.#failures = 0;
    this.nudge();
    this.#round.abort();
  }

  /** Ends the wait after a failure, because the service answers again. */
  retry(): void {
    if (this.#failures === 0) return;
    this.#failures = 0;
    this.nudge();
  }

  /** The next failure counts as the first one. */
  resetFailures(): void {
    this.#failures = 0;
  }

  async stop(): Promise<void> {
    this.#isStopped = true;
    this.restart();
    await this.#done;
  }

  async #start(): Promise<void> {
    // The caller first finishes its own construction.
    await Promise.resolve();
    while (!this.#isStopped) {
      // A wake-up can end local backoff, never a server rate limit.
      const remaining = this.#retryAt - performance.now();
      if (remaining > 0) {
        await this.#sleep(Math.ceil(remaining));
        continue;
      }
      this.#isDue = false;
      const round = (this.#round = new AbortController());
      let delayMs: number;
      try {
        delayMs = await this.#options.run(round.signal);
        this.#failures = 0;
        this.#options.onSuccess();
      } catch (error) {
        if (error instanceof RevokedError) {
          this.#options.onRevoked();
          return;
        }
        if (error instanceof ServiceError && error.retryAfterMs > 0) {
          this.#retryAt = performance.now() + error.retryAfterMs;
        }
        if (round.signal.aborted) continue;
        delayMs = this.#delayAfter(error);
        this.#options.onFailure(error);
      }
      if (!this.#isDue && !this.#isStopped) await this.#sleep(delayMs);
    }
  }

  /** Random, so that players do not return together after an outage. */
  #delayAfter(error: unknown): number {
    this.#failures += 1;
    if (error instanceof ServiceError && error.code === 'binding_pending') {
      return PENDING_MS;
    }
    const longest = Math.min(
      MAX_WAIT_MS,
      FIRST_RETRY_MS * 2 ** Math.min(this.#failures - 1, 10),
    );
    const delayMs = longest * (0.5 + this.#options.random() / 2);
    return error instanceof ServiceError
      ? Math.max(delayMs, error.retryAfterMs)
      : delayMs;
  }

  #sleep(delayMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, delayMs);
      this.#endSleep = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}
