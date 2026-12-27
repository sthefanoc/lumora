/**
 * Finds statements that break software of the prior release while it still
 * runs. A release first adds the new form, and a later one removes the old
 * form in a migration with a `-- contract: <reason>` comment.
 */
export function breakingStatements(sql: string): string[] {
  if (/^-- contract: \S/m.test(sql)) return [];
  const code = sql.replace(/--.*$/gm, '').replace(/\/\*.*?\*\//gs, '');
  // A table created by the same migration has no prior users.
  const created = new Set(
    [...code.matchAll(/\bCREATE\s+TABLE\s+([\w".]+)/gi)].map(([, name = '']) =>
      unqualified(name),
    ),
  );
  return code
    .split(';')
    .map((statement) => statement.trim().replace(/\s+/g, ' '))
    .filter((statement) => {
      const [, table] =
        /^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?([\w".]+)/i.exec(statement) ??
        [];
      if (table !== undefined && created.has(unqualified(table))) return false;
      return (
        /\bDROP (TABLE|COLUMN|SCHEMA|TYPE|VIEW|FUNCTION)\b/i.test(statement) ||
        /\bRENAME\b/i.test(statement) ||
        /\bSET NOT NULL\b/i.test(statement) ||
        /\bALTER (COLUMN )?[\w"]+ (SET DATA )?TYPE\b/i.test(statement) ||
        /\bADD (COLUMN )?(?!CONSTRAINT)[\w"]+ [^,]*NOT NULL(?![^,]*DEFAULT)(?<!DEFAULT[^,]*)/i.test(
          statement,
        )
      );
    });
}

const unqualified = (name: string) =>
  name.replaceAll('"', '').replace(/^public\./, '');
