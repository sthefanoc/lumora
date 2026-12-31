import { expect, test } from '@playwright/test';
import { coldBoot, noticesOf } from '../src/schedules.ts';
import { LOCALES, SimulatedDevice, sleep, slateOf } from './device.ts';
import { record } from './evidence.ts';

const BOOTS = 10;

for (const locale of LOCALES) {
  test(`T01 simulated, ${locale}: cold boots without a network`, async () => {
    const device = new SimulatedDevice(locale);
    const { title, body } = noticesOf(locale).normal;
    const untilContentMs: number[] = [];
    try {
      await device.prepare();
      const { event } = await device.import(coldBoot(device.options()));
      expect(event).toBe('activated');

      for (let boot = 0; boot < BOOTS; boot += 1) {
        const startedMs = device.boot();
        await device.waitForText(title);
        untilContentMs.push(Date.now() - startedMs);
        const text = await device.text();
        expect(text).toContain(body);
        expect(text).not.toContain(slateOf(locale));
        await device.cutPower();
      }

      device.setHardwareClock(false);
      for (let boot = 0; boot < BOOTS; boot += 1) {
        device.boot();
        await device.waitForText(slateOf(locale));
        const changes = await device.watch();
        await sleep(2_000);
        for (const { text } of await changes()) {
          expect(text).toContain(slateOf(locale));
          expect(text).not.toContain(title);
        }
        await device.cutPower();
      }

      const worst = Math.max(...untilContentMs);
      expect(worst).toBeLessThan(60_000);
      record('T01', locale, { boots: BOOTS, untilContentMs, worst });
    } finally {
      await device.dispose();
    }
  });
}
