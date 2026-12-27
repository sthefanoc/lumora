import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  commandsOf,
  commandsOfGuide,
  commandsOfSource,
  parsePackages,
  requiredCommands,
  unmetDependencies,
} from './requirements.ts';

const sorted = (commands: Iterable<string>) => [...commands].sort();

describe('commandsOf', () => {
  it('finds programs behind keywords, assignments and other programs', () => {
    const script = `#!/bin/sh
      # comment with grep
      fault() { true; }
      value=$(cat file | tr -d x)
      if [ -e "$value" ]; then TZ=UTC /usr/sbin/hwclock --utc; fi
      for i in $(seq 3); do sudo env A=b date; done
      case $x in *,ro,*) fault bad ;; esac
      sudo runuser -u lumora-agent -- /opt/lumora/bin/node a.mjs
      sudo sh -c 'sync; echo c > /proc/x'`;
    expect(sorted(commandsOf(script))).toEqual(
      sorted(
        'cat tr /usr/sbin/hwclock seq sudo env date runuser /opt/lumora/bin/node sh sync true'.split(
          ' ',
        ),
      ),
    );
  });
});

describe('commandsOfGuide', () => {
  it('reads shell blocks and commands within the text', () => {
    const guide = [
      'Run `sudo hwclock --show`. It prints `no faults`.',
      '',
      '   ```sh',
      '   sudo reboot',
      '   ```',
      '',
      '```json',
      'timedatectl',
      '```',
    ].join('\n');
    expect(sorted(commandsOfGuide(guide))).toEqual([
      'hwclock',
      'reboot',
      'sudo',
    ]);
  });
});

describe('requiredCommands', () => {
  const commands = requiredCommands(
    fileURLToPath(new URL('../..', import.meta.url)),
  );

  it('covers the guides, scripts, units and programs', () => {
    expect(commands).toEqual(
      expect.arrayContaining([
        // T02, set-clock
        'hwclock',
        '/usr/sbin/hwclock',
        // test kit
        'fallocate',
        'lumora-measure-cpu',
        'timedatectl',
        'vcgencmd',
        // units and programs
        '/usr/bin/labwc',
        '/usr/lib/chromium/chromium',
        'grim',
        'swaybg',
        'systemd-notify',
      ]),
    );
  });

  it('leaves out programs of the computer of the operator', () => {
    expect(commands).not.toContain('pnpm');
    expect(commands).not.toContain('ffmpeg');
  });

  it('finds the programs that TypeScript starts', () => {
    expect(
      commandsOfSource("execFile('a', []); keepRunning(\n  'b',\n  [],\n);"),
    ).toEqual(['a', 'b']);
  });
});

describe('unmetDependencies', () => {
  const installed = parsePackages(
    [
      'Package: libc6\nStatus: install ok installed\nVersion: 2.41-12',
      'Package: old\nStatus: deinstall ok config-files\nVersion: 1',
      'Package: zlib1g\nStatus: install ok installed\nVersion: 1:1.3\nProvides: libz1 (= 1:1.3)',
    ].join('\n\n'),
  );
  const unmet = (depends: string) =>
    unmetDependencies(
      parsePackages(`Package: added\nVersion: 2.0-1\nDepends: ${depends}\n`),
      installed,
    );

  it('accepts versions, alternatives and provided names', () => {
    expect(
      unmet('libc6 (>= 2.38), missing | zlib1g:any, libz1, added (= 2.0-1)'),
    ).toEqual([]);
  });

  it('reports packages that are absent, removed or too old', () => {
    expect(unmet('missing, old, libc6 (>= 2.42), libz1 (= 2)')).toEqual([
      'added needs missing',
      'added needs old',
      'added needs libc6 (>= 2.42)',
      'added needs libz1 (= 2)',
    ]);
  });
});
