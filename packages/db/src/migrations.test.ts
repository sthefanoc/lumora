import { describe, expect, it } from 'vitest';
import { breakingStatements } from './migrations.ts';

describe('breakingStatements', () => {
  it.each([
    'DROP TABLE venues',
    'DROP FUNCTION app.access()',
    'TRUNCATE venues',
    'ALTER TABLE venues DROP COLUMN name',
    'ALTER TABLE venues RENAME COLUMN name TO title',
    'ALTER TABLE "venues" ALTER COLUMN "name" SET NOT NULL',
    'ALTER TABLE "venues" ALTER COLUMN "version" DROP DEFAULT',
    'ALTER TABLE "venues" ALTER COLUMN "name" SET DATA TYPE integer',
    'ALTER TABLE "venues" ADD COLUMN "city" TEXT NOT NULL',
    'ALTER TABLE venues ADD CONSTRAINT c CHECK (version > 1) NOT VALID',
    'ALTER TABLE venues ADD UNIQUE (name)',
    'CREATE UNIQUE INDEX i ON venues (name)',
    'CREATE TRIGGER t BEFORE INSERT ON venues EXECUTE FUNCTION f()',
    'REVOKE SELECT ON venues FROM lumora_api',
    'REVOKE EXECUTE ON FUNCTION app.access() FROM lumora_api',
    'DROP POLICY tenant_select ON venues',
    'ALTER POLICY tenant_select ON venues USING (true)',
    'CREATE POLICY p ON venues AS RESTRICTIVE USING (false)',
    'ALTER TABLE venues DISABLE ROW LEVEL SECURITY',
    'ALTER TABLE venues NO FORCE ROW LEVEL SECURITY',
  ])('reports %s', (statement) => {
    expect(breakingStatements(`SELECT 1;\n${statement};`)).toEqual([statement]);
  });

  it.each([
    'CREATE TABLE feeds (id uuid NOT NULL)',
    'CREATE INDEX i ON venues (name)',
    'ALTER TABLE venues ADD COLUMN city text',
    "ALTER TABLE venues ADD COLUMN city text NOT NULL DEFAULT ''",
    "ALTER TABLE venues ADD COLUMN city text DEFAULT '' NOT NULL",
    'ALTER TABLE venues DROP CONSTRAINT c',
    'CREATE POLICY p ON venues FOR SELECT USING (false)',
    'GRANT SELECT ON venues TO lumora_api',
    '-- DROP TABLE venues',
    '/* DROP TABLE venues; */',
    "SELECT 'x; DROP TABLE venues; '",
    'CREATE FUNCTION f() RETURNS void AS $$ BEGIN DROP TABLE venues; END $$',
  ])('allows %s', (statement) => {
    expect(breakingStatements(`${statement};`)).toEqual([]);
  });

  it('looks into a DO block', () => {
    expect(
      breakingStatements(
        'DO $$ BEGIN IF true THEN DROP TABLE venues; END IF; END $$;',
      ),
    ).toEqual(['DROP TABLE venues']);
  });

  it('allows any change to an object of the same migration', () => {
    expect(
      breakingStatements(`
        CREATE SCHEMA other;
        CREATE TABLE "feeds" (id uuid);
        ALTER TABLE public.feeds ALTER COLUMN id SET NOT NULL;
        ALTER TABLE feeds ENABLE ROW LEVEL SECURITY;
        CREATE UNIQUE INDEX i ON "feeds"(id);
        REVOKE ALL ON SCHEMA other FROM PUBLIC;`),
    ).toEqual([]);
  });

  it('accepts only the statement after a contract comment', () => {
    expect(
      breakingStatements(`
        -- contract: unused since release 7
        DROP TABLE old_table;
        DROP TABLE venues;`),
    ).toEqual(['DROP TABLE venues']);
  });
});
