import { describe, expect, it } from 'vitest';
import { checkWorkspace } from './workspace.ts';

const typechecked = JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } });

const check = (files: Record<string, string>) =>
  checkWorkspace(Object.keys(files), (file) => files[file] ?? '');

describe('checkWorkspace', () => {
  it('accepts type-checked packages and collected test names', () => {
    expect(
      check({
        'apps/console/package.json': typechecked,
        'apps/console/src/app.test.tsx': '',
        'packages/contracts/package.json': typechecked,
        'packages/contracts/test/a.spec.ts': '',
        'packages/contracts/src/latest.ts': '',
        'tools/docs.test.ts': '',
      }),
    ).toEqual([]);
  });

  it.each(['{}', '{ "scripts": { "test": "x" } }'])(
    'rejects a package without a typecheck script: %s',
    (manifest) => {
      expect(check({ 'apps/api/package.json': manifest })).toEqual([
        'apps/api/package.json: missing typecheck script',
      ]);
    },
  );

  it('rejects a workspace directory without a package.json', () => {
    expect(check({ 'apps/api/src/main.ts': '' })).toEqual([
      'apps/api: missing package.json',
    ]);
    expect(check({ 'tests/e2e/journey.browser.spec.ts': '' })).toEqual([
      'tests/e2e: missing package.json',
      'tests/e2e/journey.browser.spec.ts: tests/e2e has no test:browser script',
    ]);
  });

  it.each([
    'tools/docs_test.ts',
    'tools/docs-spec.ts',
    'tools/docs.tests.ts',
    'tools/docs.Test.tsx',
    'tools/__tests__/docs.ts',
  ])('rejects the uncollected test %s', (file) => {
    expect(check({ [file]: '' })).toEqual([
      `${file}: test would not run, name it *.test.ts or *.test.tsx`,
    ]);
  });

  it('rejects a browser test that no script runs', () => {
    const file = 'apps/console/e2e/a.browser.spec.ts';
    const manifest = 'apps/console/package.json';
    expect(check({ [manifest]: typechecked, [file]: '' })).toEqual([
      `${file}: apps/console has no test:browser script`,
    ]);
    const scripts = { typecheck: 'tsc', 'test:browser': 'playwright test' };
    expect(
      check({ [manifest]: JSON.stringify({ scripts }), [file]: '' }),
    ).toEqual([]);
  });
});
