import {
  loopbackPaths,
  outcomeReportSchema,
  progressReportSchema,
  STATE_INTERVAL_MS,
  type DisplayState,
  type OutcomeReport,
  type ProgressReport,
} from '@lumora/contracts';
import { readFile } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Stands in for the player agent in browser tests only. It implements the
 * transport of docs/player-loopback.md, serves the built renderer and records
 * what the renderer reports. It decides nothing about the content.
 */

const dist = fileURLToPath(new URL('../dist', import.meta.url));

const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; " +
  "media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'none'";

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};

export interface MediaFile {
  type: string;
  content: Buffer;
  /** Sends this many bytes of the file and then keeps the client waiting. */
  stallAfter?: number;
}

export type Unnumbered = DisplayState extends infer State
  ? State extends DisplayState
    ? Omit<State, 'sequence'>
    : never
  : never;

export class FakeAgent {
  readonly media = new Map<string, MediaFile>();
  readonly progress: (ProgressReport & { at: number })[] = [];
  readonly outcomes: (OutcomeReport & { at: number })[] = [];
  /** Requests that the real agent would reject. */
  readonly violations: string[] = [];
  /** Answers to the next POST requests. `drop` closes the connection. */
  readonly nextReplies: (number | 'drop')[] = [];
  posts = 0;
  connections = 0;
  sequence = 1000;

  readonly #server = createServer((request, response) => {
    this.#handle(request, response).catch((error: unknown) => {
      this.violations.push(String(error));
      response.destroy();
    });
  });
  #stream: ServerResponse | null = null;
  #current: DisplayState | null = null;
  #sentAt = 0;
  #repeat: NodeJS.Timeout | undefined;

  get origin(): string {
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#server.listen(0, '127.0.0.1', resolve);
    });
  }

  async stop(): Promise<void> {
    this.pause();
    this.#server.closeAllConnections();
    await new Promise((resolve) => this.#server.close(resolve));
  }

  /** Sends a new state and repeats it every second, as the agent does. */
  send(state: Unnumbered): void {
    this.sequence += 1;
    this.#current = { ...state, sequence: this.sequence };
    this.#sentAt = performance.now();
    this.sendRaw(JSON.stringify(this.#current));
    clearInterval(this.#repeat);
    this.#repeat = setInterval(() => this.#sendCurrent(), STATE_INTERVAL_MS);
  }

  sendRaw(data: string): void {
    this.#stream?.write(`data: ${data}\n\n`);
  }

  /** Stops sending, but keeps the connection open. */
  pause(): void {
    clearInterval(this.#repeat);
  }

  disconnect(): void {
    this.#stream?.destroy();
    this.#stream = null;
  }

  #sendCurrent(): void {
    if (!this.#current) return;
    const elapsed = performance.now() - this.#sentAt;
    const now = Date.parse(this.#current.now) + elapsed;
    if (this.#current.until && now >= Date.parse(this.#current.until)) return;
    this.sendRaw(
      JSON.stringify({ ...this.#current, now: new Date(now).toISOString() }),
    );
  }

  async #handle(request: IncomingMessage, response: ServerResponse) {
    const { method, headers } = request;
    const { pathname } = new URL(request.url ?? '/', this.origin);
    const { origin } = this;
    if (
      headers.host !== new URL(origin).host ||
      (headers.origin !== undefined && headers.origin !== origin) ||
      !['same-origin', 'none', undefined].includes(headers['sec-fetch-site'])
    ) {
      this.violations.push(`foreign ${method} ${pathname}`);
      response.writeHead(403).end();
    } else if (method === 'POST') {
      await this.#receive(pathname, request, response);
    } else if (pathname === loopbackPaths.state) {
      this.connections += 1;
      this.disconnect();
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
      });
      response.flushHeaders();
      this.#stream = response;
      this.#sendCurrent();
    } else if (pathname.startsWith('/media/')) {
      this.#sendMedia(pathname.slice('/media/'.length), request, response);
    } else {
      await sendAsset(pathname, response);
    }
  }

  async #receive(
    path: string,
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    this.posts += 1;

    const reply = this.nextReplies.shift();
    if (reply === 'drop') {
      response.destroy();
      return;
    }
    const { origin, 'content-type': type } = request.headers;
    if (origin === undefined || type !== 'application/json') {
      this.violations.push(`POST ${path} without origin or JSON type`);
    }
    const at = performance.now();
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
    if (path === loopbackPaths.progress) {
      this.progress.push({ ...progressReportSchema.parse(body), at });
    } else if (path === loopbackPaths.outcome) {
      this.outcomes.push({ ...outcomeReportSchema.parse(body), at });
    } else {
      this.violations.push(`POST ${path}`);
    }
    response.writeHead(reply ?? 204).end();
  }

  #sendMedia(
    digest: string,
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    const file = this.media.get(digest);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    const { content, type, stallAfter = Infinity } = file;
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = Number(range?.[1] ?? 0);
    const end = Math.min(
      range?.[2] ? Number(range[2]) + 1 : content.length,
      content.length,
    );
    response.writeHead(range ? 206 : 200, {
      'content-type': type,
      'content-length': end - start,
      'accept-ranges': 'bytes',
      ...(range && {
        'content-range': `bytes ${start}-${end - 1}/${content.length}`,
      }),
    });
    response.write(content.subarray(start, Math.min(end, stallAfter)));
    if (end <= stallAfter) response.end();
  }
}

async function sendAsset(pathname: string, response: ServerResponse) {
  const path = normalize(pathname === '/' ? '/index.html' : pathname);
  try {
    const content = await readFile(join(dist, path));
    response
      .writeHead(200, {
        'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
        'content-security-policy': CONTENT_SECURITY_POLICY,
      })
      .end(content);
  } catch {
    response.writeHead(404).end();
  }
}
