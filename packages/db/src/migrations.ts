/**
 * Finds statements that can break software of the prior release while it still
 * runs, or that change who can see existing rows. A release first adds the new
 * form, and a later one removes the old form.
 *
 * A comment line `-- contract: <reason>` directly before a statement accepts
 * that statement only. SQL that a DO block builds from text is not checked.
 */
export function breakingStatements(sql: string): string[] {
  const statements = split(sql);
  // Nothing uses an object that the same migration created.
  const created = new Set(
    statements.flatMap(({ code }) => {
      const [, name] =
        /^CREATE (?:TABLE|SCHEMA|(?:OR REPLACE )?FUNCTION) (?:IF NOT EXISTS )?([\w".]+)/i.exec(
          code,
        ) ?? [];
      return name === undefined ? [] : [unqualified(name)];
    }),
  );
  return statements
    .filter(({ code, accepted }) => {
      if (accepted || !rules.some((rule) => rule.test(code))) return false;
      const target = targetOf(code);
      return target === undefined || !created.has(unqualified(target));
    })
    .map(({ code }) => code);
}

const rules = [
  /\bDROP (TABLE|COLUMN|SCHEMA|TYPE|VIEW|FUNCTION|OWNED|ROLE)\b/i,
  /^TRUNCATE\b/i,
  /\bRENAME\b/i,
  /\bSET NOT NULL\b/i,
  /\bDROP DEFAULT\b/i,
  /\bALTER (COLUMN )?[\w"]+ (SET DATA )?TYPE\b/i,
  /\bADD (COLUMN )?(?!CONSTRAINT\b|CHECK\b|UNIQUE\b)[\w"]+ [^,]*NOT NULL(?![^,]*DEFAULT)(?<!DEFAULT[^,]*)/i,
  // New rules for rows that the prior release writes.
  /\bADD (CONSTRAINT|CHECK|UNIQUE|PRIMARY KEY|FOREIGN KEY|EXCLUDE)\b/i,
  /^CREATE UNIQUE INDEX\b/i,
  /^CREATE (OR REPLACE )?(CONSTRAINT )?TRIGGER\b/i,
  // Access. Whether a changed policy is wider or narrower needs a reader.
  /^REVOKE\b/i,
  /^(DROP|ALTER) POLICY\b/i,
  /^CREATE POLICY\b.* AS RESTRICTIVE\b/i,
  /\b(ENABLE|DISABLE|FORCE|NO FORCE) ROW LEVEL SECURITY\b/i,
];

/** The table, schema or function that a statement changes. */
function targetOf(code: string): string | undefined {
  for (const pattern of [
    /^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?([\w".]+)/i,
    /^REVOKE .*? ON (?:TABLE |SCHEMA |FUNCTION )?([\w".]+)/i,
    /^CREATE UNIQUE INDEX .*? ON (?:ONLY )?([\w".]+)/i,
    /^CREATE .*?TRIGGER .*? ON ([\w".]+)/i,
    /^(?:CREATE|DROP|ALTER) POLICY .*? ON ([\w".]+)/i,
  ]) {
    const [, target] = pattern.exec(code) ?? [];
    if (target !== undefined) return target;
  }
  return undefined;
}

/**
 * Splits at semicolons outside of quotes and comments. The body of a function
 * is dropped, because it runs later. The body of a DO block is split as well.
 */
function split(sql: string): { code: string; accepted: boolean }[] {
  const statements: { code: string; accepted: boolean }[] = [];
  let code = '';
  let accepted = false;
  const finish = () => {
    const text = code.trim().replace(/\s+/g, ' ');
    if (text !== '') statements.push({ code: text, accepted });
    if (text !== '') accepted = false;
    code = '';
  };
  const token =
    /(--[^\n]*)|(\/\*[\s\S]*?\*\/)|('(?:[^']|'')*')|\$(\w*)\$([\s\S]*?)\$\4\$|(;)|([^;'$/-]+|[\s\S])/g;
  for (const match of sql.matchAll(token)) {
    const [text, comment, block, quoted, , body, end] = match;
    if (comment !== undefined) {
      if (/^-- contract: \S/.test(comment) && code.trim() === '') {
        accepted = true;
      }
    } else if (body !== undefined) {
      if (/^\s*DO\b/i.test(code)) {
        statements.push(
          ...split(body.replace(/\b(BEGIN|THEN|LOOP|ELSE)\b/gi, ';')).map(
            (inner) => ({ ...inner, accepted: accepted || inner.accepted }),
          ),
        );
      }
      code += ' ';
    } else if (end !== undefined) finish();
    else if (quoted !== undefined) code += "''";
    else if (block === undefined) code += text;
    else code += ' ';
  }
  finish();
  return statements;
}

const unqualified = (name: string) =>
  name.replaceAll('"', '').replace(/^public\./, '');
