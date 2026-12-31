import { sign, type KeyObject } from 'node:crypto';
import {
  challengeAnswerSchema,
  errorAnswerSchema,
  tokenAnswerSchema,
} from '@lumora/contracts';
import { deviceAuthenticationMessage } from '@lumora/signing';
import type { z } from 'zod';
import { privateKeyOf, type Identity } from './identity.ts';

export interface Service {
  /** Origin of the API, without `/v1`. */
  url: string;
  audience: string;
}

export type Fetch = typeof globalThis.fetch;

/** A connection without data for this long is given up. */
export const IDLE_TIMEOUT_MS = 20_000;
/** For a request and its whole answer, except media and manifests. */
export const TOTAL_TIMEOUT_MS = 60_000;
/** A file continues where it stopped, so a slow contact is not lost. */
export const PROGRESS_WINDOW_MS = 60_000;
export const MIN_PROGRESS_BYTES = 64 * 1024;
export const MAX_WAIT_MS = 5 * 60 * 1_000;
/** Larger than any answer except a manifest. */
const MAX_JSON_BYTES = 256 * 1024;

/** The service answered, but not with what was asked for. */
export class ServiceError extends Error {
  override name = 'ServiceError';
  readonly status: number;
  /** Stable code of the API, or `unexpected-answer`. */
  readonly code: string;
  readonly retryAfterMs: number;

  constructor(status: number, code: string, retryAfterMs = 0) {
    super(`${status} ${code}`);
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/** The answer to a valid signature: the binding was revoked. */
export class RevokedError extends Error {
  override name = 'RevokedError';
}

export interface RequestOptions {
  headers?: Record<string, string>;
  body?: object;
  signal?: AbortSignal;
  maxBytes?: number;
  totalMs?: number;
  fetch?: Fetch;
}

export class Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;

  constructor(status: number, headers: Headers, text: string) {
    this.status = status;
    this.headers = headers;
    this.text = text;
  }

  json<T>(schema: z.ZodType<T>): T {
    try {
      return schema.parse(JSON.parse(this.text));
    } catch {
      throw new ServiceError(this.status, 'unexpected-answer');
    }
  }
}

/**
 * Ends a request when its caller does, or when it is too slow. Bytes that only
 * trickle must not occupy a task, because a healthy service or a revocation
 * would stay unnoticed.
 *
 * @param totalMs Time for the whole request. Without it, as for media, each
 * minute must bring `MIN_PROGRESS_BYTES`.
 */
export function limitRequest(signal?: AbortSignal, totalMs?: number) {
  const controller = new AbortController();
  const giveUp = (reason: string) => () => {
    controller.abort(new DOMException(reason, 'TimeoutError'));
  };
  let received = 0;
  let timer: NodeJS.Timeout;
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(giveUp('No data'), IDLE_TIMEOUT_MS);
  };
  const progress =
    totalMs === undefined
      ? setInterval(() => {
          if (received < MIN_PROGRESS_BYTES) giveUp('Too slow')();
          received = 0;
        }, PROGRESS_WINDOW_MS)
      : setTimeout(giveUp('Too slow'), totalMs);
  const abort = () => {
    controller.abort(signal?.reason);
  };
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  touch();
  return {
    signal: controller.signal,
    end: () => {
      clearTimeout(timer);
      clearInterval(progress);
      signal?.removeEventListener('abort', abort);
    },
    /**
     * The chunks of an answer. The signal alone is not enough, because `fetch`
     * can lose it to the garbage collection once it has returned the answer.
     */
    async *read(response: Response): AsyncGenerator<Uint8Array, void> {
      const reader = (
        response.body as ReadableStream<Uint8Array> | null
      )?.getReader();
      if (!reader) return;
      const cancel = () => void reader.cancel().catch(() => {});
      controller.signal.addEventListener('abort', cancel, { once: true });
      try {
        for (;;) {
          controller.signal.throwIfAborted();
          const { done, value } = await reader.read();
          controller.signal.throwIfAborted();
          if (done) return;
          received += value.length;
          touch();
          yield value;
        }
      } finally {
        cancel();
      }
    },
  };
}

/**
 * Sends one request. An answer is never followed to another address and never
 * read beyond its limit. Every status except 2xx and 304 is an error.
 */
export async function send(
  { url }: Pick<Service, 'url'>,
  method: 'GET' | 'POST',
  route: string,
  {
    headers = {},
    body,
    signal,
    maxBytes = MAX_JSON_BYTES,
    totalMs = TOTAL_TIMEOUT_MS,
    fetch = globalThis.fetch,
  }: RequestOptions = {},
): Promise<Answer> {
  const limit = limitRequest(signal, totalMs);
  try {
    const response = await fetch(`${url}/v1${route}`, {
      method,
      headers: {
        ...headers,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: limit.signal,
    });
    const chunks: Uint8Array[] = [];
    let length = 0;
    // Leaving the loop cancels the rest of the answer.
    for await (const chunk of limit.read(response)) {
      length += chunk.length;
      if (length > maxBytes) {
        throw new ServiceError(response.status, 'unexpected-answer');
      }
      chunks.push(chunk);
    }
    const answer = new Answer(
      response.status,
      response.headers,
      Buffer.concat(chunks).toString('utf8'),
    );
    if (response.ok || response.status === 304) return answer;
    throw toServiceError(answer);
  } finally {
    limit.end();
  }
}

function toServiceError(answer: Answer): ServiceError {
  const seconds = Number(answer.headers.get('retry-after') ?? 0);
  let code = 'unexpected-answer';
  try {
    ({ code } = answer.json(errorAnswerSchema));
  } catch {
    // Not from the API, for example from a proxy.
  }
  return new ServiceError(
    answer.status,
    /^[a-z0-9_-]{1,64}$/.test(code) ? code : 'unexpected-answer',
    seconds > 0 ? Math.min(seconds * 1_000, MAX_WAIT_MS) : 0,
  );
}

/** Requests of a paired device. */
export class DeviceClient {
  readonly service: Service;
  readonly #bindingId: string;
  readonly #key: KeyObject;
  readonly #fetch: Fetch;
  readonly #onAuthenticated: () => void;
  /** One for all requests, also while it is on its way. */
  #token: Promise<string> | null = null;
  #isAuthenticating = false;
  #authentication = new AbortController();

  constructor(
    service: Service,
    identity: Identity,
    onAuthenticated: () => void,
    fetch: Fetch = globalThis.fetch,
  ) {
    this.service = service;
    this.#bindingId = identity.bindingId;
    this.#key = privateKeyOf(identity.privateKey);
    this.#onAuthenticated = onAuthenticated;
    this.#fetch = fetch;
  }

  /** Gives up an authentication that waits on an old connection. */
  reset(): void {
    // A request that follows must not wait for the one that ends here.
    if (this.#isAuthenticating) this.#token = null;
    this.#authentication.abort();
    this.#authentication = new AbortController();
  }

  /**
   * Sends a request with the access token. Only the service knows when a token
   * ends, because the clock of the device can be wrong. So the token is used
   * until it is refused, and then once more with a new one.
   *
   * @throws {RevokedError} when the service refuses a valid signature because
   * the binding was revoked. No other answer means that.
   */
  async request(
    method: 'GET' | 'POST',
    route: string,
    { headers, ...options }: RequestOptions = {},
  ): Promise<Answer> {
    for (let isRepeated = false; ; isRepeated = true) {
      const token = (this.#token ??= this.#newToken());
      let accessToken: string;
      try {
        accessToken = await token;
      } catch (error) {
        if (this.#token === token) this.#token = null;
        throw error;
      }
      options.signal?.throwIfAborted();
      try {
        return await send(this.service, method, route, {
          ...options,
          fetch: this.#fetch,
          headers: { ...headers, Authorization: `Bearer ${accessToken}` },
        });
      } catch (error) {
        if (!(error instanceof ServiceError) || error.status !== 401) {
          throw error;
        }
        if (this.#token === token) this.#token = null;
        if (isRepeated) throw error;
      }
    }
  }

  /** Shared by simultaneous requests, so it has no signal of one of them. */
  #newToken(): Promise<string> {
    const authentication = this.#authentication;
    this.#isAuthenticating = true;
    return this.#authenticate(authentication.signal).finally(() => {
      if (this.#authentication === authentication) {
        this.#isAuthenticating = false;
      }
    });
  }

  async #authenticate(signal: AbortSignal): Promise<string> {
    const post = (route: string, body: object) =>
      send(this.service, 'POST', route, { body, signal, fetch: this.#fetch });
    const bindingId = this.#bindingId;
    const { nonce, expiresAt } = (
      await post('/devices/challenges', { bindingId })
    ).json(challengeAnswerSchema);
    const { audience } = this.service;
    const message = deviceAuthenticationMessage({
      audience,
      bindingId,
      nonce,
      expiresAt,
    });
    try {
      const answer = await post('/devices/tokens', {
        bindingId,
        nonce,
        signature: sign(null, message, this.#key).toString('base64url'),
      });
      const { accessToken } = answer.json(tokenAnswerSchema);
      this.#onAuthenticated();
      return accessToken;
    } catch (error) {
      if (
        error instanceof ServiceError &&
        error.status === 401 &&
        error.code === 'binding_revoked'
      ) {
        throw new RevokedError('The binding was revoked');
      }
      throw error;
    }
  }
}
