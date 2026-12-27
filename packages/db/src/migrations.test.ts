import { describe, expect, it } from 'vitest';
import { breakingStatements } from './migrations.ts';

describe('breakingStatements', () => {
  it.each([
    'DROP TABLE venues',
    'ALTER TABLE venues DROP COLUMN name',
    'ALTER TABLE venues RENAME COLUMN name TO title',
    'ALTER TABLE "venues" ALTER COLUMN "name" SET NOT NULL',
    'ALTER TABLE "venues" ALTER COLUMN "name" SET DATA TYPE integer',
    'ALTER TABLE "venues" ADD COLUMN "city" TEXT NOT NULL',
    'DROP FUNCTION app.access()',
  ])('reports %s', (statement) => {
    expect(breakingStatements(`SELECT 1;\n${statement};`)).toEqual([statement]);
  });

  it.each([
    'CREATE TABLE feeds (id uuid NOT NULL)',
    'ALTER TABLE venues ADD COLUMN city text',
    "ALTER TABLE venues ADD COLUMN city text NOT NULL DEFAULT ''",
    "ALTER TABLE venues ADD COLUMN city text DEFAULT '' NOT NULL",
    'DROP POLICY tenant_select ON venues',
    '-- DROP TABLE venues',
  ])('allows %s', (statement) => {
    expect(breakingStatements(`${statement};`)).toEqual([]);
  });

  it('allows any change to a table of the same migration', () => {
    expect(
      breakingStatements(
        'CREATE TABLE "feeds" (id uuid); ALTER TABLE public.feeds ALTER COLUMN id SET NOT NULL;',
      ),
    ).toEqual([]);
  });

  it('allows a migration that is marked as the contract step', () => {
    expect(
      breakingStatements(
        '-- contract: unused since release 7\nDROP TABLE old_table;',
      ),
    ).toEqual([]);
  });
});
