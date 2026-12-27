import { createReadStream, readFileSync, readdirSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  loopbackPaths,
  outcomeReportSchema,
  progressReportSchema,
} from '@lumora/contracts';
import { messageOf, type Log } from './log.ts';
import type { Connection, Playback } from './player.ts';

/** The only address. It is not configurable, so nothing else can connect. */
const HOST = '127.0.0.1';
const MAX_REPORT_BYTES = 1_024;
/** Unsent data of a renderer that stopped reading. */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "media-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

const PAGE_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

interface Page {
  type: string;
  body: Buffer;
}

export interface LoopbackOptions {
  /** 0 selects a free port. */
  port: number;
  /** Built renderer with an `index.html`. */
  rendererDirectory: string;
  playback: Playback;
  log: Log;
}

/** Serves the renderer and the routes in docs/player-loopback.md. */
export async function startLoopbackServer({
  port,
  rendererDirectory,
  playback,
  log,
}: LoopbackOptions): Promise<Server> {
  const pages = readPages(rendererDirectory);
  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      log('request-failed', { message: messageOf(error) });
      if (response.headersSent) response.destroy();
      else respond(response, 500);
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      response.setHeader(name, value);
    }
    const { port: actualPort } = server.address() as AddressInfo;
    if (!isOwnRequest(request, `${HOST}:${actualPort}`)) {
      return respond(response, 403);
    }

    const { method, url = '' } = request;
    if (method === 'POST') {
      if (url === loopbackPaths.progress) {
        const report = await readReport(request, progressReportSchema);
        if (report) playback.progress(report);
        return respond(response, report ? 204 : 400);
      }
      if (url === loopbackPaths.outcome) {
        const report = await readReport(request, outcomeReportSchema);
        const isAccepted = report !== null && playback.outcome(report);
        return respond(response, isAccepted ? 204 : 400);
      }
    }
    if (method !== 'GET') return respond(response, 405);
    if (url === loopbackPaths.state) return streamStates(response);

    const digest = /^\/media\/([0-9a-f]{64})$/.exec(url)?.[1];
    if (digest !== undefined) return sendMedia(request, response, digest);

    const page = pages.get(url);
    if (!page) return respond(response, 404);
    response.setHeader('Content-Type', page.type);
    response.end(page.body);
  }

  function streamStates(response: ServerResponse) {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.flushHeaders();
    const connection: Connection = {
      send(state) {
        if (response.writableLength > MAX_BUFFERED_BYTES) response.destroy();
        else response.write(`data: ${JSON.stringify(state)}\n\n`);
      },
      close: () => response.end(),
    };
    response.on('close', () => {
      playback.disconnect(connection);
    });
    playback.connect(connection);
  }

  async function sendMedia(
    request: IncomingMessage,
    response: ServerResponse,
    digest: string,
  ) {
    const media = await playback.media(digest);
    if (!media) return respond(response, 404);
    const { byteLength, mimeType } = media.asset;
    response.setHeader('Accept-Ranges', 'bytes');
    const range = parseRange(request.headers.range, byteLength);
    if (range === 'unsatisfiable') {
      response.setHeader('Content-Range', `bytes */${byteLength}`);
      return respond(response, 416);
    }
    const { start, end } = range ?? { start: 0, end: byteLength - 1 };
    if (range) {
      response.setHeader(
        'Content-Range',
        `bytes ${start}-${end}/${byteLength}`,
      );
    }
    const file = createReadStream(media.path, { start, end });
    response.writeHead(range ? 206 : 200, {
      'Content-Type': mimeType,
      'Content-Length': end - start + 1,
    });
    try {
      await pipeline(file, response);
    } catch (error) {
      // Chromium drops a request when it seeks or has enough data.
      if (!request.destroyed) throw error;
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, resolve);
  });
  return server;
}

/** Host, origin and fetch metadata rules of the loopback contract. */
function isOwnRequest({ method, headers }: IncomingMessage, address: string) {
  const { host, origin } = headers;
  if (host !== address) return false;
  if (
    origin === undefined ? method !== 'GET' : origin !== `http://${address}`
  ) {
    return false;
  }
  const site = headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

interface ReportSchema<T> {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: unknown };
}

async function readReport<T>(
  request: IncomingMessage,
  schema: ReportSchema<T>,
): Promise<T | null> {
  const type = request.headers['content-type']?.split(';')[0]?.trim();
  if (type?.toLowerCase() !== 'application/json') return null;
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length <= MAX_REPORT_BYTES) chunks.push(chunk);
  }
  if (length > MAX_REPORT_BYTES) return null;
  try {
    const parsed = schema.safeParse(
      JSON.parse(Buffer.concat(chunks).toString('utf8')),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A single byte range. Anything else is ignored, as RFC 9110 allows. */
function parseRange(
  header: string | undefined,
  length: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match) return null;
  const [, first = '', last = ''] = match;
  if (first === '') {
    if (last === '') return null;
    const suffix = Number(last);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, length - suffix), end: length - 1 };
  }
  const start = Number(first);
  if (last !== '' && Number(last) < start) return null;
  if (start >= length) return 'unsatisfiable';
  const end = last === '' ? length - 1 : Math.min(Number(last), length - 1);
  return { start, end };
}

function respond(response: ServerResponse, status: number): void {
  response.writeHead(status);
  response.end();
}

/** Reads the renderer once, so a request path never reaches the disk. */
function readPages(directory: string): Map<string, Page> {
  const pages = new Map<string, Page>();
  const entries = readdirSync(directory, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const url = `/${relative(directory, path).split(sep).join('/')}`;
    pages.set(url, {
      type: PAGE_TYPES[extname(path)] ?? 'application/octet-stream',
      body: readFileSync(path),
    });
  }
  const index = pages.get('/index.html');
  if (!index) throw new Error(`No index.html in ${directory}`);
  pages.set('/', index);
  return pages;
}
