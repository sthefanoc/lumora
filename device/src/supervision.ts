import type { AgentStatus } from './status.ts';

/** Rules from docs/setup.md. All times are monotonic. */
const STALL_MS = 30_000;
const FAILURE_WINDOW_MS = 5 * 60_000;
const MAX_FAILURES = 3;
/** Time in the fallback before one new attempt. */
const RETRY_MS = 10 * 60_000;
/** An agent that does not write its status for this long hangs. */
const AGENT_SILENCE_MS = 10_000;
/** Longest wait for the agent before support is alerted. */
const AGENT_WAIT_MS = 60_000;
/** The page opens a new connection one second after it loses one. */
const RECONNECT_MS = 1_500;
/** Time that a new page, or any page after a restart of the agent, has to connect. */
const CONNECT_MS = 5_000;

export type Failure =
  'no-progress' | 'page-lost' | 'browser-exited' | 'agent-stopped';

export interface Alert {
  code: 'renderer-fallback' | 'agent-unavailable';
  failures: Failure[];
}

export interface Effects {
  /** Starts a browser with an empty profile. */
  start(): void;
  /** Ends the browser, so that the slate behind it is visible. */
  stop(): void;
  /** Null after five minutes without a failure. */
  alert(alert: Alert | null): void;
  log(event: string, details?: Record<string, string>): void;
}

/**
 * Decides when the browser runs. It never restarts the device: a fault that a
 * new browser does not cure ends in the fallback, with one attempt every ten
 * minutes.
 */
export class Supervision {
  readonly #effects: Effects;
  #mode: 'waiting' | 'running' | 'fallback' = 'waiting';
  #waitingSinceMs: number;
  #startedAtMs = 0;
  #retryAtMs = 0;
  #healthySinceMs = 0;
  /** The page reported progress, so it shows its own slate when needed. */
  #loadedAtMs: number | null = null;
  /** The next failure returns to the fallback. */
  #onProbation = false;
  #hasAlert: boolean;
  /** The alert is from before a restart, so any new one replaces it. */
  #isAlertOld: boolean;
  #failures: { atMs: number; failure: Failure }[] = [];
  #agent: { pid: number; sinceMs: number } | null = null;

  /** @param hasAlert Whether an alert of an earlier run is still recorded. */
  constructor(nowMs: number, effects: Effects, hasAlert = false) {
    this.#hasAlert = this.#isAlertOld = hasAlert;
    this.#effects = effects;
    this.#waitingSinceMs = nowMs;
  }

  /** Call it several times a second. */
  step(nowMs: number, status: AgentStatus | null, hasExited: boolean): void {
    const agent =
      status && nowMs - status.aliveAtMs < AGENT_SILENCE_MS ? status : null;
    if (this.#agent && this.#agent.pid !== agent?.pid) {
      this.#agent = null;
      this.#waitingSinceMs = nowMs;
      if (this.#mode === 'running') this.#fail(nowMs, 'agent-stopped');
    }
    if (agent && !this.#agent) {
      this.#agent = { pid: agent.pid, sinceMs: nowMs };
      this.#healthySinceMs = nowMs;
    }
    if (!agent && nowMs - this.#waitingSinceMs >= AGENT_WAIT_MS) {
      this.#alert({ code: 'agent-unavailable', failures: [] });
    }

    switch (this.#mode) {
      case 'waiting':
        if (agent) this.#start(nowMs);
        break;
      case 'running':
        this.#watch(nowMs, agent, hasExited);
        break;
      case 'fallback':
        if (agent && nowMs >= this.#retryAtMs) this.#start(nowMs);
    }
  }

  #watch(nowMs: number, agent: AgentStatus | null, hasExited: boolean): void {
    if (hasExited) return this.#fail(nowMs, 'browser-exited');
    if (!agent || !this.#agent) return;

    const { progressAtMs, disconnectedAtMs } = agent;
    const agentSinceMs = this.#agent.sinceMs;
    if (progressAtMs !== null && progressAtMs > this.#startedAtMs) {
      this.#loadedAtMs ??= nowMs;
    }
    const drawnAtMs = Math.max(
      this.#startedAtMs,
      agentSinceMs,
      progressAtMs ?? 0,
    );
    if (nowMs - drawnAtMs >= STALL_MS) return this.#fail(nowMs, 'no-progress');
    // A page that crashed shows an error of the browser. Its connection ends
    // at once, long before the missing progress would be noticed.
    if (
      this.#loadedAtMs !== null &&
      disconnectedAtMs !== null &&
      nowMs - disconnectedAtMs >= RECONNECT_MS &&
      nowMs - Math.max(agentSinceMs, this.#loadedAtMs) >= CONNECT_MS
    ) {
      return this.#fail(nowMs, 'page-lost');
    }
    if (nowMs - this.#healthySinceMs >= FAILURE_WINDOW_MS) {
      this.#onProbation = false;
      if (this.#hasAlert) {
        this.#hasAlert = false;
        this.#effects.alert(null);
      }
    }
  }

  #start(nowMs: number): void {
    this.#mode = 'running';
    this.#startedAtMs = nowMs;
    this.#healthySinceMs = nowMs;
    this.#loadedAtMs = null;
    this.#effects.start();
  }

  #fail(nowMs: number, failure: Failure): void {
    this.#effects.log('failure', { failure });
    this.#healthySinceMs = nowMs;
    this.#failures = this.#failures.filter(
      ({ atMs }) => nowMs - atMs < FAILURE_WINDOW_MS,
    );
    this.#failures.push({ atMs: nowMs, failure });

    if (this.#onProbation || this.#failures.length >= MAX_FAILURES) {
      this.#mode = 'fallback';
      this.#retryAtMs = nowMs + RETRY_MS;
      this.#onProbation = true;
      this.#effects.stop();
      this.#alert({
        code: 'renderer-fallback',
        failures: this.#failures.map((entry) => entry.failure),
      });
      this.#failures = [];
    } else if (!this.#agent) {
      // A loaded page shows its slate and reconnects by itself. One that is
      // still loading would show an error of the browser.
      if (failure === 'agent-stopped' && this.#loadedAtMs !== null) return;
      this.#effects.stop();
      this.#mode = 'waiting';
    } else {
      this.#effects.stop();
      this.#start(nowMs);
    }
  }

  #alert(alert: Alert): void {
    if (
      this.#hasAlert &&
      !this.#isAlertOld &&
      alert.code === 'agent-unavailable'
    ) {
      return;
    }
    this.#hasAlert = true;
    this.#isAlertOld = false;
    this.#effects.alert(alert);
  }
}
