import { listFiles, readFile } from './repository.ts';
import { checkWorkspace } from './workspace.ts';

const problems = checkWorkspace(listFiles(), readFile);

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
