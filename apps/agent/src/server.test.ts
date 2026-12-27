import { mkdirSync, writeFileSync } from 'node:fs';
import {
  request as send,
  type IncomingHttpHeaders,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import type { DisplayState } from '@lumora/contracts';
import type { Connection, Playback } from './player.ts';
import { startLoopbackServer } from './server.ts';
import { syntheticAsset, temporaryDirectory } from './testing/support.ts';

const file = syntheticAsset('0123456789');
const playId = '8e4b2d17-6c3a-4f95-b0d8-1a7c9e5f3b26';
const progress = { sequence: 1, playId, playedMs: 5_000 };
const outcome = { playId, outcome: 'completed', playedMs: 10_000 };

let address: string;
let server: Server;
let calls: unknown[];
let connections: Connection[];

beforeEach(async () => {
  const directory = temporaryDirectory();
  const renderer = join(directory, 'renderer');
  mkdirSync(join(renderer, 'assets'), { recursive: true });
  writeFileSync(join(renderer, 'index.html'), '<!doctype html>');
  writeFileSync(join(renderer, 'assets', 'main.js'), 'start();');
  writeFileSync(join(directory, 'secret'), 'secret');
  writeFileSync(join(directory, 'media'), file.bytes);
  calls = [];
  connections = [];
  const playback: Playback = {
    connect: (connection) => connections.push(connection),
    disconnect: (connection) => calls.push(['disconnect', connection]),
    progress: (report) => calls.push(report),
    outcome: (report) => {
      calls.push(report);
      return report.playedMs === 10_000;
    },
    media: (digest) =>
      Promise.resolve(
        digest === file.asset.digest
          ? { path: join(directory, 'media'), asset: file.asset }
          : null,
      ),
  };
  server = await startLoopbackServer({
    port: 0,
    rendererDirectory: renderer,
    playback,
    log: () => {},
  });
  address = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
});

interface Options {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** Sends exactly the given headers, unlike fetch. */
function request(
  path: string,
  { method = 'GET', headers, body }: Options = {},
) {
  const [host, port] = address.split(':');
  return new Promise<{
    status: number | undefined;
    headers: IncomingHttpHeaders;
    body: string;
  }>((resolve, reject) => {
    const outgoing = send(
      { host, port, path, method, headers: { Host: address, ...headers } },
      (response) => {
        let text = '';
        response.on('data', (data: Buffer) => (text += data.toString()));
        response.on('end', () => {
          const { statusCode: status, headers } = response;
          resolve({ status, headers, body: text });
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

const post = (path: string, value: unknown, headers = {}) =>
  request(path, {
    method: 'POST',
    headers: {
      Origin: `http://${address}`,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: typeof value === 'string' ? value : JSON.stringify(value),
  });

describe('access', () => {
  it('listens on the loopback address only', () => {
    expect(server.address()).toMatchObject({ address: '127.0.0.1' });
  });

  it.each([
    ['no origin', {}],
    ['its own origin', { origin: 'own' }],
    ['a navigation', { 'Sec-Fetch-Site': 'none' }],
    ['a same-origin request', { 'Sec-Fetch-Site': 'same-origin' }],
  ])('accepts a GET with %s', async (_, headers: Record<string, string>) => {
    const { origin, ...others } = headers;
    const own = origin ? { Origin: `http://${address}` } : {};
    const { status } = await request('/', { headers: { ...others, ...own } });
    expect(status).toBe(200);
  });

  const foreign: [string, Record<string, string>][] = [
    ['another host', { Host: 'attacker.example' }],
    ['a host name for loopback', { Host: 'localhost' }],
    ['another port', { Host: '127.0.0.1:1' }],
    ['another origin', { Origin: 'http://attacker.example' }],
    ['a null origin', { Origin: 'null' }],
    ['a cross-site request', { 'Sec-Fetch-Site': 'cross-site' }],
    ['a same-site request', { 'Sec-Fetch-Site': 'same-site' }],
  ];
  describe.each(foreign)('with %s', (_, headers) => {
    it.each(['/', '/v1/state', `/media/${file.asset.digest}`])(
      'rejects GET %s',
      async (path) => {
        const response = await request(path, { headers });
        expect(response).toMatchObject({ status: 403, body: '' });
        expect(connections).toEqual([]);
      },
    );

    it('rejects reports', async () => {
      const responses = [
        await post('/v1/progress', progress, headers),
        await post('/v1/outcome', outcome, headers),
      ];
      expect(responses.map(({ status }) => status)).toEqual([403, 403]);
      expect(calls).toEqual([]);
    });
  });

  it('rejects a POST without an origin', async () => {
    const { status } = await request('/v1/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(progress),
    });
    expect(status).toBe(403);
  });

  it('sends the policy and no CORS header with every response', async () => {
    for (const path of ['/', '/missing', `/media/${file.asset.digest}`]) {
      const { headers } = await request(path);
      expect(headers['content-security-policy']).toBe(
        "default-src 'none'; script-src 'self'; style-src 'self'; " +
          "img-src 'self'; media-src 'self'; font-src 'self'; " +
          "connect-src 'self'; base-uri 'none'; form-action 'none'; " +
          "frame-ancestors 'none'",
      );
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers).not.toHaveProperty('access-control-allow-origin');
    }
  });
});

describe('pages', () => {
  it('serves the renderer with its types', async () => {
    expect((await request('/')).headers['content-type']).toBe(
      'text/html; charset=utf-8',
    );
    const script = await request('/assets/main.js');
    expect(script.body).toBe('start();');
    expect(script.headers['content-type']).toBe(
      'text/javascript; charset=utf-8',
    );
  });

  it.each(['/../secret', '/%2e%2e/secret', '/assets', '/media/x'])(
    'returns 404 for %s',
    async (path) => {
      expect((await request(path)).status).toBe(404);
    },
  );

  it('rejects other methods', async () => {
    const headers = { Origin: `http://${address}` };
    for (const method of ['PUT', 'DELETE', 'OPTIONS', 'POST']) {
      expect((await request('/', { method, headers })).status).toBe(405);
    }
  });
});

describe('media', () => {
  const path = `/media/${file.asset.digest}`;

  it('serves a file with its type', async () => {
    const { status, headers, body } = await request(path);
    expect({ status, body }).toEqual({ status: 200, body: '0123456789' });
    expect(headers).toMatchObject({
      'content-type': 'image/png',
      'content-length': '10',
      'accept-ranges': 'bytes',
    });
  });

  it.each([
    ['bytes=0-3', '0123', 'bytes 0-3/10'],
    ['bytes=8-', '89', 'bytes 8-9/10'],
    ['bytes=-3', '789', 'bytes 7-9/10'],
    ['bytes=8-99', '89', 'bytes 8-9/10'],
  ])('serves the range %s', async (range, body, contentRange) => {
    const response = await request(path, { headers: { Range: range } });
    expect(response).toMatchObject({ status: 206, body });
    expect(response.headers['content-range']).toBe(contentRange);
  });

  it.each(['bytes=10-', 'bytes=-0'])('refuses the range %s', async (range) => {
    const response = await request(path, { headers: { Range: range } });
    expect(response.status).toBe(416);
    expect(response.headers['content-range']).toBe('bytes */10');
  });

  it.each(['bytes=5-2', 'bytes=0-1,3-4', 'items=0-1'])(
    'ignores the invalid or multiple range %s',
    async (range) => {
      const response = await request(path, { headers: { Range: range } });
      expect(response.status).toBe(200);
    },
  );

  it('returns 404 for any other digest', async () => {
    expect((await request(`/media/${'0'.repeat(64)}`)).status).toBe(404);
  });
});

describe('reports', () => {
  it('passes valid reports on', async () => {
    expect((await post('/v1/progress', progress)).status).toBe(204);
    expect((await post('/v1/outcome', outcome)).status).toBe(204);
    expect(calls).toEqual([progress, outcome]);
  });

  it.each([
    ['an unknown field', { ...progress, token: 'x' }],
    ['a missing field', { playId }],
    ['no JSON', '{'],
    ['a large body', ' '.repeat(5_000) + JSON.stringify(progress)],
  ])('rejects %s', async (_, value) => {
    expect((await post('/v1/progress', value)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('answers an outcome that the player rejects with 400', async () => {
    const implausible = { ...outcome, playedMs: 0 };
    expect((await post('/v1/outcome', implausible)).status).toBe(400);
  });

  it('requires JSON as the content type', async () => {
    const headers = { 'Content-Type': 'text/plain' };
    expect((await post('/v1/outcome', outcome, headers)).status).toBe(400);
  });
});

describe('states', () => {
  it('streams complete states and reports the end', async () => {
    const response = await fetch(`http://${address}/v1/state`);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const reader = response.body!.getReader();
    const state = { mode: 'slate', sequence: 1 } as DisplayState;
    connections[0]?.send(state);
    const chunk = (await reader.read()) as { value: Uint8Array };
    expect(new TextDecoder().decode(chunk.value)).toBe(
      `data: ${JSON.stringify(state)}\n\n`,
    );
    connections[0]?.close();
    expect((await reader.read()).done).toBe(true);
    await expect.poll(() => calls).toEqual([['disconnect', connections[0]]]);
  });
});
