import type { ErrorCode, FieldError } from '@lumora/contracts';
import type { Session } from '../session/session.ts';
import type { Page } from './types.ts';

/** A failure that the page can explain in the language of the person. */
export class RequestError extends Error {
  /** `unreachable` when no answer arrived, so the result is unknown. */
  readonly code: ErrorCode | 'unreachable';
  readonly fieldErrors: readonly FieldError[];
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    code: ErrorCode | 'unreachable',
    {
      fieldErrors = [],
      requestId = null,
      retryAfterSeconds = null,
    }: {
      fieldErrors?: readonly FieldError[];
      requestId?: string | null;
      retryAfterSeconds?: number | null;
    } = {},
  ) {
    super(code);
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.requestId = requestId;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface RequestOptions {
  body?: object;
  /** Version that the person saw. The API refuses an outdated one. */
  version?: number;
  idempotencyKey?: string;
}

/** Requests of the signed-in person, in one organization or in none. */
export class Api {
  readonly #session: Session;
  readonly #organizationId: string | null;

  constructor(session: Session, organizationId: string | null = null) {
    this.#session = session;
    this.#organizationId = organizationId;
  }

  in(organizationId: string): Api {
    return new Api(this.#session, organizationId);
  }

  get = <T>(route: string) => this.request<T>('GET', route);
  post = <T>(route: string, options: RequestOptions = {}) =>
    this.request<T>('POST', route, { body: {}, ...options });
  patch = <T>(route: string, options: RequestOptions) =>
    this.request<T>('PATCH', route, options);
  delete = (route: string, options?: RequestOptions) =>
    this.request<void>('DELETE', route, options);

  /** Follows the cursor to the end. */
  async all<Item>(route: string): Promise<Item[]> {
    const items: Item[] = [];
    let cursor: string | null = null;
    do {
      const url: string = withQuery(route, { limit: '100', cursor });
      const page: Page<Item> = await this.get<Page<Item>>(url);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor !== null);
    return items;
  }

  async request<T>(
    method: string,
    route: string,
    options: RequestOptions = {},
  ): Promise<T> {
    const response = await this.send(method, route, options);
    const text = await response.text();
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  /** The successful answer, for a body that is not JSON. */
  async send(
    method: string,
    route: string,
    options: RequestOptions = {},
  ): Promise<Response> {
    const token = await this.#session.accessToken();
    const response = await this.#fetch(token, method, route, options);
    if (response.ok) return response;
    const error = await toError(response);
    if (error.code !== 'invalid_token') throw error;
    // Nothing was done without a valid token, so repeating is safe.
    this.#session.reject(token);
    const next = await this.#session.accessToken();
    const repeated = await this.#fetch(next, method, route, options);
    if (repeated.ok) return repeated;
    throw await toError(repeated);
  }

  async #fetch(
    token: string,
    method: string,
    route: string,
    { body, version, idempotencyKey }: RequestOptions,
  ): Promise<Response> {
    try {
      return await fetch(`/v1${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body && { 'Content-Type': 'application/json' }),
          ...(this.#organizationId && {
            'X-Organization-Id': this.#organizationId,
          }),
          ...(version !== undefined && { 'If-Match': `"${version}"` }),
          ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch {
      throw new RequestError('unreachable');
    }
  }
}

export function withQuery(
  route: string,
  values: Record<string, string | null | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value) query.set(name, value);
  }
  const text = query.toString();
  if (text === '') return route;
  return `${route}${route.includes('?') ? '&' : '?'}${text}`;
}

async function toError(response: Response): Promise<RequestError> {
  const retryAfter = Number(response.headers.get('Retry-After'));
  try {
    const { code, fieldErrors, requestId } = (await response.json()) as {
      code: ErrorCode;
      fieldErrors: FieldError[];
      requestId: string;
    };
    return new RequestError(code, {
      fieldErrors,
      requestId,
      retryAfterSeconds: retryAfter > 0 ? retryAfter : null,
    });
  } catch {
    // The answer of a proxy, not of the API. The request may have arrived.
    return new RequestError('unreachable');
  }
}
