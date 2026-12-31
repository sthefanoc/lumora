import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

/**
 * Stable codes of failed requests. Clients translate them, so a code is never
 * renamed. Responses carry no other text.
 */
export const errorCodes = {
  malformed_request: 400,
  binding_revoked: 401,
  invalid_token: 401,
  binding_pending: 403,
  forbidden: 403,
  mfa_required: 403,
  manifest_not_available: 404,
  not_found: 404,
  already_decided: 409,
  already_member: 409,
  approval_required: 409,
  asset_not_publishable: 409,
  binding_not_pending: 409,
  idempotency_key_reused: 409,
  invitation_not_expired: 409,
  last_administrator: 409,
  organization_has_member: 409,
  public_key_in_use: 409,
  publication_ended: 409,
  schedule_full: 409,
  upload_incomplete: 409,
  upload_limit_reached: 409,
  target_group_changed: 412,
  version_mismatch: 412,
  payload_too_large: 413,
  unsupported_media_type: 415,
  invalid_request: 422,
  organization_required: 422,
  if_match_required: 428,
  rate_limited: 429,
  internal_error: 500,
  identity_provider_unavailable: 503,
  service_busy: 503,
  storage_unavailable: 503,
} as const;

export type ErrorCode = keyof typeof errorCodes;

/** Stable codes of single fields in an `invalid_request` error. */
export type FieldErrorCode =
  | 'required'
  | 'invalid_value'
  | 'too_short'
  | 'too_long'
  | 'unknown_field'
  | 'duplicate_value'
  | 'control_character_not_allowed'
  | 'markup_not_allowed'
  | 'text_overflow'
  | 'must_be_future'
  | 'end_not_after_start'
  | 'outside_approved_interval'
  | 'exceeds_24_hours'
  | 'exceeds_100_mib'
  | 'administrator_has_all_venues'
  | 'orientation_not_available'
  | 'reference_not_found'
  | 'asset_not_publishable'
  | 'asset_type_not_allowed'
  | 'different_venue'
  | 'fingerprint_mismatch'
  | 'binding_mismatch';

export interface FieldError {
  /** Dot-separated, such as `hours.0.open`. */
  path: string;
  code: FieldErrorCode;
}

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

/** Nothing was stored. The same request can succeed a moment later. */
export const serviceBusy = () => new ApiError('service_busy', [], 1);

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

    // Every known way to lose a right has its own check, so many of these mean
    // a faulty policy.
    if (!(error instanceof ApiError) && code === 'forbidden') {
      request.log.warn(
        { error: { ...describe(error), database: databaseError(error)?.code } },
        'write_refused',
      );
    }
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
  if (isTimeout(error)) return serviceBusy();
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
  const { code, message } = databaseError(error) ?? {};
  // The server writes messages in its own language, so set lc_messages to
  // English. The log shows a refusal that is mapped wrongly.
  return code === '42501' && !message?.startsWith('permission denied');
}

/** Lock, statement and idle limits of PostgreSQL, and those of Prisma. */
function isTimeout(error: unknown): boolean {
  return (
    ['55P03', '57014', '25P03'].includes(databaseError(error)?.code ?? '') ||
    (error instanceof Error && 'code' in error && error.code === 'P2028')
  );
}

/** The error of PostgreSQL inside an error of Prisma. */
function databaseError(
  error: unknown,
): { code: string; message: string } | undefined {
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
    if (typeof originalCode === 'string') {
      return { code: originalCode, message: String(originalMessage) };
    }
    current = meta?.driverAdapterError ?? cause;
  }
  return undefined;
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
