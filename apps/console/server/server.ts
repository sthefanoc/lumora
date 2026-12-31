import { readdir, readFile } from 'node:fs/promises';
import {
  createServer,
  request as forward,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import path from 'node:path';
import type { ServerConfig } from './config.ts';

/**
 * Serves the built console. It has no access to data: the page talks to the
 * API on the same origin with the token of the signed-in person.
 */

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

export function securityHeaders({
  identityOrigins,
  storageOrigin,
}: Pick<ServerConfig, 'identityOrigins' | 'storageOrigin'>) {
  const policy = {
    'default-src': "'none'",
    'script-src': "'self'",
    'style-src': "'self'",
    'font-src': "'self'",
    'img-src': `'self' ${storageOrigin}`,
    'media-src': storageOrigin,
    'connect-src': ["'self'", ...identityOrigins, storageOrigin].join(' '),
    'base-uri': "'none'",
    'form-action': "'none'",
    'frame-ancestors': "'none'",
  };
  return {
    'Content-Security-Policy': Object.entries(policy)
      .map((entry) => entry.join(' '))
      .join('; '),
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}

/** @param directory Result of `vite build`. */
export async function createConsoleServer(
  config: ServerConfig,
  directory: string,
): Promise<Server> {
  const headers = securityHeaders(config);
  // Reading everything first means that a request can never name a file.
  const files = new Map<string, Buffer>();
  for (const entry of await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const name = path.relative(directory, file).split(path.sep).join('/');
    files.set(`/${name}`, await readFile(file));
  }
  const page = files.get('/index.html');
  if (!page) throw new Error('Build the console first');

  return createServer((request, response) => {
    const [pathname = '/'] = (request.url ?? '/').split('?');
    if (config.apiProxyUrl && pathname.startsWith('/v1/')) {
      forwardToApi(config.apiProxyUrl, request, response);
      return;
    }
    const send = (
      status: number,
      type: string,
      body: Buffer | string,
      cache = 'no-store',
    ) => {
      response.writeHead(status, {
        ...headers,
        'Content-Type': type,
        'Cache-Control': cache,
        'Content-Length': Buffer.byteLength(body),
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      send(405, 'text/plain', '');
      return;
    }
    if (pathname === '/healthz') return send(200, 'text/plain', 'ok');
    if (pathname === '/config.json') {
      return send(200, 'application/json', JSON.stringify(config.public));
    }
    const file = files.get(pathname);
    const extension = path.extname(pathname);
    if (file && pathname !== '/index.html') {
      return send(
        200,
        TYPES[extension] ?? 'application/octet-stream',
        file,
        // The names of these files contain a hash of the content.
        pathname.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      );
    }
    // Every other address is a view of the page.
    if (extension !== '' || pathname.startsWith('/v1/')) {
      return send(404, 'text/plain', '');
    }
    return send(200, TYPES['.html']!, page);
  });
}

function forwardToApi(
  api: string,
  request: IncomingMessage,
  response: ServerResponse,
): void {
  const upstream = forward(
    new URL(request.url ?? '/', api),
    { method: request.method, headers: request.headers },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    },
  );
  upstream.on('error', () => {
    if (response.headersSent) response.destroy();
    else response.writeHead(502).end();
  });
  response.on('close', () => upstream.destroy());
  request.pipe(upstream);
}
