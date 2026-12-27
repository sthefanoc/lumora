import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { chromiumCommand } from '../src/chromium.ts';

/** Checks that the image has what our scripts, programs and guides need. */

/** Words of the shell itself, which no package provides. */
const SHELL = new Set(
  '! [ : break case cd continue do done echo elif else esac exec exit fi for if in printf read set shift sleep test then wait while'
    .split(' ')
    // A program too, but every shell script needs it.
    .filter((word) => word !== 'sleep'),
);
/** They run another command, which counts too. */
const PREFIXES = new Set(['sudo', 'env', 'exec', '!', 'do', 'then', 'else']);

/** The programs that a piece of shell calls, by name or full path. */
export function commandsOf(script: string): Set<string> {
  const commands = new Set<string>();
  const functions = new Set(
    [...script.matchAll(/^\s*(\w+)\(\) *\{/gm)].map((match) => match[1]!),
  );
  const parts = script
    .replace(/\\\n/g, ' ')
    .replace(/\$\(\([^)]*\)\)/g, '')
    .replace(/(^|\s)#.*$/gm, '')
    .replace(/^\s*\w+\(\) *\{/gm, '')
    .split(/\n|;|\|\|?|&&|\$\(+/);
  for (const part of parts) {
    const words = part.trim().split(/\s+/);
    while (words.length > 0) {
      const word = words.shift()!.replace(/[)"'`]+$/, '');
      // An assignment, the pattern of a case or the test of an if.
      if (/^\w+=/.test(word) || word.includes('*')) continue;
      if (['if', 'while', 'until'].includes(word)) continue;
      if (!PREFIXES.has(word)) {
        if (/^[/a-z][\w./-]*$/.test(word) && !SHELL.has(word)) {
          if (!functions.has(word)) commands.add(word);
          // `runuser -u account -- command`, `sh -c 'command'`
          const rest = part.includes(' -- ') && word === 'runuser';
          if (rest) {
            words.splice(0, words.indexOf('--') + 1);
            continue;
          }
          if (word === 'sh' && words[0] === '-c') {
            words.shift();
            words[0] = words[0].replace(/^['"]/, '');
            continue;
          }
        }
        break;
      }
      if (word === 'sudo' || word === 'env') commands.add(word);
    }
  }
  return commands;
}

/** The commands of a guide: every shell block, and code within the text. */
export function commandsOfGuide(markdown: string): Set<string> {
  const commands = new Set<string>();
  const add = (script: string) => {
    for (const command of commandsOf(script)) commands.add(command);
  };
  const text = markdown.replace(
    /^ *```(\w*)\n([\s\S]*?)^ *```$/gm,
    (_, language, body) => {
      if (language === 'sh') add(body as string);
      return '';
    },
  );
  for (const [, code = ''] of text.matchAll(/`([^`\n]+)`/g)) {
    // Other code within the text is a value, a file or a message.
    if (
      /^(sudo|for|systemctl|journalctl|timedatectl|vcgencmd|chmod) /.test(code)
    ) {
      add(code);
    }
  }
  return commands;
}

/** The programs that our TypeScript starts by name. */
export const commandsOfSource = (source: string): string[] =>
  [
    ...source.matchAll(
      /\b(?:run|spawn|execFile|execFileSync|keepRunning)\(\s*'([^']+)'/g,
    ),
  ].map((match) => match[1]!);

/** Programs of the guides that run on the computer of the operator. */
const ON_THE_COMPUTER = ['ffmpeg', 'pnpm'];
/** `lumora-measure-expiry` starts it through other programs. */
const INDIRECT = ['env', 'grim', chromiumCommand[0]!];

/** Everything that must be a program in the image, sorted. */
export function requiredCommands(repository: string): string[] {
  const commands = new Set(INDIRECT);
  const add = (found: Iterable<string>) => {
    for (const command of found) commands.add(command);
  };
  const read = (path: string) => readFileSync(join(repository, path), 'utf8');
  for (const guide of ['player-operations', 'player-test-kit']) {
    add(commandsOfGuide(read(`docs/${guide}.md`)));
  }
  for (const name of readdirSync(join(repository, 'device/src'))) {
    if (!name.endsWith('.test.ts'))
      add(commandsOfSource(read(`device/src/${name}`)));
  }
  const files = 'device/image/files';
  for (const entry of readdirSync(join(repository, files), {
    recursive: true,
    encoding: 'utf8',
  })) {
    const path = join(files, entry);
    if (!statSync(join(repository, path)).isFile()) continue;
    const content = read(path);
    if (content.startsWith('#!/bin/sh')) add(commandsOf(content));
    if (path.endsWith('.service')) {
      for (const [, command] of content.matchAll(/^Exec\w+=[-+!:@]*(\S+)/gm)) {
        commands.add(command!);
      }
    }
  }
  for (const command of ON_THE_COMPUTER) commands.delete(command);
  return [...commands].sort();
}

interface Package {
  name: string;
  version: string;
  depends: string;
  provides: string;
}

/** Reads the fields of Debian packages, as in /var/lib/dpkg/status. */
export function parsePackages(control: string): Package[] {
  return control
    .split(/\n\n+/)
    .filter((entry) => /^Package:/m.test(entry))
    .filter((entry) => !/^Status:(?!.* installed$)/m.test(entry))
    .map((entry) => {
      const field = (name: string) =>
        new RegExp(`^${name}: *(.*)$`, 'm').exec(entry)?.[1] ?? '';
      return {
        name: field('Package'),
        version: field('Version'),
        depends: [field('Pre-Depends'), field('Depends')]
          .filter(Boolean)
          .join(', '),
        provides: field('Provides'),
      };
    });
}

const RELATION = /^([\w.+-]+)(?::\w+)?(?:\s*\((<<|<=|=|>=|>>)\s*([^)]+)\))?$/;

/**
 * Dependencies of the added packages that neither the base image nor another
 * added package meets. Only files are added, so no package manager checks it.
 */
export function unmetDependencies(
  added: Package[],
  installed: Package[],
): string[] {
  const all = [...installed, ...added];
  const isMet = (relation: string): boolean => {
    const match = RELATION.exec(relation.trim());
    if (!match) throw new Error(`Unknown dependency: ${relation}`);
    const [, name, operator, version = ''] = match;
    const satisfies = (actual: string) =>
      operator === undefined || compareVersions(actual, operator, version);
    return all.some(
      (entry) =>
        (entry.name === name && satisfies(entry.version)) ||
        entry.provides.split(',').some((provided) => {
          const virtual = RELATION.exec(provided.trim());
          if (!virtual || virtual[1] !== name) return false;
          return operator === undefined || satisfies(virtual[3] ?? '');
        }),
    );
  };
  return added.flatMap(({ name, depends }) =>
    depends
      .split(',')
      .filter((relation) => relation.trim() !== '')
      .filter((relation) => !relation.split('|').some(isMet))
      .map((relation) => `${name} needs ${relation.trim()}`),
  );
}

function compareVersions(a: string, operator: string, b: string): boolean {
  if (a === '') return false;
  try {
    execFileSync('dpkg', ['--compare-versions', a, operator, b]);
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 1) return false;
    throw error;
  }
}
