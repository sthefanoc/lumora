import { randomUUID } from 'node:crypto';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { createServer, get, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { heartbeatSchema, type PlaybackEventReport } from '@lumora/contracts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { readSet } from '../activate.ts';
import { SimulatedPlayer } from '../testing/player.ts';
import {
  BINDING,
  manifestWith,
  mediaItem,
  openTestContent,
  simulatedDisk,
  START,
  syntheticAsset,
  temporaryDirectory,
} from '../testing/support.ts';
import {
  DeviceClient,
  RevokedError,
  ServiceError,
  type Fetch,
} from './client.ts';
import { Downloads } from './downloads.ts';
import {
  fingerprintOf,
  pair,
  readIdentity,
  removeContent,
  writeIdentity,
} from './identity.ts';
import { Loop } from './loop.ts';
import { watchNetwork } from './network.ts';
import { Sync } from './sync.ts';

const service = { url: 'http://127.0.0.1', audience: 'test' };
const expiresAt = new Date(START + 60_000).toISOString();
const challenge = { nonce: 'a'.repeat(43), expiresAt };
const json = (data: unknown, status = 200) => Response.json(data, { status });
const claim = () =>
  Promise.resolve(json({ bindingId: BINDING, expiresAt }, 201));

async function listen(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

// The origin supports Range. The proxy closes each contact after 5 MB,
// without warning the downloader that the rest is missing.
async function faultProxy(bytes: Buffer) {
  const requests: {
    range: string | undefined;
    version: string | undefined;
    auth: string | undefined;
  }[] = [];
  const origin = await listen((req, res) => {
    const start = Number(req.headers.range?.slice(6, -1) ?? 0);
    res.setHeader('ETag', '"stable"');
    if (start) {
      res.statusCode = 206;
      res.setHeader(
        'Content-Range',
        'bytes ' + start + '-' + (bytes.length - 1) + '/' + bytes.length,
      );
    }
    res.end(bytes.subarray(start));
  });
  const url = await listen((req, res) => {
    requests.push({
      range: req.headers.range,
      version: req.headers['if-range']?.toString(),
      auth: req.headers.authorization,
    });
    const upstream = get(origin, { headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode!, {
        ETag: answer.headers.etag!,
        ...(answer.headers['content-range'] && {
          'Content-Range': answer.headers['content-range'],
        }),
      });
      let remaining = 5_000_000;
      answer.on('data', (chunk: Buffer) => {
        res.write(chunk.subarray(0, remaining));
        remaining -= chunk.length;
        if (remaining <= 0) {
          answer.destroy();
          res.end();
        }
      });
      answer.on('end', () => res.end());
    });
    upstream.on('error', () => res.destroy());
  });
  return { url, requests };
}

async function paired(directory: string) {
  const pairing = await pair(directory, service, '7K3QX-9MDTA', claim);
  const identity = readIdentity(directory)!;
  expect(pairing.fingerprint).toBe(fingerprintOf(identity));
  return identity;
}

async function connect(
  sim: SimulatedPlayer,
  respond: (route: string, init: RequestInit) => Response,
) {
  const { directory } = sim.content;
  const identity = await paired(directory);
  const failures: string[] = [];
  let reconnect = () => {};
  const fetch: Fetch = (input, init = {}) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (!url.startsWith(service.url + '/v1/'))
      return globalThis.fetch(input, init);
    const route = new URL(url).pathname;
    if (route === '/v1/devices/challenges')
      return Promise.resolve(json(challenge));
    if (route === '/v1/devices/tokens')
      return Promise.resolve(json({ accessToken: 'test' }));
    return Promise.resolve(respond(route, init));
  };
  const sync = new Sync({
    service,
    identity,
    softwareVersion: 'test',
    playback: sim,
    failure: null,
    dataDirectory: directory,
    clock: sim.clock,
    disk: simulatedDisk(),
    onAccepted: () => {},
    onRevoked: () => {
      throw new Error('unexpected revocation');
    },
    fetch,
    watchNetwork(onReturn) {
      reconnect = onReturn;
      return () => {};
    },
    log(event, details) {
      if (event === 'sync-failed') failures.push(String(details?.code));
    },
  });
  onTestFinished(() => sync.stop());
  return { sync, failures, reconnect };
}

describe('T06 through a fault proxy', () => {
  it('rejects invalid schedules and activates one complete 20 MB transfer over four contacts', async () => {
    const directory = temporaryDirectory();
    const content = openTestContent(directory);
    const sim = await SimulatedPlayer.start(content, { generation: 2 });
    const { asset, bytes } = syntheticAsset('a'.repeat(20_000_000));
    const { url, requests } = await faultProxy(bytes);
    const valid = manifestWith({
      generation: 3,
      assets: [asset],
      items: [mediaItem(asset, 0)],
    });
    let manifest = manifestWith({ generation: 1 });
    let unchanged = false;
    const tags: string[] = [];
    const { failures, reconnect } = await connect(sim, (route, init) => {
      if (route.endsWith('/heartbeat'))
        return json({ id: randomUUID(), serverTime: expiresAt });
      if (route.endsWith('/manifest')) {
        tags.push(new Headers(init.headers).get('if-none-match') ?? '');
        return unchanged
          ? new Response(null, { status: 304 })
          : new Response(manifest);
      }
      if (route.endsWith('/' + asset.digest)) return json({ url });
      throw new Error(route);
    });
    const wait = { timeout: 5000 };
    await expect.poll(() => failures, wait).toContain('old-generation');
    manifest = manifestWith({ generation: 3, bindingId: randomUUID() });
    reconnect();
    await expect.poll(() => failures, wait).toContain('wrong-binding');
    manifest =
      valid.slice(0, valid.lastIndexOf('.') + 1) +
      Buffer.alloc(64).toString('base64url');
    reconnect();
    await expect.poll(() => failures, wait).toContain('bad-signature');
    expect(requests).toEqual([]);
    expect(content.store.highestAccepted(BINDING)).toBe(2);
    manifest = valid;
    reconnect();
    for (const offset of [5_000_000, 10_000_000, 15_000_000]) {
      await expect
        .poll(
          () =>
            statSync(join(directory, 'downloads', asset.digest), {
              throwIfNoEntry: false,
            })?.size,
          wait,
        )
        .toBe(offset);
      expect(readSet(content, 'active')?.payload.generation).toBe(2);
      unchanged = true;
      reconnect();
    }
    await expect.poll(() => content.store.activationCount(), wait).toBe(2);
    const active = readSet(content, 'active')!;
    expect(active.jws).toBe(valid);
    expect(tags.at(-1)).toBe('"' + active.digest + '"');
    expect(requests).toEqual(
      [0, 5_000_000, 10_000_000, 15_000_000].map((offset) => ({
        range: offset ? 'bytes=' + offset + '-' : undefined,
        version: offset ? '"stable"' : undefined,
        auth: undefined,
      })),
    );
    expect(await content.cache.verify(asset)).toBe(true);
    await sim.reboot();
    expect(sim.media?.digest).toBe(asset.digest);
    expect(content.store.activationCount()).toBe(2);
  }, 30000);

  it('discards a part when the partial response names another object version', async () => {
    const directory = temporaryDirectory();
    const { asset } = syntheticAsset('abcd');
    const fetch = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(new Response('ab', { headers: { etag: '"one"' } }))
      .mockResolvedValueOnce(
        new Response('cd', {
          status: 206,
          headers: { etag: '"two"', 'content-range': 'bytes 2-3/4' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('abcd', { headers: { etag: '"two"' } }),
      );
    const files = new Downloads(directory, fetch);
    await files.keepOnly([asset]);
    const receive = () =>
      files.receive(
        asset,
        () => Promise.resolve('https://example.test'),
        new AbortController().signal,
        () => {},
      );
    await expect(receive()).rejects.toMatchObject({
      code: 'download-incomplete',
    });
    await expect(receive()).rejects.toMatchObject({ code: 'download-refused' });
    expect(existsSync(files.path(asset.digest))).toBe(false);
    await receive();
    expect(new Headers(fetch.mock.calls[2]![1]?.headers).has('range')).toBe(
      false,
    );
  });
});

it('uploads oldest first, repeats unconfirmed gaps and counts refused events', async () => {
  const sim = await SimulatedPlayer.start(
    openTestContent(temporaryDirectory()),
  );
  const { journal } = sim;
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  for (const index of [2, 0, 1])
    journal.finish({
      bindingId: BINDING,
      eventId: ids[index]!,
      revisionId: randomUUID(),
      startedMs: START + index,
      playedMs: 20,
      outcome: 'completed',
    });
  const reports: unknown[] = [];
  const batches: string[][] = [];
  const { sync, failures } = await connect(sim, (route, init) => {
    if (route.endsWith('/heartbeat')) {
      reports.push(JSON.parse(init.body as string));
      return reports.length === 1
        ? json({})
        : json({ id: randomUUID(), serverTime: expiresAt });
    }
    if (route.endsWith('/events')) {
      const { events } = JSON.parse(init.body as string) as {
        events: PlaybackEventReport[];
      };
      batches.push(events.map((e) => e.id));
      return json({
        acknowledged: ids.slice(0, 2),
        errors: [{ index: 2, id: ids[2] }],
      });
    }
    return new Response(null, { status: 304 });
  });
  await expect.poll(() => failures).toContain('unexpected-answer');
  await expect.poll(() => journal.queuedCount()).toBe(0);
  expect(batches).toEqual([ids]);
  expect(journal.loss().count).toBe(1);
  expect(journal.gaps()[0]?.fromMs).toBeNull();
  sync.report();
  await expect.poll(() => journal.gaps()).toEqual([]);
  const [first, second] = reports.map((r) => heartbeatSchema.parse(r));
  expect(first?.events.gaps).toMatchObject([{ from: null }]);
  expect(second?.events.gaps).toEqual(first?.events.gaps);
});

it('only treats a signed token refusal with binding_revoked as revocation', async () => {
  const directory = temporaryDirectory();
  const identity = await paired(directory);
  const client = new DeviceClient(
    service,
    identity,
    () => {},
    vi
      .fn<Fetch>()
      .mockResolvedValueOnce(json(challenge))
      .mockResolvedValueOnce(json({ code: 'binding_pending' }, 403))
      .mockResolvedValueOnce(json(challenge))
      .mockResolvedValueOnce(json({ code: 'binding_revoked' }, 401)),
  );
  await expect(
    client.request('GET', '/device/manifest'),
  ).rejects.toBeInstanceOf(ServiceError);
  expect(readIdentity(directory)).toEqual(identity);
  await expect(
    client.request('GET', '/device/manifest'),
  ).rejects.toBeInstanceOf(RevokedError);
  writeIdentity(directory, { ...identity, state: 'current' });
  await expect(pair(directory, service, 'code', claim)).rejects.toMatchObject({
    code: 'already-paired',
  });
  writeFileSync(join(directory, 'agent.db'), 'queued');
  writeFileSync(join(directory, 'identity.json.new'), 'key');
  expect(removeContent(directory)).toBe(true);
  expect(readIdentity(directory)).toMatchObject({ state: 'current' });
  expect(existsSync(join(directory, 'identity.json.new'))).toBe(false);
  expect(removeContent(directory)).toBe(false);
  expect(existsSync(join(directory, 'agent.db'))).toBe(false);
});

it('starts a new authentication when the network returns during one', async () => {
  const identity = await paired(temporaryDirectory());
  const fetch = vi
    .fn<Fetch>()
    // The old connection never answers.
    .mockImplementationOnce(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    )
    .mockResolvedValueOnce(json(challenge))
    .mockResolvedValueOnce(json({ accessToken: 'test' }))
    .mockResolvedValueOnce(json({ ok: true }));
  const client = new DeviceClient(service, identity, () => {}, fetch);
  const waiting = expect(
    client.request('GET', '/device/manifest'),
  ).rejects.toThrow('Aborted');
  client.reset();
  await expect(
    client.request('GET', '/device/manifest'),
  ).resolves.toMatchObject({ status: 200 });
  await waiting;
});

it('backs off and wakes on the first new route', async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const run = vi.fn().mockRejectedValue(new Error('offline'));
  const loop = new Loop({
    run,
    random: () => 1,
    onFailure: () => {},
    onRevoked: () => {},
    onSuccess: () => {},
  });
  const routes = new Set<string>();
  const stop = watchNetwork(
    () => loop.restart(),
    () => new Set(routes),
  );
  await vi.advanceTimersByTimeAsync(14999);
  expect(run).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(run).toHaveBeenCalledTimes(3);
  routes.add('eth0');
  await vi.advanceTimersByTimeAsync(1000);
  expect(run).toHaveBeenCalledTimes(4);
  stop();
  await loop.stop();
});

it('honors Retry-After even when another loop or a new route wakes the task', async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const run = vi
    .fn()
    .mockRejectedValueOnce(new ServiceError(429, 'limited', 60_000))
    .mockResolvedValue(60_000);
  const loop = new Loop({
    run,
    random: () => 1,
    onFailure: () => {},
    onRevoked: () => {},
    onSuccess: () => {},
  });
  await vi.advanceTimersByTimeAsync(1000);
  loop.retry();
  await vi.advanceTimersByTimeAsync(1000);
  loop.restart();
  await vi.advanceTimersByTimeAsync(57999);
  expect(run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(run).toHaveBeenCalledTimes(2);
  await loop.stop();
});
