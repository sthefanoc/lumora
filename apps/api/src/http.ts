import type { PipeTransform } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, invalidField, issue, parse } from './errors.ts';

/** Validates a body or query and reports stable field codes. */
export class SchemaPipe<T> implements PipeTransform<unknown, T> {
  readonly #schema: z.ZodType<T>;

  constructor(schema: z.ZodType<T>) {
    this.#schema = schema;
  }

  transform(value: unknown): T {
    // Without a content type the body is undefined.
    return parse(this.#schema, value ?? {});
  }
}

/** Lowercase, like the database prints it, so equal IDs are equal strings. */
export const uuid = z.uuid().transform((value) => value.toLowerCase());

/** A malformed ID cannot belong to a resource, so it is simply not found. */
export const idPipe: PipeTransform<unknown, string> = {
  transform: (value) => {
    const result = uuid.safeParse(value);
    if (!result.success) throw new ApiError('not_found');
    return result.data;
  },
};

/**
 * Control characters, line separators and characters that change the text
 * direction, as for notices.
 */
const forbidden = /[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]/u;

/** One line of display text, limited in Unicode code points after NFC. */
export const line = (maxCharacters: number) =>
  z
    .string()
    .transform((value) => value.normalize('NFC').trim())
    .superRefine((value, context) => {
      const report = (code: Parameters<typeof issue>[0]) => {
        context.addIssue({ code: 'custom', ...issue(code) });
      };
      if (value === '') report('too_short');
      if ([...value].length > maxCharacters) report('too_long');
      if (forbidden.test(value)) report('control_character_not_allowed');
      // Lone surrogates have no UTF-8 form.
      if (/\p{Cs}/u.test(value)) report('invalid_value');
    });

/** An instant with `Z` or an offset, as required by decision 0004. */
export const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .refine((value) => {
    // The database and the JSON format do not cover every year of a Date.
    const year = value.getUTCFullYear();
    return year >= 1970 && year <= 9999;
  });

export const uniqueIds = z
  .array(uuid)
  .max(500)
  .superRefine((ids, context) => {
    const seen = new Set<string>();
    ids.forEach((id, index) => {
      if (seen.has(id)) {
        context.addIssue({
          code: 'custom',
          path: [index],
          ...issue('duplicate_value'),
        });
      }
      seen.add(id);
    });
  });

/** Rejects a PATCH without any field. */
export const atLeastOneField = (value: object) =>
  Object.values(value).some((field) => field !== undefined);

/** Names of the fields that a PATCH contains, for the audit history. */
export const changedFields = (value: object) =>
  Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .map(([name]) => name);

/** Drops absent fields, which Prisma's strict types do not accept. */
export function withoutUndefined<T extends object>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as { [Key in keyof T]: Exclude<T[Key], undefined> };
}

export function setVersion(reply: FastifyReply, version: number): void {
  void reply.header('ETag', `"${version}"`);
}

/** The version in If-Match. Any other strong or weak tag cannot match. */
export function expectedVersion(request: FastifyRequest): number {
  const header = request.headers['if-match'];
  if (header === undefined) throw new ApiError('if_match_required');
  const [, version] = /^"([1-9]\d{0,8})"$/.exec(header) ?? [];
  if (version === undefined) throw new ApiError('version_mismatch');
  return Number(version);
}

// Pages are ordered by time and then ID. The cursor names the last entry.

export const pageFields = {
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
};
export const pageSchema = z.strictObject(pageFields);

export interface Position {
  createdAt: Date;
  id: string;
}

const positionSchema = z.tuple([instant, uuid]);

export function readCursor(cursor: string | undefined): Position | null {
  if (cursor === undefined) return null;
  try {
    const [createdAt, id] = positionSchema.parse(
      JSON.parse(Buffer.from(cursor, 'base64url').toString()),
    );
    return { createdAt, id };
  } catch {
    throw invalidField('cursor', 'invalid_value');
  }
}

/** Prisma condition for entries after the cursor, oldest first. */
export function afterCursor(cursor: string | undefined) {
  const position = readCursor(cursor);
  if (!position) return {};
  const { createdAt, id } = position;
  return {
    OR: [{ createdAt: { gt: createdAt } }, { createdAt, id: { gt: id } }],
  };
}

export const oldestFirst = [
  { createdAt: 'asc' as const },
  { id: 'asc' as const },
];

/** Expects one entry more than `limit`, which shows that another page exists. */
export function toPage<Row, Item>(
  rows: Row[],
  limit: number,
  position: (row: Row) => Position,
  toItem: (row: Row) => Item,
): { items: Item[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  const last = rows.length > limit ? items.at(-1) : undefined;
  let nextCursor: string | null = null;
  if (last) {
    const { createdAt, id } = position(last);
    nextCursor = Buffer.from(JSON.stringify([createdAt, id])).toString(
      'base64url',
    );
  }
  return { items: items.map(toItem), nextCursor };
}
