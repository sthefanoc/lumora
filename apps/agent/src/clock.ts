import { readFileSync, statSync } from 'node:fs';
import { messageOf, type Log } from './log.ts';

/** Clock trust as defined in decision 0004. */

export const DRIFT_BUDGET_MS = 120_000;
const JUMP_MS = 2_000;
const SAVE_INTERVAL_MS = 60_000;
const RETRY_INTERVAL_MS = 60_000;

/** What the operating system says about time at one moment. */
export interface ClockSource {
  /** Changes with every start of the operating system. */
  readonly bootId: string;
  wallMs(): number;
  /** Runs at the rate of the wall clock and never jumps. Starts at boot. */
  monotonicMs(): number;
  /**
   * Wall time of the latest time-service synchronization since boot, or null.
   * The value changes with each synchronization.
   */
  synchronizedMs(): number | null;
  /** Time of the hardware clock. Null or an error if there is none. */
  rtcMs(): number | null;
}

/** What has to survive a restart of the agent or the device. */
export interface ClockRecord {
  bootId: string;
  /** Last trusted time, at `monotonicMs` of that boot. */
  trustedMs: number | null;
  monotonicMs: number;
  /** Wall clock minus monotonic clock. Only a jump changes it. */
  offsetMs: number;
  /** Latest synchronization at `monotonicMs`. */
  sync: number | null;
  /** Synchronization that a later jump made worthless. */
  distrustedSync: number | null;
}

export interface ClockStorage {
  clock(): ClockRecord | null;
  /** Returns whether the record is durable. It is saved again if not. */
  saveClock(record: ClockRecord): boolean;
}

/**
 * The schedule clock. While time is trusted it advances with the monotonic
 * clock, so it cannot follow a wall clock that jumps.
 */
export class TrustedClock {
  readonly #source: ClockSource;
  readonly #storage: ClockStorage;
  readonly #floorMs: () => number;

  /** The previous comparison of the wall clock with the monotonic clock. */
  #comparedAtMs: number;
  #offsetMs: number;
  #sync: number | null;
  #distrustedSync: number | null = null;
  /** Last trusted time and when it applied. */
  #last: { timeMs: number; atMs: number } | null = null;
  #trusted = false;
  #trustSource: 'synchronized' | 'rtc' = 'rtc';
  #ruleAtMs = 0;
  #savedAtMs = 0;
  #isSaved = false;
  readonly #log: Log;
  #rtcError: string | null = null;

  /**
   * Runs the trust rule.
   *
   * @param floorMs Latest of the build time and the `issuedAt` of the active
   * manifest. Real time cannot be earlier.
   */
  constructor(
    source: ClockSource,
    storage: ClockStorage,
    floorMs: () => number,
    log: Log = () => {},
  ) {
    this.#source = source;
    this.#log = log;
    this.#storage = storage;
    this.#floorMs = floorMs;
    const monotonicMs = source.monotonicMs();
    const record = storage.clock();
    // In the same boot the monotonic clock also covers the time the agent did
    // not run, so a jump during that time is still visible.
    const sameBoot = record?.bootId === source.bootId ? record : null;
    this.#comparedAtMs = sameBoot?.monotonicMs ?? monotonicMs;
    this.#offsetMs = sameBoot?.offsetMs ?? source.wallMs() - monotonicMs;
    this.#sync = sameBoot ? sameBoot.sync : this.#synchronizedMs();
    this.#distrustedSync = sameBoot?.distrustedSync ?? null;
    if (record && record.trustedMs !== null) {
      this.#last = { timeMs: record.trustedMs, atMs: this.#comparedAtMs };
    }
    this.#compare();
    this.#runRule();
  }

  /** Schedule time in UTC milliseconds, or null while time is untrusted. */
  now(): number | null {
    return this.#trusted ? this.#continued() : null;
  }

  /** What the trust rests on. */
  get source(): 'synchronized' | 'rtc' | 'none' {
    return this.#trusted ? this.#trustSource : 'none';
  }

  /** Compares the clocks and applies the result. Call it every second. */
  tick(): void {
    const needsRule = this.#compare();
    const monotonicMs = this.#source.monotonicMs();
    if (
      needsRule ||
      (!this.#trusted && monotonicMs - this.#ruleAtMs >= RETRY_INTERVAL_MS)
    ) {
      this.#runRule();
    } else if (
      !this.#isSaved ||
      (this.#trusted && monotonicMs - this.#savedAtMs >= SAVE_INTERVAL_MS)
    ) {
      this.save();
    }
  }

  /** Whether the clock jumped or was synchronized since the last comparison. */
  #compare(): boolean {
    const monotonicMs = this.#source.monotonicMs();
    const offsetMs = this.#source.wallMs() - monotonicMs;
    // The marker of a synchronization stays for the whole boot. If it cannot be
    // read now, the known one must not look new later.
    const sync = this.#synchronizedMs() ?? this.#sync;
    const jumped = Math.abs(offsetMs - this.#offsetMs) > JUMP_MS;
    const isNewSync = sync !== null && sync !== this.#sync;

    if (jumped) {
      // Nothing that fails from here on may keep the earlier trust.
      this.#trusted = false;
      // The synchronization itself can move the clock. Then its time, converted
      // with the new offset, lies between the two comparisons. Otherwise the
      // clock was moved after it.
      const syncedAtMs = isNewSync ? sync - offsetMs : -Infinity;
      if (
        syncedAtMs < this.#comparedAtMs - JUMP_MS ||
        syncedAtMs > monotonicMs + JUMP_MS
      ) {
        this.#distrustedSync = sync;
      }
    }
    this.#comparedAtMs = monotonicMs;
    this.#offsetMs = offsetMs;
    this.#sync = sync;
    return jumped || isNewSync;
  }

  /** Last trusted time continued to this moment. */
  #continued(): number | null {
    if (!this.#last) return null;
    return this.#last.timeMs + this.#source.monotonicMs() - this.#last.atMs;
  }

  #runRule(): void {
    const wallMs = this.#source.wallMs();
    const monotonicMs = this.#source.monotonicMs();
    const sync = this.#sync;
    this.#ruleAtMs = monotonicMs;

    // A synchronization later than now happened before the clock was set back.
    if (sync !== null && sync > wallMs + JUMP_MS) this.#distrustedSync = sync;

    let timeMs: number | null = null;
    if (sync !== null && sync !== this.#distrustedSync) {
      timeMs = wallMs;
      this.#trustSource = 'synchronized';
    } else {
      const rtcMs = this.#rtcMs();
      const lastMs = Math.max(this.#floorMs(), this.#continued() ?? 0);
      if (
        rtcMs !== null &&
        rtcMs >= lastMs - DRIFT_BUDGET_MS &&
        Math.abs(rtcMs - wallMs) <= DRIFT_BUDGET_MS
      ) {
        // Never before the last trusted time, so ended content stays ended.
        timeMs = Math.max(wallMs, lastMs);
        this.#trustSource = 'rtc';
      }
    }

    this.#trusted = timeMs !== null;
    if (timeMs !== null) this.#last = { timeMs, atMs: monotonicMs };
    this.save();
  }

  #synchronizedMs(): number | null {
    try {
      return this.#source.synchronizedMs();
    } catch {
      return null;
    }
  }

  /** A clock that cannot be read is no evidence, whatever the reason. */
  #rtcMs(): number | null {
    try {
      const rtcMs = this.#source.rtcMs();
      this.#rtcError = null;
      return rtcMs;
    } catch (error) {
      const message = messageOf(error);
      if (message !== this.#rtcError) this.#log('rtc-failed', { message });
      this.#rtcError = message;
      return null;
    }
  }

  /** Saves the time now, for example before a stop. */
  save(): void {
    const monotonicMs = this.#source.monotonicMs();
    this.#savedAtMs = monotonicMs;
    this.#isSaved = this.#storage.saveClock({
      bootId: this.#source.bootId,
      trustedMs: this.#continued(),
      monotonicMs,
      offsetMs: this.#offsetMs,
      sync: this.#sync,
      distrustedSync: this.#distrustedSync,
    });
  }
}

/** Clocks of a Linux player that uses systemd-timesyncd. */
export function systemClockSource(): ClockSource {
  return {
    bootId: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
    wallMs: Date.now,
    monotonicMs: () => Number(process.hrtime.bigint()) / 1e6,
    // timesyncd touches this file at every synchronization. /run is empty
    // after a boot.
    synchronizedMs: () =>
      statSync('/run/systemd/timesync/synchronized', { throwIfNoEntry: false })
        ?.mtimeMs ?? null,
    // Reads the device, not the system clock. Drivers that know about a power
    // loss make the read fail.
    rtcMs() {
      const seconds = readFileSync('/sys/class/rtc/rtc0/since_epoch', 'utf8');
      return /^\d+\s*$/.test(seconds) ? Number(seconds) * 1_000 : null;
    },
  };
}
