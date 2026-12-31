import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { errorCodes, fieldErrorCodes } from '@lumora/contracts';
import { consoleMessages } from '@lumora/i18n';
import { describe, expect, it } from 'vitest';
import { assetFailureCodes } from '../../../packages/db/src/assets.ts';
import { assetFailureKeys, auditActionKeys } from './codes.ts';
import { initialLanguage } from './language.tsx';

const catalog = Object.keys(consoleMessages.en);
const root = path.resolve(import.meta.dirname, '../../..');
const sourceOf = (pattern: string) =>
  globSync(pattern, { cwd: root })
    .filter((file) => !file.includes('.test.'))
    .map((file) => readFileSync(path.join(root, file), 'utf8'))
    .join('\n');

describe('texts', () => {
  // The catalog test of the i18n package compares the four languages.
  it('exist for every code of the API', () => {
    expect(catalog).toEqual(
      expect.arrayContaining([
        ...Object.keys(errorCodes).map((code) => `error.${code}`),
        ...fieldErrorCodes.map((code) => `field.${code}`),
        ...assetFailureCodes.map((code) => `mediaError.${code}`),
      ]),
    );
    expect(Object.keys(assetFailureKeys).sort()).toEqual(
      [...assetFailureCodes].sort(),
    );
  });

  it('exist for every action that the API records for a tenant', () => {
    const source = sourceOf('apps/api/src/**/*.ts');
    const actions = [...source.matchAll(/action: '([a-z_]+\.[a-z_]+)'/g)]
      .map(([, action]) => action!)
      // These belong to the platform and not to an organization.
      .filter((action) => !action.endsWith('.listed'));
    expect(actions.length).toBeGreaterThan(20);
    expect(Object.keys(auditActionKeys)).toEqual(
      expect.arrayContaining([
        ...actions,
        'campaign.approved',
        'campaign.rejected',
      ]),
    );
  });

  it('are all in use', () => {
    const source = sourceOf('apps/console/src/**/*.{ts,tsx}');
    // Templates such as `audit.${action}` use a whole group.
    const groups = [...source.matchAll(/[`]([a-zA-Z.]+\.)\$\{/g)].map(
      ([, prefix]) => prefix!,
    );
    const byCode = ['audit.', 'mediaError.', 'targetError.', ...groups];
    expect(
      catalog.filter(
        (key) =>
          !source.includes(`'${key}'`) &&
          !byCode.some((prefix) => key.startsWith(prefix)) &&
          !/\$\{[^}]+\}\.help/.test(key) &&
          !source.includes(`\${${key}`),
      ),
    ).toEqual([]);
  });
});

describe('initialLanguage', () => {
  it.each([
    [null, ['fr-CA', 'en'], 'fr'],
    [null, ['de-DE', 'es-AR'], 'es'],
    [null, ['pt-PT'], 'pt-BR'],
    [null, ['de'], 'pt-BR'],
    [null, [], 'pt-BR'],
    ['en', ['fr'], 'en'],
    ['xx', ['fr'], 'fr'],
  ])('with %s stored and %j preferred is %s', (stored, preferred, expected) => {
    expect(initialLanguage(stored, preferred)).toBe(expected);
  });
});
