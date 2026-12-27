import { expect, test } from '@playwright/test';
import {
  expiry,
  HOUR,
  longDisconnection,
  noticesOf,
  T02,
} from '../src/schedules.ts';
import { LOCALES, SimulatedDevice, sleep, slateOf } from './device.ts';
import { record } from './evidence.ts';

const SECOND = 1_000;
const LEASE_MS = 96 * HOUR;

/** Milliseconds from an instant until the text disappeared from the page. */
async function measure(
  device: SimulatedDevice,
  endMs: number,
  text: string,
  during: () => Promise<void> = async () => {},
): Promise<number> {
  await device.waitForText(text);
  const changes = await device.watch();
  await during();
  await sleep(Math.max(0, endMs + 2 * SECOND - device.elapsedMs));
  const gone = (await changes()).find((change) => !change.text.includes(text));
  if (!gone) throw new Error('The content is still on screen');
  return Math.round(device.after(endMs, gone.atMs));
}

for (const locale of LOCALES) {
  test(`T02 simulated, ${locale}: 72 hours without a network`, async () => {
    const device = new SimulatedDevice(locale);
    const { normal, priority } = noticesOf(locale);
    device.rtcDriftPpm = 100;
    try {
      await device.prepare();
      await device.import(longDisconnection(device.options()));
      device.boot();
      await device.waitForText(normal.title);

      // Overlapping priority notices: the later publication wins, then the
      // earlier one returns.
      const priorities: [number, string][] = [
        [T02.first[0] + SECOND, `${priority.title} 1`],
        [T02.second[0] + SECOND, `${priority.title} 2`],
        [T02.second[1] + SECOND, `${priority.title} 1`],
        [T02.first[1] + SECOND, normal.title],
      ];
      for (const [atMs, title] of priorities) {
        device.skipTo(atMs);
        await device.waitForText(title);
      }

      // The clip ends while the network is still away. A video has no text,
      // so its element tells whether it is on screen.
      device.skipTo(T02.clipEnd - 8 * SECOND);
      const page = await device.page();
      const isClipShown = () =>
        page.evaluate(() => document.querySelector('video') !== null);
      await expect.poll(isClipShown, { timeout: 20_000 }).toBe(true);
      await sleep(Math.max(0, T02.clipEnd + SECOND - device.elapsedMs));
      expect(await isClipShown()).toBe(false);
      for (let second = 0; second < 25; second += 1) {
        expect(await isClipShown()).toBe(false);
        await sleep(SECOND);
      }

      // Power cuts while disconnected, with an RTC that is slightly fast.
      for (const hour of [10, 30, 50]) {
        device.skipTo(hour * HOUR);
        await device.waitForText(normal.title);
        await device.cutPower();
        device.boot();
        await device.waitForText(normal.title);
      }
      device.skipTo(72 * HOUR);
      await sleep(5 * SECOND);
      await device.waitForText(normal.title);
      expect(await device.text()).not.toContain(slateOf(locale));

      device.skipTo(LEASE_MS - 5 * SECOND);
      const leaseMs = await measure(device, LEASE_MS, normal.title);
      await device.waitForText(slateOf(locale));

      // The same end with an agent that hangs: only the renderer acts.
      record('T02', locale, {
        simulatedHoursOffline: 72,
        restarts: 3,
        leaseEndToSlateMs: leaseMs,
      });
      expect(leaseMs).toBeGreaterThanOrEqual(0);
      expect(leaseMs).toBeLessThanOrEqual(SECOND);
    } finally {
      await device.dispose();
    }
  });

  test(`T02 simulated, ${locale}: expiry within one second`, async () => {
    const device = new SimulatedDevice(locale);
    const { title } = noticesOf(locale).normal;
    const agentRunsMs: number[] = [];
    const agentHangsMs: number[] = [];
    try {
      await device.prepare();
      device.boot();
      for (let run = 0; run < 10; run += 1) {
        const hangs = run % 2 === 1;
        const endMs =
          Math.ceil(device.elapsedMs / SECOND) * SECOND + 5 * SECOND;
        await device.import(expiry(device.options(), endMs));
        const value = await measure(device, endMs, title, async () => {
          if (!hangs) return;
          await sleep(endMs - 300 - device.elapsedMs);
          device.signalPlayer('SIGSTOP');
        });
        device.signalPlayer('SIGCONT');
        (hangs ? agentHangsMs : agentRunsMs).push(value);
      }
      record('T02-expiry', locale, {
        limitMs: SECOND,
        agentRunsMs,
        agentHangsMs,
      });
      for (const value of [...agentRunsMs, ...agentHangsMs]) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(SECOND);
      }
      // Without the agent the content stays for the 500 ms of the contract.
      expect(Math.min(...agentHangsMs)).toBeGreaterThanOrEqual(500);
    } finally {
      await device.dispose();
    }
  });
}
