import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

/**
 * Repository-relative paths of tracked and new files. Listing through Git
 * keeps ignored local files from affecting a check.
 */
export function listFiles(): string[] {
  return execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter((file) => file !== '' && existsSync(path.join(root, file)));
}

export function readFile(file: string): string {
  return readFileSync(path.join(root, file), 'utf8');
}
