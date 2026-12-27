import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  badClip,
  bulk,
  clip,
  coldBoot,
  noticesOf,
  replacement,
  still,
} from '../src/schedules.ts';
import { STAGES } from '../src/staged-import.ts';
import { LOCALES, SimulatedDevice, sleep } from './device.ts';
import { record } from './evidence.ts';

for (const locale of LOCALES) {
  test(`T03 simulated, ${locale}: interrupted and invalid updates`, async () => {
    const device = new SimulatedDevice(locale);
    const { title } = noticesOf(locale).normal;
    const oldText = title;
    const newText = `${title} +`;
    const shown: Record<string, string> = {};
    const expectSet = async (name: string, isNew: boolean) => {
      await device.waitForText(isNew ? newText : oldText);
      const text = await device.text();
      expect(text?.includes(newText)).toBe(isNew);
      await device.expectOwnPage();
      shown[name] = isNew ? 'new set' : 'previous set';
    };
    try {
      await device.prepare();
      await device.import(coldBoot(device.options()));

      for (const [index, stage] of STAGES.entries()) {
        device.boot();
        await device.waitForText(oldText);
        const next = replacement(device.options(), [
          clip,
          bulk(index, 3_000_000),
        ]);
        const { signal } = await device.import(next, { stage });
        expect(signal).toBe('SIGKILL');
        await device.cutPower();
        device.boot();
        await expectSet(`cut at ${stage}`, false);
        await device.cutPower();
      }

      device.boot();
      const corruptFile = bulk(8, 1_000);
      const corrupt = await device.import(
        replacement(device.options(), [corruptFile]),
        {},
        (directory) => {
          writeFileSync(
            join(directory, 'media', corruptFile.name),
            Buffer.alloc(corruptFile.asset.byteLength),
          );
        },
      );
      expect(corrupt.event).toBe('missing-asset');
      await expectSet('corrupt file', false);

      const full = await device.import(
        replacement(device.options(), [bulk(9, 1_000)]),
        { full: true },
      );
      expect(full.event).toBe('insufficient-storage');
      await expectSet('full disk', false);

      // The set is valid, but one file cannot be decoded. The still follows.
      await device.import(replacement(device.options(), [badClip, still]));
      await expectSet('undecodable clip', true);
      await expect
        .poll(() => device.count('player', 'media-failed'), { timeout: 20_000 })
        .toBeGreaterThan(0);
      const page = await device.page();
      await expect
        .poll(
          () =>
            page.evaluate(
              () => document.querySelector('.picture img') !== null,
            ),
          { timeout: 20_000 },
        )
        .toBe(true);
      await device.expectOwnPage();

      await device.cutPower();
      device.boot();
      await expectSet('restart after all faults', true);

      // Damage of the same length: the agent finds it while the set is already
      // on screen and then returns to the set before.
      await device.cutPower();
      writeFileSync(
        join(device.root, 'data/media', badClip.asset.digest),
        Buffer.alloc(badClip.asset.byteLength),
      );
      device.boot();
      await expect
        .poll(() => device.count('player', 'damaged-file'))
        .toBeGreaterThan(0);
      // The first page after a start is a slate, which has neither title.
      await expect
        .poll(async () => {
          const text = (await device.text()) ?? '';
          return text.includes(oldText) && !text.includes(newText);
        })
        .toBe(true);
      await sleep(2_000);
      await expectSet('damaged file in storage', false);
      expect(device.count('kiosk', 'alert')).toBe(0);
      record('T03', locale, { shown });
    } finally {
      await device.dispose();
    }
  });

  test(`T03 simulated, ${locale}: renderer failures`, async () => {
    const device = new SimulatedDevice(locale);
    const { title } = noticesOf(locale).normal;
    const started = () => device.count('kiosk', 'browser-started');
    /** Stops every frame, like a hung graphics driver. */
    const hang = async () => {
      const page = await device.page();
      void page
        .evaluate(() => {
          for (;;);
        })
        .catch(() => {});
      return Date.now();
    };
    try {
      await device.prepare();
      await device.import(coldBoot(device.options()));
      device.boot();
      await device.waitForText(title);

      // The page crashes: replaced long before the 30 seconds. In the first
      // five seconds of the agent the supervisor allows for a slow page.
      await sleep(6_000);
      const page = await device.page();
      let atMs = Date.now();
      void page.goto('chrome://crash').catch(() => {});
      await expect.poll(started, { timeout: 10_000 }).toBe(2);
      const crashToRestartMs = Date.now() - atMs;
      expect(crashToRestartMs).toBeLessThan(4_000);
      await device.waitForText(title);

      // The page hangs: replaced after 30 seconds.
      atMs = await hang();
      await expect.poll(started, { timeout: 60_000 }).toBe(3);
      const hangToRestartMs = Date.now() - atMs;
      expect(hangToRestartMs).toBeGreaterThan(27_000);
      expect(hangToRestartMs).toBeLessThan(35_000);
      await device.waitForText(title);
      expect(device.alert).toBeNull();

      // The agent dies as well: the third failure within five minutes.
      await device.killPlayer();
      await expect.poll(() => device.alert, { timeout: 10_000 }).not.toBeNull();
      expect(device.alert?.code).toBe('renderer-fallback');
      expect(device.alert?.failures).toEqual([
        'page-lost',
        'no-progress',
        'agent-stopped',
      ]);
      device.startPlayer();
      await sleep(10_000);
      expect(started()).toBe(3);
      record('T03-supervisor', locale, {
        crashToRestartMs,
        hangToRestartMs,
        alert: device.alert,
      });
    } finally {
      await device.dispose();
    }
  });
}
