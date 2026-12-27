import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import type { Identity } from './context.ts';

// Commands of a deployment. They connect as the owner of the schema and are
// not part of the API.

const packageDirectory = path.resolve(import.meta.dirname, '..');
const run = promisify(execFile);

/** Runs a Prisma command, such as `migrate deploy`, as the schema owner. */
export async function prisma(url: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('pnpm', ['exec', 'prisma', ...args], {
    cwd: packageDirectory,
    env: {
      ...process.env,
      MIGRATION_DATABASE_URL: url,
      PRISMA_HIDE_UPDATE_MESSAGE: '1',
    },
  });
  return stdout;
}

/** Runs one statement, for set-up scripts. */
export async function execute(url: string, sql: string): Promise<void> {
  await connect(url, (client) => client.query(sql));
}

/**
 * Adds an operator, or restores a removed one with the same ID. Grants that an
 * administrator gave in between end, because nobody expects them to start now.
 */
export function addOperator(url: string, identity: Identity): Promise<string> {
  return changeOperator(url, 'operator.added', {
    text: `INSERT INTO public.platform_operators (issuer, subject) VALUES ($1, $2)
      ON CONFLICT (issuer, subject) DO UPDATE SET removed_at = NULL
      RETURNING id`,
    values: [identity.issuer, identity.subject],
  });
}

/** Ends all access of an operator, including open grants, at once. */
export function removeOperator(
  url: string,
  identity: Identity,
): Promise<string> {
  return changeOperator(url, 'operator.removed', {
    text: `UPDATE public.platform_operators SET removed_at = now()
      WHERE issuer = $1 AND subject = $2 AND removed_at IS NULL
      RETURNING id`,
    values: [identity.issuer, identity.subject],
  });
}

export interface OperatorRecord extends Identity {
  id: string;
}

export async function listOperators(url: string): Promise<OperatorRecord[]> {
  return connect(url, async (client) => {
    const { rows } = await client.query<OperatorRecord>(
      `SELECT id, issuer, subject FROM public.platform_operators
       WHERE removed_at IS NULL ORDER BY created_at, id`,
    );
    return rows;
  });
}

/** More than the generations of a screen in the 24-hour loss window. */
const RESTORE_STEP = 1_000_000;

/**
 * Raises the generation counter of every screen, or of one, after a restore
 * (decision 0003). Returns the number of changed screens.
 */
export function advanceGenerations(
  url: string,
  screenId?: string,
): Promise<number> {
  return connect(url, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE public.screens SET generation = coalesce(generation, 0) + $1
       WHERE $2::uuid IS NULL OR id = $2`,
      [RESTORE_STEP, screenId ?? null],
    );
    if (screenId !== undefined && rowCount === 0) {
      throw new Error('No such screen');
    }
    return rowCount ?? 0;
  });
}

function changeOperator(
  url: string,
  action: 'operator.added' | 'operator.removed',
  query: pg.QueryConfig,
): Promise<string> {
  return connect(url, async (client) => {
    await client.query('BEGIN');
    if (action === 'operator.added') {
      await client.query(
        `UPDATE public.access_grants SET ended_at = now()
         WHERE ended_at IS NULL AND operator_id IN (
           SELECT id FROM public.platform_operators
           WHERE issuer = $1 AND subject = $2 AND removed_at IS NOT NULL)`,
        query.values,
      );
    }
    const { rows } = await client.query<{ id: string }>(query);
    const id = rows[0]?.id;
    if (!id) throw new Error('No such operator');
    if (action === 'operator.removed') {
      await client.query(
        `UPDATE public.access_grants SET ended_at = now()
         WHERE operator_id = $1 AND ended_at IS NULL`,
        [id],
      );
    }
    await client.query(
      `INSERT INTO public.platform_audit_events (operator_id, action)
       VALUES ($1, $2)`,
      [id, action],
    );
    await client.query('COMMIT');
    return id;
  });
}

async function connect<T>(
  url: string,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    // Ends the connection, which rolls back an unfinished transaction.
    await client.end();
  }
}
