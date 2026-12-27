import {
  loopbackPaths,
  PROGRESS_INTERVAL_MS,
  type OutcomeReport,
  type ProgressReport,
} from '@lumora/contracts';

const RETRY_MS = 1_000;
const TIMEOUT_MS = 2_000;
/** Half the limit, so that one lost report does not exceed it. */
const INTERVAL_MS = PROGRESS_INTERVAL_MS / 2;

/** Resolves to false when the agent did not answer and a retry makes sense. */
export type Post = (path: string, body: unknown) => Promise<boolean>;

const post: Post = async (path, body) => {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.status < 500;
  } catch {
    return false;
  }
};

export class Reporter {
  readonly #post: Post;
  readonly #outcomes: OutcomeReport[] = [];
  #sendingOutcome = false;
  #sendingProgress = false;
  #subject = '';
  #nextProgressAt = 0;

  constructor(send: Post = post) {
    this.#post = send;
  }

  /** Call on every animation frame. It sends only what is due. */
  frame(at: number, progress: ProgressReport): void {
    const subject = `${progress.sequence} ${progress.playId}`;
    const isDue = subject !== this.#subject || at >= this.#nextProgressAt;
    if (!isDue || this.#sendingProgress) return;

    this.#subject = subject;
    this.#nextProgressAt = at + INTERVAL_MS;
    this.#sendingProgress = true;
    void this.#post(loopbackPaths.progress, progress).then((delivered) => {
      this.#sendingProgress = false;
      // A retry carries the newer position.
      if (!delivered) this.#nextProgressAt = at + RETRY_MS;
    });
  }

  outcome(report: OutcomeReport): void {
    this.#outcomes.push(report);
    void this.#sendOutcomes();
  }

  /** In order. An unanswered report is repeated before the next one. */
  async #sendOutcomes(): Promise<void> {
    if (this.#sendingOutcome) return;
    this.#sendingOutcome = true;
    for (;;) {
      const report = this.#outcomes[0];
      if (!report) break;
      if (await this.#post(loopbackPaths.outcome, report)) {
        this.#outcomes.shift();
      } else {
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
    this.#sendingOutcome = false;
  }
}
