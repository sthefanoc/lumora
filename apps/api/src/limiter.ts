import { serviceBusy } from './errors.ts';

/**
 * Lets a few pieces of work with the same key run at a time. The others wait in
 * order, and fail after `waitMs`.
 */
export class Limiter {
  readonly #limit: number;
  readonly #waitMs: number;
  readonly #entries = new Map<
    string,
    { running: number; waiting: (() => void)[] }
  >();

  constructor(limit: number, waitMs: number) {
    this.#limit = limit;
    this.#waitMs = waitMs;
  }

  async run<T>(key: string, work: () => Promise<T>): Promise<T> {
    await this.#start(key);
    try {
      return await work();
    } finally {
      this.#end(key);
    }
  }

  #start(key: string): Promise<void> {
    const entry = this.#entries.get(key) ?? { running: 0, waiting: [] };
    this.#entries.set(key, entry);
    if (entry.running < this.#limit) {
      entry.running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const start = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        entry.waiting.splice(entry.waiting.indexOf(start), 1);
        reject(serviceBusy());
      }, this.#waitMs);
      entry.waiting.push(start);
    });
  }

  /** Hands the place to the next one that waits. */
  #end(key: string): void {
    const entry = this.#entries.get(key)!;
    const next = entry.waiting.shift();
    if (next) next();
    else if ((entry.running -= 1) === 0) this.#entries.delete(key);
  }
}
