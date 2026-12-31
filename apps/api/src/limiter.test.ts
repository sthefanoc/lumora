import { describe, expect, it } from 'vitest';
import { Limiter } from './limiter.ts';

const gate = () => {
  let open = () => {};
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
};

describe('Limiter', () => {
  it('runs a few at a time for each key, in order', async () => {
    const limiter = new Limiter(2, 1000);
    const gates = Array.from({ length: 4 }, gate);
    const started: string[] = [];
    const runs = gates.map(({ promise }, index) =>
      limiter.run('a', () => {
        started.push(`a${index}`);
        return promise;
      }),
    );
    await limiter.run('b', () => Promise.resolve(started.push('b')));
    expect(started).toEqual(['a0', 'a1', 'b']);
    gates[1]!.open();
    await runs[1];
    expect(started).toEqual(['a0', 'a1', 'b', 'a2']);
    gates.forEach(({ open }) => open());
    await Promise.all(runs);
    expect(started.at(-1)).toBe('a3');
  });

  it('gives up waiting and passes on the place of a failure', async () => {
    const limiter = new Limiter(1, 20);
    const { promise, open } = gate();
    const first = limiter.run('a', async () => {
      await promise;
      throw new Error('x');
    });
    await expect(
      limiter.run('a', () => Promise.reject(new Error('never runs'))),
    ).rejects.toMatchObject({ code: 'service_busy', retryAfterSeconds: 1 });
    const third = limiter.run('a', () => Promise.resolve(3));
    open();
    await expect(first).rejects.toThrow('x');
    expect(await third).toBe(3);
    expect(await limiter.run('a', () => Promise.resolve(4))).toBe(4);
  });
});
