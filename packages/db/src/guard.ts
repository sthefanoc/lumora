import type pg from 'pg';
import type { tables } from './tables.ts';

type Tables = typeof tables;

interface Policy {
  table: string;
  name: string;
  roles: string[];
  permissive: boolean;
  using: string | null;
  check: string | null;
}

const organization =
  '(organization_id = ( SELECT app.organization_id() AS organization_id))';
/** The worker reads and writes in the organization of its leased job only. */
const jobOrganization =
  'organization_id = ( SELECT app.worker_organization_id() AS worker_organization_id)';
const administrator = '( SELECT app.is_administrator() AS is_administrator)';
const fullRead = '( SELECT app.reads_all_venues() AS reads_all_venues)';
const assignedVenue = (column: string) =>
  `(${fullRead} OR (${column} = ANY (( SELECT app.assigned_venue_ids() AS assigned_venue_ids)::uuid[])))`;

/**
 * Reports what could open a table to the wrong organization or venue. It reads
 * the catalog, so it also covers tables and schemas that a later migration
 * adds. `client` needs to see the whole catalog.
 */
export async function findSchemaProblems(
  client: pg.Client,
  classification: Tables,
): Promise<string[]> {
  const problems: string[] = [];
  const list = async (sql: string) => {
    const { rows } = await client.query<{ value: string }>(sql);
    return rows.map(({ value }) => value);
  };
  const report = async (problem: string, sql: string) => {
    for (const value of await list(sql)) problems.push(`${value}: ${problem}`);
  };

  // Everything that can hold or show rows, in any schema.
  const relations = await list(`
    SELECT n.nspname || '.' || c.relname AS value
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
      AND n.nspname || '.' || c.relname <> 'public._prisma_migrations'
    ORDER BY 1`);
  const expected = Object.keys(classification).map((name) => `public.${name}`);
  for (const name of relations) {
    if (!expected.includes(name)) problems.push(`${name}: not classified`);
  }
  for (const name of expected) {
    if (!relations.includes(name)) problems.push(`${name}: does not exist`);
  }

  const ours = `n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
    AND n.nspname || '.' || c.relname <> 'public._prisma_migrations'`;
  await report(
    'row-level security is not enabled and forced',
    `SELECT n.nspname || '.' || c.relname AS value
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE ${ours} AND c.relkind IN ('r', 'p')
       AND NOT (c.relrowsecurity AND c.relforcerowsecurity)`,
  );
  await report(
    'has privileges for an unknown role',
    `SELECT DISTINCT n.nspname || '.' || c.relname AS value
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     CROSS JOIN LATERAL (
       SELECT grantee FROM aclexplode(c.relacl)
       UNION ALL
       SELECT x.grantee FROM pg_attribute a, aclexplode(a.attacl) x
       WHERE a.attrelid = c.oid) acl
     WHERE n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
       AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND acl.grantee <> c.relowner
       AND (acl.grantee = 0 OR acl.grantee::regrole::text
         NOT IN ('lumora_api', 'lumora_worker', 'lumora_functions')
         OR c.relname = '_prisma_migrations')`,
  );
  await report(
    'foreign key without the organization',
    `SELECT f.conrelid::regclass || '.' || f.conname AS value
     FROM pg_constraint f
     JOIN pg_class target ON target.oid = f.confrelid
     WHERE f.contype = 'f'
       AND target.relname <> ALL (${literal(global(classification))})
       AND NOT EXISTS (
         SELECT FROM pg_attribute a
         WHERE a.attrelid = f.conrelid AND a.attnum = ANY (f.conkey)
           AND a.attname = 'organization_id')`,
  );

  const internal = Object.keys(classification).filter(
    (name) => classification[name]?.scope === 'internal',
  );
  await report(
    'internal table is open to a runtime role',
    `SELECT DISTINCT c.oid::regclass::text AS value
     FROM pg_class c
     LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attacl IS NOT NULL
     CROSS JOIN LATERAL (
       SELECT grantee FROM aclexplode(c.relacl)
       UNION ALL
       SELECT grantee FROM aclexplode(a.attacl)) acl
     WHERE c.relnamespace = 'public'::regnamespace
       AND c.relname = ANY (${literal(internal)})
       AND acl.grantee NOT IN (c.relowner, 'lumora_functions'::regrole)`,
  );

  const primaryKeys = await list(`
    SELECT c.relname AS value FROM pg_class c
    JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
    WHERE c.relnamespace = 'public'::regnamespace
      AND a.attname = 'organization_id'`);
  const withVenue = await list(`
    SELECT attrelid::regclass::text AS value FROM pg_attribute
    WHERE attname = 'venue_id' AND attrelid IN (
      SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace
        AND relkind IN ('r', 'p'))`);
  for (const [name, { scope }] of Object.entries(classification)) {
    if (scope === 'internal') continue;
    if (
      scope !== 'global' &&
      name !== 'organizations' &&
      !primaryKeys.includes(name)
    ) {
      problems.push(`${name}: primary key does not start with organization_id`);
    }
    const hasVenue = withVenue.includes(name) || name === 'venues';
    if (hasVenue !== (scope === 'venue')) {
      problems.push(`${name}: class does not match its venue column`);
    }
  }

  const { rows: policies } = await client.query<Policy>(`
    SELECT schemaname || '.' || tablename AS table, policyname AS name,
      roles::text[] AS roles, permissive = 'PERMISSIVE' AS permissive,
      qual AS using, with_check AS check
    FROM pg_policies ORDER BY 1, 2`);
  const owners = await list(`
    SELECT DISTINCT relowner::regrole::text AS value FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'`);
  const used = new Set<string>();
  for (const policy of policies) {
    const label = `${policy.table} ${policy.name}`;
    const table = policy.table.replace(/^public\./, '');
    const known = ['lumora_api', 'lumora_worker', 'lumora_functions'];
    if (
      policy.roles.some(
        (role) => !known.includes(role) && !owners.includes(role),
      )
    ) {
      problems.push(`${label}: policy for an unknown role`);
    }
    // A restrictive policy cannot open anything.
    if (!policy.permissive) continue;
    if (policy.roles.includes('lumora_worker')) {
      for (const expression of [policy.using, policy.check]) {
        if (expression !== null && !isWorkerForm(expression)) {
          problems.push(`${label}: not a worker form: ${expression}`);
        }
      }
    }
    // Only the documented functions run as the other roles.
    if (!policy.roles.includes('lumora_api')) continue;

    const entry = classification[table];
    if (entry?.exceptions?.[policy.name] !== undefined) {
      used.add(`${table} ${policy.name}`);
      // Even an exception depends on the context.
      const expressions = [policy.using, policy.check].filter(
        (expression) => expression !== null,
      );
      if (
        !expressions.every((expression) => /\bapp\.\w+\(\)/.test(expression))
      ) {
        problems.push(`${label}: does not use the context`);
      }
      continue;
    }
    const venueColumn = table === 'venues' ? 'id' : 'venue_id';
    const limits = [
      administrator,
      fullRead,
      ...(entry?.scope === 'venue' ? [assignedVenue(venueColumn)] : []),
    ];
    for (const expression of [policy.using, policy.check]) {
      if (expression !== null && !isStandard(expression, limits)) {
        problems.push(`${label}: not a standard form: ${expression}`);
      }
    }
  }
  for (const [name, { exceptions = {} }] of Object.entries(classification)) {
    for (const policy of Object.keys(exceptions)) {
      if (!used.has(`${name} ${policy}`)) {
        problems.push(`${name} ${policy}: exception without a policy`);
      }
    }
  }
  return problems;
}

/**
 * Accepts `(organization AND limit AND …)`, as PostgreSQL prints it. Further
 * terms can only narrow the result, because the whole is one AND list.
 */
function isStandard(expression: string, limits: string[]): boolean {
  const terms = topLevelTerms(expression);
  return (
    terms !== null &&
    terms[0] === organization &&
    limits.includes(terms[1] ?? '')
  );
}

/** Accepts `(organization)` and `(organization AND …)` for the worker. */
function isWorkerForm(expression: string): boolean {
  const [first] = topLevelTerms(expression) ?? [];
  return first === jobOrganization || first === `(${jobOrganization})`;
}

/** Splits `(a AND b AND c)`. Returns null for any other operator or form. */
function topLevelTerms(expression: string): string[] | null {
  const terms: string[] = [];
  let depth = 0;
  let start = 1;
  if (!expression.startsWith('(')) return null;
  // A quoted parenthesis would confuse the count.
  if (/'[^']*[()][^']*'/.test(expression)) return null;
  for (let index = 0; index < expression.length; index += 1) {
    const character = expression[index];
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (depth === 0) {
      if (index !== expression.length - 1) return null;
      terms.push(expression.slice(start, index));
    } else if (depth === 1 && expression.startsWith(' AND ', index)) {
      terms.push(expression.slice(start, index));
      start = index + ' AND '.length;
    }
  }
  // An operator beside AND at this level would be part of a term.
  return depth === 0 && terms.every((term) => !hasTopLevelOr(term))
    ? terms
    : null;
}

function hasTopLevelOr(term: string): boolean {
  let depth = 0;
  for (let index = 0; index < term.length; index += 1) {
    if (term[index] === '(') depth += 1;
    if (term[index] === ')') depth -= 1;
    if (depth === 0 && term.startsWith(' OR ', index)) return true;
  }
  return false;
}

const global = (classification: Tables) =>
  Object.entries(classification)
    .filter(([, { scope }]) => scope === 'global')
    .map(([name]) => name);

const literal = (names: string[]) =>
  `ARRAY[${names.map((name) => `'${name}'`).join(', ')}]::name[]`;
