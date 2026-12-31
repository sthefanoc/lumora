import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { ClockSource } from '@lumora/agent/src/clock.ts';

/** What the simulated device looks like. The harness writes it. */
export interface Control {
  bootId: string;
  /** Simulated time minus the time of the host. */
  offsetMs: number;
  /** RTC minus the simulated system clock. Null means no valid RTC. */
  rtcMs: number | null;
}

export const writeControl = (path: string, control: Control): void => {
  writeFileSync(`${path}.new`, JSON.stringify(control));
  renameSync(`${path}.new`, path);
};

/**
 * SIMULATED clocks. Time runs at the real rate, and the harness can skip
 * hours. A skip moves the wall clock, the monotonic clock and the RTC
 * together, as if the time had passed. There is no time service.
 */
export function simulatedClock(path: string): ClockSource {
  const read = () => JSON.parse(readFileSync(path, 'utf8')) as Control;
  return {
    bootId: read().bootId,
    wallMs: () => Date.now() + read().offsetMs,
    monotonicMs: () => Number(process.hrtime.bigint()) / 1e6 + read().offsetMs,
    synchronizedMs: () => null,
    rtcMs() {
      const { offsetMs, rtcMs } = read();
      return rtcMs === null ? null : Date.now() + offsetMs + rtcMs;
    },
  };
}
