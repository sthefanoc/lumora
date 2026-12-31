const LEAD_MS = 2_000;
const TAIL_MS = 2_500;
const FREEZE_LEAD_MS = 300;
export const LIMIT_MS = 1_000;

export interface ExpiryOptions {
  untilMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** A picture of what the compositor shows, or its digest. */
  capture: () => Promise<string>;
  /** Suspends the agent, to measure the renderer alone. */
  freeze?: { stop: () => void; resume: () => void };
}

export interface ExpiryResult {
  /** The picture changed after the first and before the second time. */
  changedBetweenMs: [number, number] | null;
  captures: number;
  /** The latest possible time of the change is within the limit. */
  passed: boolean;
}

/**
 * Measures when the picture changes, in milliseconds after `until`. The
 * picture must not change for another reason in the seconds around it, so use
 * a schedule with one notice and no media, and avoid the change of a minute.
 */
export async function measureExpiry({
  untilMs,
  now,
  sleep,
  capture,
  freeze,
}: ExpiryOptions): Promise<ExpiryResult> {
  if (now() > untilMs - LEAD_MS) throw new Error('The end is too close');
  await sleep(untilMs - LEAD_MS - now());

  const before = await capture();
  let unchangedMs = -LEAD_MS;
  let captures = 1;
  let isFrozen = false;
  try {
    while (now() < untilMs + TAIL_MS) {
      if (freeze && !isFrozen && now() >= untilMs - FREEZE_LEAD_MS) {
        isFrozen = true;
        freeze.stop();
      }
      const startedMs = now() - untilMs;
      const picture = await capture();
      captures += 1;
      if (picture !== before) {
        const changed: [number, number] = [unchangedMs, now() - untilMs];
        return {
          changedBetweenMs: changed,
          captures,
          // A change before the end means that something else changed.
          passed: changed[1] >= 0 && changed[1] <= LIMIT_MS,
        };
      }
      unchangedMs = startedMs;
    }
    return { changedBetweenMs: null, captures, passed: false };
  } finally {
    if (isFrozen) freeze?.resume();
  }
}
