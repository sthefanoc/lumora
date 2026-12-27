import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Reporter, type Post } from './reporter.ts';

const playId = '8e4b2d17-6c3a-4f95-b0d8-1a7c9e5f3b26';
const outcome = { playId, outcome: 'completed', playedMs: 10 } as const;
const progress = { sequence: 1, playId, playedMs: 0 };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Reporter', () => {
  it('sends progress at once for a new subject, then every 2.5 seconds', async () => {
    const send = vi.fn<Post>(() => Promise.resolve(true));
    const reporter = new Reporter(send);
    for (let at = 0; at <= 5_000; at += 100) {
      reporter.frame(at, { ...progress, playedMs: at });
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(send.mock.calls.map(([, body]) => body)).toEqual(
      [0, 2_500, 5_000].map((playedMs) => ({ ...progress, playedMs })),
    );
    reporter.frame(5_100, { sequence: 2, playId: null, playedMs: 0 });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('repeats progress a second after a failure, with the new position', async () => {
    const send = vi.fn<Post>(() => Promise.resolve(false));
    const reporter = new Reporter(send);
    for (let at = 0; at <= 1_000; at += 100) {
      reporter.frame(at, { ...progress, playedMs: at });
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith('/v1/progress', {
      ...progress,
      playedMs: 1_000,
    });
  });

  it('keeps the order of outcomes while the agent is away', async () => {
    const replies = [false, false];
    const send = vi.fn<Post>(() => Promise.resolve(replies.shift() ?? true));
    const reporter = new Reporter(send);
    const second = { ...outcome, outcome: 'failed' } as const;
    reporter.outcome(outcome);
    reporter.outcome(second);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(send.mock.calls.map(([, body]) => body)).toEqual([
      outcome,
      outcome,
      outcome,
      second,
    ]);
  });

  it.each([
    [204, 1],
    [400, 1],
    [500, 3],
  ])('after status %d has sent an outcome %d times', async (status, times) => {
    const request = vi.fn(() =>
      Promise.resolve(new Response(null, { status })),
    );
    vi.stubGlobal('fetch', request);
    new Reporter().outcome(outcome);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(request).toHaveBeenCalledTimes(times);
  });
});
