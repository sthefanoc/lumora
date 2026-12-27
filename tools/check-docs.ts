import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { checkDocs, type AllowedBrokenLink } from './docs.ts';

const reason =
  'AGENTS.md preserves the Bora Racing instructions verbatim. This target exists only in that repository.';
const allowed: AllowedBrokenLink[] = [
  { file: 'AGENTS.md', target: 'docs/conventions.md', reason },
  {
    file: 'AGENTS.md',
    target: 'docs/decisions/0001-branch-and-merge-workflow.md',
    reason,
  },
  { file: 'AGENTS.md', target: 'docs/roadmap.md#shared-pull-requests', reason },
];

const root = path.resolve(import.meta.dirname, '..');
// Listing through Git keeps ignored local files from satisfying a link.
const files = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  {
    cwd: root,
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter((file) => file !== '' && existsSync(path.join(root, file)));

const problems = checkDocs(
  new Map(
    files.map((file) => [
      file,
      file.endsWith('.md') ? readFileSync(path.join(root, file), 'utf8') : '',
    ]),
  ),
  allowed,
);

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    `Checked ${files.filter((file) => file.endsWith('.md')).length} Markdown files.`,
  );
}
