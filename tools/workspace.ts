const browserTest = /\.browser\.spec\.ts$/;
const collectedTest = /\.(test|spec)\.[cm]?[jt]sx?$/;
const looksLikeTest =
  /(^|\/)__tests__\/.*\.[cm]?[jt]sx?$|[._-](tests?|specs?)\.[cm]?[jt]sx?$/i;

/**
 * Reports code that the other checks would skip without an error: workspace
 * directories that `pnpm --recursive run typecheck` ignores, and test files
 * that neither Vitest nor a `test:browser` script collects.
 *
 * @param files Repository-relative POSIX paths.
 */
export function checkWorkspace(
  files: readonly string[],
  read: (file: string) => string,
): string[] {
  const problems: string[] = [];

  const withBrowserTests = new Set<string>();
  const packages = new Set(
    files.flatMap(
      (file) => /^(?:apps|packages|tests)\/[^/]+(?=\/)/.exec(file) ?? [],
    ),
  );
  for (const directory of packages) {
    const manifest = `${directory}/package.json`;
    if (!files.includes(manifest)) {
      problems.push(`${directory}: missing package.json`);
      continue;
    }
    const { scripts } = JSON.parse(read(manifest)) as {
      scripts?: Record<string, string>;
    };
    if (!scripts?.typecheck) {
      problems.push(`${manifest}: missing typecheck script`);
    }
    if (scripts?.['test:browser']) withBrowserTests.add(directory);
  }

  for (const file of files) {
    if (looksLikeTest.test(file) && !collectedTest.test(file)) {
      problems.push(
        `${file}: test would not run, name it *.test.ts or *.test.tsx`,
      );
    }
    const directory = file.split('/', 2).join('/');
    if (browserTest.test(file) && !withBrowserTests.has(directory)) {
      problems.push(`${file}: ${directory} has no test:browser script`);
    }
  }
  return problems;
}
