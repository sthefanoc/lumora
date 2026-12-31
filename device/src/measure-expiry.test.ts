import { describe, expect, it } from 'vitest';
import { measureExpiry } from './measure-expiry.ts';

const untilMs = 1_000_000;

function measure(changeMs: number, freeze?: { log: string[] }) {
  let time = untilMs - 60_000;
  return measureExpiry({
    untilMs,
    now: () => time,
    sleep: (ms) => {
      time += ms;
      return Promise.resolve();
    },
    capture: () => {
      const picture = time >= untilMs + changeMs ? 'slate' : 'notice';
      time += 80;
      return Promise.resolve(picture);
    },
    ...(freeze && {
      freeze: {
        stop: () => freeze.log.push(`stop ${time - untilMs}`),
        resume: () => freeze.log.push('resume'),
      },
    }),
  });
}

describe('measureExpiry', () => {
  it('reports the interval that contains the change', async () => {
    const { changedBetweenMs, passed } = await measure(600);
    const [after, before] = changedBetweenMs!;
    expect(after).toBeLessThanOrEqual(600);
    expect(before).toBeGreaterThanOrEqual(600);
    expect(before - after).toBeLessThanOrEqual(160);
    expect(passed).toBe(true);
  });

  it.each([-500, 1_050, 10_000])('fails a change at %i ms', async (change) => {
    expect((await measure(change)).passed).toBe(false);
  });

  it('suspends the agent just before the end and always resumes it', async () => {
    const log: string[] = [];
    await measure(10_000, { log });
    expect(log).toHaveLength(2);
    expect(log[0]).toMatch(/^stop -[12]\d\d$/);
    expect(log[1]).toBe('resume');
  });
});
