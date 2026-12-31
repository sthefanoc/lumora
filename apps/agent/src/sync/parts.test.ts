import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { heartbeatSchema } from '@lumora/contracts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Journal } from '../journal.ts';
import {
  BINDING,
  openTestContent,
  simulatedDisk,
  SimulatedClock,
  START,
  syntheticAsset,
  temporaryDirectory,
} from '../testing/support.ts';
import {
  DeviceClient,
  IDLE_TIMEOUT_MS,
  MAX_WAIT_MS,
  MIN_PROGRESS_BYTES,
  PROGRESS_WINDOW_MS,
  RevokedError,
  send,
  TOTAL_TIMEOUT_MS,
  type Fetch,
} from './client.ts';
import { Downloads } from './downloads.ts';
import { pair, readIdentity } from './identity.ts';
import { defaultRoutes } from './network.ts';
import { Loop } from './loop.ts';
import { pollDelay, Sync } from './sync.ts';

const service = { url: 'http://127.0.0.1', audience: 'test' };

describe('requests', () => {
  it('limit the wait that a service can ask for', async () => {
    const fetch = vi.fn<Fetch>().mockResolvedValue(
      new Response(null, {
        status: 429,
        headers: { 'retry-after': '99999999' },
      }),
    );
    await expect(send(service, 'GET', '/', { fetch })).rejects.toMatchObject({
      status: 429,
      retryAfterMs: MAX_WAIT_MS,
    });
  });

  it('never follow a redirect', async () => {
    const fetch = vi.fn<Fetch>().mockResolvedValue(new Response('{}'));
    await send(service, 'GET', '/', { fetch });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
  });

  it('end when no data arrives any more, and keep what did', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const directory = temporaryDirectory();
    const { asset } = syntheticAsset('abcd');
    let isCancelled = false;
    // It ignores the signal, like a fetch that lost it.
    const fetch = vi.fn<Fetch>().mockResolvedValue(
      new Response(
        new ReadableStream({
          start: (controller) => {
            controller.enqueue(Buffer.from('ab'));
          },
          cancel: () => {
            isCancelled = true;
          },
        }),
        { headers: { etag: '"one"' } },
      ),
    );
    const files = new Downloads(directory, fetch);
    await files.keepOnly([asset]);
    const progress = vi.fn();
    const waiting = expect(
      files.receive(
        asset,
        () => Promise.resolve('https://example.test'),
        new AbortController().signal,
        progress,
      ),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.waitFor(() => {
      expect(progress).toHaveBeenCalled();
    });
    await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS);
    await waiting;
    expect(isCancelled).toBe(true);
    expect(await files.receivedBytes([asset])).toBe(2);
  });
});

/** An answer that never ends and brings some bytes every second. */
const trickle = (bytesPerSecond: number, headers = {}) => {
  let timer: NodeJS.Timeout;
  return new Response(
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        timer = setInterval(() => {
          controller.enqueue(Buffer.alloc(bytesPerSecond, ' '));
        }, 1_000);
      },
      cancel: () => {
        clearInterval(timer);
      },
    }),
    { headers },
  );
};

describe('an answer that trickles', () => {
  const useFakeTimers = () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    onTestFinished(() => {
      vi.useRealTimers();
    });
  };

  it.each([1, 2_000])(
    'ends a request in time at %d bytes per second',
    async (rate) => {
      useFakeTimers();
      let isDone = false;
      const request = send(service, 'GET', '/', {
        fetch: () => Promise.resolve(trickle(rate)),
      }).finally(() => (isDone = true));
      const failed = expect(request).rejects.toMatchObject({
        name: 'TimeoutError',
      });
      await vi.advanceTimersByTimeAsync(TOTAL_TIMEOUT_MS - 1);
      expect(isDone).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await failed;
    },
  );

  it('cannot hide a revocation behind the shared authentication', async () => {
    const directory = temporaryDirectory();
    const expiresAt = new Date().toISOString();
    await pair(directory, service, 'code', () =>
      Promise.resolve(Response.json({ bindingId: BINDING, expiresAt })),
    );
    useFakeTimers();
    const fetch = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(trickle(1))
      .mockResolvedValueOnce(
        Response.json({ nonce: 'a'.repeat(43), expiresAt }),
      )
      .mockResolvedValueOnce(
        Response.json({ code: 'binding_revoked' }, { status: 401 }),
      );
    const client = new DeviceClient(
      service,
      readIdentity(directory)!,
      () => {},
      fetch,
    );
    const request = () => client.request('GET', '/device/manifest');
    const first = expect(request()).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(TOTAL_TIMEOUT_MS);
    await first;
    await expect(request()).rejects.toBeInstanceOf(RevokedError);
  });

  const receive = async (bytesPerSecond: number, size: number) => {
    const asset = { ...syntheticAsset('a').asset, byteLength: size };
    const files = new Downloads(temporaryDirectory(), () =>
      Promise.resolve(trickle(bytesPerSecond, { etag: '"one"' })),
    );
    await files.keepOnly([asset]);
    let state = 'running';
    files
      .receive(
        asset,
        () => Promise.resolve('https://example.test'),
        new AbortController().signal,
        () => {},
      )
      .catch((error: unknown) => {
        state = (error as Error).name;
      });
    /** Lets a second pass and waits until its bytes are on the real disk. */
    const second = async (count: number) => {
      await vi.advanceTimersByTimeAsync(1_000);
      while (
        state === 'running' &&
        (await files.receivedBytes([asset])) < count * bytesPerSecond
      ) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    return { asset, files, second, stateNow: () => state };
  };

  it('ends a download without enough progress, and keeps the part', async () => {
    useFakeTimers();
    const rate = Math.floor(MIN_PROGRESS_BYTES / 60) - 1;
    const { asset, files, second, stateNow } = await receive(rate, 1e7);
    const limit = PROGRESS_WINDOW_MS / 1_000;
    for (let count = 1; count < limit; count += 1) await second(count);
    expect(stateNow()).toBe('running');
    await second(limit);
    await vi.waitFor(() => {
      expect(stateNow()).toBe('TimeoutError');
    });
    expect(await files.receivedBytes([asset])).toBeGreaterThan(
      rate * (limit - 2),
    );
  });

  it('lets a slow download take longer than any request', async () => {
    useFakeTimers();
    const { second, stateNow } = await receive(2_000, 1e7);
    for (let count = 1; count <= 10 * 60; count += 1) await second(count);
    expect(stateNow()).toBe('running');
  });
});

describe('waiting', () => {
  it('spreads polls around 30 seconds', () => {
    expect([0, 0.5, 1].map(pollDelay)).toEqual([25_000, 30_000, 35_000]);
  });

  it.each([
    [1, [5, 10, 20, 40, 80, 160, 300, 300, 300]],
    [0, [2.5, 5, 10, 20, 40, 80, 150, 150, 150]],
  ])('grows up to five minutes with random %d', async (random, seconds) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const times: number[] = [];
    const loop = new Loop({
      run: () => {
        times.push(Date.now());
        return Promise.reject(new Error('offline'));
      },
      random: () => random,
      onFailure: () => {},
      onSuccess: () => {},
      onRevoked: () => {},
    });
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await loop.stop();
    const waits = times.slice(1).map((time, index) => time - times[index]!);
    expect(waits.slice(0, seconds.length)).toEqual(
      seconds.map((value) => value * 1_000),
    );
  });
});

describe('downloads', () => {
  it.each([
    ['too long', new Response('abcdef')],
    [
      'compressed',
      new Response('abcd', { headers: { 'content-encoding': 'gzip' } }),
    ],
    [
      'announced with another length',
      new Response('abcd', { headers: { 'content-length': '9' } }),
    ],
  ])('refuse and forget an answer that is %s', async (_, response) => {
    const { asset } = syntheticAsset('abcd');
    const files = new Downloads(
      temporaryDirectory(),
      vi.fn<Fetch>().mockResolvedValue(response),
    );
    await files.keepOnly([asset]);
    await expect(
      files.receive(
        asset,
        () => Promise.resolve('https://example.test'),
        new AbortController().signal,
        () => {},
      ),
    ).rejects.toMatchObject({ code: 'corrupt-asset' });
    expect(await files.receivedBytes([asset])).toBe(0);
  });
});

describe('defaultRoutes', () => {
  it('finds a default route and ignores the others', () => {
    const directory = temporaryDirectory();
    const write = (name: string, ...lines: string[]) => {
      writeFileSync(join(directory, name), `${lines.join('\n')}\n`);
    };
    const local = 'eth0 0002000A 00000000 0001 0 0 100 00FFFFFF 0 0 0';
    const header =
      'Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT';
    write('route', header, local);
    expect(defaultRoutes(directory)).toEqual(new Set());
    write(
      'route',
      header,
      'eth0 00000000 0100000A 0003 0 0 100 00000000 0 0 0',
      local,
    );
    const zero = '0'.repeat(32);
    const via = `fe80${'0'.repeat(27)}1`;
    write(
      'ipv6_route',
      `${zero} 00 ${zero} 00 ${via} 00000400 00000001 00000000 00000003 wlan0`,
      `${zero} 00 ${zero} 00 ${zero} ffffffff 00000001 00000000 00200200 lo`,
      `fe80${'0'.repeat(28)} 40 ${zero} 00 ${zero} 00000100 00000001 0 1 wlan0`,
    );
    expect(defaultRoutes(directory)).toEqual(
      new Set(['eth0 0100000A', `wlan0 ${via}`]),
    );
  });
});

describe('the journal', () => {
  const event = (startedMs: number, eventId: string) => ({
    eventId,
    bindingId: BINDING,
    revisionId: BINDING,
    startedMs,
    playedMs: 1,
  });

  it('holds back what started after a play that is still open', () => {
    const journal = new Journal(openTestContent(temporaryDirectory()).store);
    const pending = () => journal.pending(10).map(({ eventId }) => eventId);
    journal.update(event(START + 1, 'open'));
    journal.finish({ ...event(START + 2, 'late'), outcome: 'completed' });
    journal.finish({ ...event(START, 'early'), outcome: 'completed' });
    expect(pending()).toEqual(['early']);
    journal.finish({ ...event(START + 1, 'open'), outcome: 'completed' });
    expect(pending()).toEqual(['early', 'open', 'late']);
  });
});

it('adds the activation time to a database of the version before', () => {
  const directory = temporaryDirectory();
  openTestContent(directory).store.close();
  const database = new DatabaseSync(join(directory, 'agent.db'));
  database.exec(`ALTER TABLE activation DROP COLUMN activated_ms;
    UPDATE activation SET count = 7; PRAGMA user_version = 2`);
  database.close();
  const { store } = openTestContent(directory);
  expect(store.activatedMs()).toBeNull();
  expect(store.activationCount()).toBe(7);
});

it('reports a lost history without a player', async () => {
  const directory = temporaryDirectory();
  mkdirSync(directory, { recursive: true });
  const expiresAt = new Date().toISOString();
  await pair(directory, service, 'code', () =>
    Promise.resolve(Response.json({ bindingId: BINDING, expiresAt })),
  );
  const reports: unknown[] = [];
  const answers: Record<string, object> = {
    challenges: { nonce: 'a'.repeat(43), expiresAt },
    tokens: { accessToken: 'test' },
    heartbeat: { id: BINDING, serverTime: expiresAt },
  };
  const sync = new Sync({
    service,
    identity: readIdentity(directory)!,
    softwareVersion: 'test',
    playback: null,
    failure: 'history-lost',
    dataDirectory: directory,
    clock: new SimulatedClock(START),
    disk: simulatedDisk(),
    watchNetwork: () => () => {},
    onAccepted: () => {},
    onRevoked: () => {},
    log: () => {},
    fetch: (url, init) => {
      const route = (url as string).split('/').at(-1)!;
      if (route === 'heartbeat') reports.push(JSON.parse(init!.body as string));
      return Promise.resolve(Response.json(answers[route]));
    },
  });
  onTestFinished(() => sync.stop());
  await expect.poll(() => reports).toHaveLength(1);
  expect(heartbeatSchema.parse(reports[0])).toMatchObject({
    active: null,
    errors: ['history-lost'],
    clock: { trusted: false, source: 'none' },
  });
});

it('refuses to read a damaged identity without repeating it', () => {
  const directory = temporaryDirectory();
  const path = join(directory, 'identity.json');
  writeFileSync(path, '{"privateKey":"secret"');
  onTestFinished(() => {
    rmSync(path, { force: true });
  });
  let message = '';
  try {
    readIdentity(directory);
  } catch (error) {
    message = String(error);
  }
  expect(message).toContain('cannot be read');
  expect(message).not.toContain('secret');
});
