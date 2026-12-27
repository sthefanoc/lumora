import {
  displayStateSchema,
  STATE_TIMEOUT_MS,
  UNTIL_GRACE_MS,
  type DisplayState,
  type Locale,
} from '@lumora/contracts';

/** Largest difference before the displayed clock follows a new state. */
const CLOCK_TOLERANCE_MS = 500;

/**
 * Decides how long a received state may stay on screen. All times are from a
 * monotonic timer. The wall clock of the browser is never read.
 */
export class Freshness {
  /** Display language of the last valid state. */
  locale: Locale | null = null;

  #state: DisplayState | null = null;
  #arrivedAt = 0;
  #clock: { instant: number; at: number } | null = null;

  receive(data: string, at: number): void {
    const state = parseState(data);
    this.#state = state;
    if (!state) return;
    this.#arrivedAt = at;
    this.locale = state.locale;

    // Small variations in delivery must not move the clock back and forth.
    const instant = Date.parse(state.now);
    if (
      this.#clock === null ||
      Math.abs(this.instant(at) - instant) > CLOCK_TOLERANCE_MS
    ) {
      this.#clock = { instant, at };
    }
  }

  /** The state to show, or null for the slate of the renderer. */
  current(at: number): DisplayState | null {
    const state = this.#state;
    if (!state) return null;
    const age = at - this.#arrivedAt;
    if (age >= STATE_TIMEOUT_MS) return null;
    if (state.until !== null) {
      const lifetime = Date.parse(state.until) - Date.parse(state.now);
      if (age >= lifetime + UNTIL_GRACE_MS) return null;
    }
    return state;
  }

  /** Schedule clock in UTC milliseconds. */
  instant(at: number): number {
    return this.#clock ? this.#clock.instant + at - this.#clock.at : 0;
  }
}

function parseState(data: string): DisplayState | null {
  try {
    return displayStateSchema.parse(JSON.parse(data));
  } catch {
    return null;
  }
}
