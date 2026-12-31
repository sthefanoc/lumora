import { Inject, Injectable } from '@nestjs/common';
import {
  hasAccess,
  withIdentity,
  withOrganization,
  type Access,
  type Prisma,
  type PrismaClient,
  type Transaction,
} from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import type { Person } from './authentication.ts';
import { ApiError, invalidField } from './errors.ts';
import { uuid } from './http.ts';
import { Limiter } from './limiter.ts';

export const DATABASE = Symbol('database');

export const ORGANIZATION_HEADER = 'X-Organization-Id';

/**
 * An administrative action. Details hold identifiers, roles and names of
 * changed fields, never authored text or personal data. The restore procedure
 * repeats removals from the logged copy.
 */
export interface AuditEntry {
  action: string;
  targetType: string;
  targetId: string;
  details?: Prisma.InputJsonObject;
}

type LoggedAuditEntry = { actorUserId?: string; actorOperatorId?: string } & (
  | (AuditEntry & { organizationId: string })
  // An operator action across organizations has no target.
  | { action: 'organizations.listed' | 'devices.listed' }
);

/** The caller's own records, before an organization is chosen. */
export interface IdentityScope {
  transaction: Transaction;
  person: Person;
  /** Finds the caller's user record, or creates it at first use. */
  user: () => Promise<{ id: string; consoleLanguage: string }>;
  /** Logs an event that a restricted database function has recorded. */
  logRecorded: (entry: LoggedAuditEntry) => void;
}

/** One organization, with access confirmed by the database. */
export interface TenantScope {
  transaction: Transaction;
  organizationId: string;
  access: Access;
  /** Rejects editors and operators. Call it after a target is found. */
  requireAdministrator: () => void;
  /** Rejects operators, who only read. */
  requireMember: () => void;
  /** Rejects editors. For administrative reading, also by operators. */
  requireFullRead: () => void;
  /** The signed-in user, or the operator who uses a grant. */
  actorId: () => Promise<string>;
  /** The caller's membership. Operators have none. */
  membershipId: () => Promise<string>;
  audit: (entry: AuditEntry) => Promise<void>;
}

/**
 * How much of the ten connections of a process a signed-in person and an
 * organization can use at a time. A request first takes a place of the person,
 * so a flood waits behind itself and never in the queue of the organization.
 * One person has fewer places than the organization, which leaves one to the
 * other members. Reading waits for no lock and needs no place of the
 * organization.
 */
const PLACES = {
  person: { read: 2, write: 2, urgent: 1 },
  organization: { write: 3, urgent: 3 },
};
type Lane = keyof typeof PLACES.person;
const WAIT_MS = 5000;

export interface RequestOptions {
  /** For a write that must not wait for others, such as a revocation. */
  urgent?: boolean;
}

@Injectable()
export class Tenancy {
  readonly #database: PrismaClient;
  readonly #people = {
    read: new Limiter(PLACES.person.read, WAIT_MS),
    write: new Limiter(PLACES.person.write, WAIT_MS),
    urgent: new Limiter(PLACES.person.urgent, WAIT_MS),
  };
  readonly #organizations = {
    write: new Limiter(PLACES.organization.write, WAIT_MS),
    urgent: new Limiter(PLACES.organization.urgent, WAIT_MS),
  };

  constructor(@Inject(DATABASE) database: PrismaClient) {
    this.#database = database;
  }

  /** Runs `work` with the caller's own records. */
  identity<T>(
    request: FastifyRequest,
    work: (scope: IdentityScope) => Promise<T>,
    options: RequestOptions = {},
  ): Promise<T> {
    return this.#inPlaceOfPerson(request, options, () =>
      this.#identity(request, work),
    );
  }

  /**
   * Runs `work` in the organization of the request header, or in the caller's
   * only membership. Every use of an operator grant is audited.
   */
  organization<T>(
    request: FastifyRequest,
    work: (scope: TenantScope) => Promise<T>,
    options: RequestOptions = {},
  ): Promise<T> {
    return this.#inPlaceOfPerson(request, options, (lane) =>
      this.#organization(request, lane, work),
    );
  }

  /** The methods with `#` run inside this place and must not take another. */
  #inPlaceOfPerson<T>(
    request: FastifyRequest,
    { urgent = false }: RequestOptions,
    work: (lane: Lane) => Promise<T>,
  ): Promise<T> {
    const { issuer, subject } = requirePerson(request);
    const lane = urgent
      ? 'urgent'
      : request.method === 'GET'
        ? 'read'
        : 'write';
    return this.#people[lane].run(JSON.stringify([issuer, subject]), () =>
      work(lane),
    );
  }

  async #identity<T>(
    request: FastifyRequest,
    work: (scope: IdentityScope) => Promise<T>,
  ): Promise<T> {
    const person = requirePerson(request);
    const log: LoggedAuditEntry[] = [];
    const result = await withIdentity(
      this.#database,
      { identity: person, requestId: request.id },
      (transaction) =>
        work({
          transaction,
          person,
          user: () => findOrCreateUser(transaction, request, person),
          logRecorded: (entry) => log.push(entry),
        }),
    );
    writeLog(request, log);
    return result;
  }

  async #organization<T>(
    request: FastifyRequest,
    lane: Lane,
    work: (scope: TenantScope) => Promise<T>,
  ): Promise<T> {
    const person = requirePerson(request);
    const organizationId = await this.#requestedOrganization(request);
    const context = { identity: person, organizationId, requestId: request.id };
    const log: LoggedAuditEntry[] = [];
    let isMember = false;
    let grantUse: { operatorId: string; grantId: string } | undefined;

    const run = () =>
      withOrganization(this.#database, context, async (transaction, access) => {
        const scope = createScope(
          { transaction, access, organizationId, request },
          log,
        );
        if (access === 'operator') grantUse = await findGrantUse(scope);
        else isMember = true;
        if (access !== 'editor' && !person.mfa) {
          throw new ApiError('mfa_required');
        }
        if (grantUse) await recordGrantUse(scope, request, grantUse.grantId);
        return work(scope);
      });
    try {
      // Nobody without access may use a place of the organization. The
      // transaction of the work checks the access again.
      const result =
        lane === 'read'
          ? await run()
          : (await hasAccess(this.#database, context))
            ? await this.#organizations[lane].run(organizationId, run)
            : { accessible: false as const };
      if (!result.accessible) throw new ApiError('not_found');
      writeLog(request, log);
      return result.value;
    } catch (error) {
      // The rollback also removed the audit entry of the grant.
      let operatorId = grantUse?.operatorId;
      if (!isMember && error instanceof ApiError) {
        operatorId ??= await this.#findOperator(request);
      }
      if (operatorId !== undefined) {
        logDenial(request, error, {
          operatorId,
          organizationId,
          grantId: grantUse?.grantId ?? null,
        });
      }
      throw error;
    }
  }

  /** The caller as an operator, for a request without access. */
  #findOperator(request: FastifyRequest): Promise<string | undefined> {
    return this.#identity(request, async ({ transaction }) => {
      const operator = await transaction.platformOperator.findFirst({
        select: { id: true },
      });
      return operator?.id;
    });
  }

  async #requestedOrganization(request: FastifyRequest): Promise<string> {
    const header = request.headers[ORGANIZATION_HEADER.toLowerCase()];
    if (header !== undefined) {
      const parsed = uuid.safeParse(header);
      if (!parsed.success) {
        throw invalidField(ORGANIZATION_HEADER, 'invalid_value');
      }
      return parsed.data;
    }
    const memberships = await this.#identity(request, ({ transaction }) =>
      transaction.membership.findMany({
        select: { organizationId: true },
        take: 2,
      }),
    );
    const [membership, another] = memberships;
    if (!membership) throw new ApiError('not_found');
    if (another) {
      throw new ApiError('organization_required', [
        { path: ORGANIZATION_HEADER, code: 'required' },
      ]);
    }
    return membership.organizationId;
  }
}

function createScope(
  {
    transaction,
    access,
    organizationId,
    request,
  }: {
    transaction: Transaction;
    access: Access;
    organizationId: string;
    request: FastifyRequest;
  },
  log: LoggedAuditEntry[],
): TenantScope {
  let actor: Promise<string> | undefined;
  const actorId = () => {
    actor ??= transaction.$queryRaw<{ id: string }[]>`
      SELECT CASE app.context()
        WHEN 'grant' THEN app.operator_id() ELSE app.user_id()
      END AS id`.then(([row]) => {
      // The access may have ended since the transaction started.
      if (!row?.id) throw new ApiError('not_found');
      return row.id;
    });
    return actor;
  };

  return {
    transaction,
    organizationId,
    access,
    requireAdministrator: () => {
      if (access !== 'administrator') throw new ApiError('forbidden');
    },
    requireMember: () => {
      if (access === 'operator') throw new ApiError('forbidden');
    },
    requireFullRead: () => {
      if (access === 'editor') throw new ApiError('forbidden');
    },
    actorId,
    membershipId: async () => {
      const [row] = await transaction.$queryRaw<{ id: string | null }[]>`
        SELECT app.membership_id() AS id`;
      if (!row?.id) throw new ApiError('not_found');
      return row.id;
    },
    audit: async (entry) => {
      const event = {
        organizationId,
        ...(access === 'operator'
          ? { actorOperatorId: await actorId() }
          : { actorUserId: await actorId() }),
        ...entry,
      };
      // createMany does not read the row back, which an editor may not do.
      await transaction.auditEvent.createMany({
        data: { ...event, requestId: request.id },
      });
      log.push(event);
    },
  };
}

async function findGrantUse(scope: TenantScope) {
  const operatorId = await scope.actorId();
  const grant = await scope.transaction.accessGrant.findFirst({
    // The database has confirmed an active grant, and it ends last.
    where: { operatorId, endedAt: null },
    orderBy: { expiresAt: 'desc' },
    select: { id: true },
  });
  if (!grant) throw new ApiError('not_found');
  return { operatorId, grantId: grant.id };
}

async function recordGrantUse(
  scope: TenantScope,
  request: FastifyRequest,
  grantId: string,
): Promise<void> {
  const { id } = request.params as { id?: string };
  await scope.audit({
    action: 'access_grant.used',
    targetType: 'access_grant',
    targetId: grantId,
    details: {
      method: request.method,
      route: request.routeOptions.url ?? '',
      ...(id !== undefined && { resourceId: id }),
    },
  });
}

async function findOrCreateUser(
  transaction: Transaction,
  request: FastifyRequest,
  { issuer, subject }: Person,
) {
  const find = () =>
    transaction.user.findFirst({
      select: { id: true, consoleLanguage: true },
    });
  const existing = await find();
  if (existing) return existing;
  await transaction.user.createMany({
    data: {
      issuer,
      subject,
      consoleLanguage: preferredLanguage(request.headers['accept-language']),
    },
    skipDuplicates: true,
  });
  const created = await find();
  if (!created) throw new Error('User record is not visible');
  return created;
}

const languages: Readonly<Record<string, string>> = {
  pt: 'pt-BR',
  en: 'en',
  es: 'es',
  fr: 'fr',
};

/** The first supported language of an Accept-Language header, else pt-BR. */
export function preferredLanguage(header = ''): string {
  const ranges = header.split(',').map((range) => {
    const [tag = '', ...parameters] = range.trim().toLowerCase().split(';');
    const quality = parameters
      .map((parameter) => /^\s*q=([\d.]+)\s*$/.exec(parameter)?.[1])
      .find((value) => value !== undefined);
    return {
      language: languages[tag.split('-')[0] ?? ''],
      quality: quality === undefined ? 1 : Number(quality),
    };
  });
  const [best] = ranges
    .filter(({ language, quality }) => language !== undefined && quality > 0)
    .sort((a, b) => b.quality - a.quality);
  return best?.language ?? 'pt-BR';
}

function requirePerson(request: FastifyRequest): Person {
  if (!request.person) throw new ApiError('invalid_token');
  return request.person;
}

/** Runs after the commit, so the log never claims a change that was undone. */
function writeLog(request: FastifyRequest, entries: LoggedAuditEntry[]): void {
  for (const audit of entries) request.log.info({ audit }, 'audit');
}

/** Identifies an operator whose request returned nothing. */
export function logDenial(
  request: FastifyRequest,
  error: unknown,
  operator: {
    operatorId: string;
    organizationId: string | null;
    grantId: string | null;
  },
): void {
  const code = error instanceof ApiError ? error.code : 'internal_error';
  const { id } = request.params as { id?: string };
  request.log.warn(
    {
      denied: {
        ...operator,
        method: request.method,
        route: request.routeOptions.url ?? null,
        // Any other text could hold content.
        resourceId: uuid.safeParse(id).data ?? null,
        code,
      },
    },
    'operator request denied',
  );
}
