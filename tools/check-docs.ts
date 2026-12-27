import { checkDocs, type AllowedBrokenLink } from './docs.ts';
import { listFiles, readFile } from './repository.ts';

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

const files = listFiles();
const problems = checkDocs(
  new Map(
    files.map((file) => [file, file.endsWith('.md') ? readFile(file) : '']),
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
