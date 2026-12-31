import type { ClockSource } from '../clock.ts';
import { systemDisk, type Disk } from '../disk.ts';

// Without Vitest, so that a process of its own can use it.

/** The real disk with a fixed size, so tests do not depend on the host. */
export const simulatedDisk = (): Disk => ({
  ...systemDisk,
  space: () => Promise.resolve({ total: 1e9, available: 1e9 }),
});

/** Clocks of a simulated device. No evidence for real hardware. */
export class SimulatedClock implements ClockSource {
  bootId = 'boot-1';
  #boots = 1;
  #monotonic = 5_000;
  #wall: number;
  #sync: number | null = null;
  rtc: number | null;
  /** Rate of the hardware clock relative to the system clock. */
  rtcDriftPpm = 0;

  constructor(startMs: number) {
    this.#wall = startMs;
    this.rtc = startMs;
  }

  wallMs = () => this.#wall;
  monotonicMs = () => this.#monotonic;
  synchronizedMs = () => this.#sync;
  rtcMs = () => this.rtc;

  advance(ms: number): void {
    this.#monotonic += ms;
    this.#wall += ms;
    this.#advanceRtc(ms);
  }

  /** Someone sets the system clock. */
  jump(ms: number): void {
    this.#wall += ms;
  }

  synchronize(trueMs: number): void {
    this.#wall = trueMs;
    this.#sync = trueMs;
  }

  /** Sets the system clock from the hardware clock, as the image does. */
  reboot(downMs = 30_000): void {
    this.#advanceRtc(downMs);
    this.#boots += 1;
    this.bootId = `boot-${this.#boots}`;
    this.#monotonic = 5_000;
    this.#sync = null;
    if (this.rtc !== null) this.#wall = this.rtc;
  }

  #advanceRtc(ms: number): void {
    if (this.rtc !== null) this.rtc += ms * (1 + this.rtcDriftPpm / 1e6);
  }
}
