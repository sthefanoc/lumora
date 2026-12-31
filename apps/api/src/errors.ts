import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import {
  errorCodes,
  type ErrorCode,
  type FieldError,
  type FieldErrorCode,
} from '@lumora/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

export type { ErrorCode, FieldError, FieldErrorCode };

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly fieldErrors: readonly FieldError[];
  /** Sent as Retry-After. */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    code: ErrorCode,
    fieldErrors: readonly FieldError[] = [],
    retryAfterSeconds?: number,
  ) {
    super(code);
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const rateLimited = (retryAfterSeconds: number) =>
  new ApiError('rate_limited', [], retryAfterSeconds);

export const invalidField = (path: string, code: FieldErrorCode) =>
  new ApiError('invalid_request', [{ path, code }]);

/** Custom Zod issues name their field code in `params`. */
export const issue = (code: FieldErrorCode) => ({ params: { code } });

export function parse<T>(
  schema: z.ZodType<T>,
  value: unknown,
  prefix: string[] = [],
): T {
  const result = schema.safeParse(value, { reportInput: true });
  if (result.success) return result.data;
  throw new ApiError(
    'invalid_request',
    result.error.issues.flatMap((entry) => toFieldErrors(entry, prefix)),
  );
}

export function toFieldErrors(
  entry: z.core.$ZodIssue,
  prefix: string[] = [],
): FieldError[] {
  const path = [...prefix, ...entry.path].join('.');
  switch (entry.code) {
    case 'unrecognized_keys':
      return entry.keys.map((key) => ({
        path: path ? `${path}.${key}` : key,
        code: 'unknown_field',
      }));
    case 'invalid_type':
      return [
        {
          path,
          code: entry.input === undefined ? 'required' : 'invalid_value',
        },
      ];
    case 'too_small':
      return [{ path, code: 'too_short' }];
    case 'too_big':
      return [{ path, code: 'too_long' }];
    case 'custom':
      return [
        {
          path,
          code:
            (entry.params?.code as FieldErrorCode | undefined) ??
            'invalid_value',
        },
      ];
    default:
      return [{ path, code: 'invalid_value' }];
  }
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const { code, fieldErrors, retryAfterSeconds } = toApiError(error);
    const status = errorCodes[code];

    if (status >= 500) request.log.error({ error: describe(error) }, code);
    if (status === 401) {
      void reply.header('WWW-Authenticate', 'Bearer error="invalid_token"');
    }
    if (retryAfterSeconds !== undefined) {
      void reply.header('Retry-After', String(retryAfterSeconds));
    }
    void reply
      .status(status)
      .send({ code, fieldErrors, requestId: request.id });
  }
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (isPolicyRefusal(error)) return new ApiError('forbidden');
  // Errors of Fastify and Nest carry a status. Their messages can repeat input.
  const status =
    error instanceof HttpException
      ? error.getStatus()
      : (error as { statusCode?: unknown } | null)?.statusCode;
  switch (status) {
    case 400:
      return new ApiError('malformed_request');
    case 404:
      return new ApiError('not_found');
    case 413:
      return new ApiError('payload_too_large');
    case 415:
      return new ApiError('unsupported_media_type');
    default:
      return new ApiError('internal_error');
  }
}

/**
 * A right can end between the check of a route and its write, for example by a
 * demotion. A row policy then refuses the write. A missing privilege has the
 * same code, but is a fault of the service and stays an internal error.
 */
function isPolicyRefusal(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    const { meta, cause } = current as {
      meta?: { driverAdapterError?: unknown };
      cause?: unknown;
    };
    const { originalCode, originalMessage } = (cause ?? {}) as {
      originalCode?: unknown;
      originalMessage?: unknown;
    };
    if (originalCode === '42501') {
      return !String(originalMessage).startsWith('permission denied');
    }
    current = meta?.driverAdapterError ?? cause;
  }
  return false;
}

/** Database messages can contain values, so only the code and stack remain. */
export function describe(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { type: typeof error };
  const { code } = error as { code?: unknown };
  return {
    type: error.name,
    ...(typeof code === 'string' && { code }),
    stack: (error.stack ?? '')
      .split('\n')
      .filter((line) => /^\s+at /.test(line))
      .map((line) => line.trim()),
  };
}
