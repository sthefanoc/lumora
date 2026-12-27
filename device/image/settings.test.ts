import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chromiumCommand } from '../src/chromium.ts';
import { paths, PORT } from '../src/paths.ts';
import {
  accounts,
  addAccounts,
  enabledUnits,
  firmwareSettings,
  kernelCommandLine,
  maskedUnits,
} from './settings.ts';

const files = fileURLToPath(new URL('files', import.meta.url));
const read = (path: string) => readFileSync(join(files, path), 'utf8');
const unit = (name: string) => read(`usr/lib/systemd/system/${name}`);
const valuesOf = (content: string, key: string) =>
  [...content.matchAll(new RegExp(`^${key}=(.*)$`, 'gm'))].map(([, v]) => v);

/** Names of the programs that vite.config.ts writes to /opt/lumora. */
const programs = ['player', 'agent', 'kiosk', 'provision', 'measure-expiry'];

describe('image files', () => {
  it('refer only to programs that the image has', () => {
    for (const name of readdirSync(files, { recursive: true }) as string[]) {
      if (!statSync(join(files, name)).isFile()) continue;
      for (const [path, program] of read(name).matchAll(
        /\/opt\/lumora\/([\w-]+)\.js\b/g,
      )) {
        expect(programs, `${name}: ${path}`).toContain(program);
      }
      for (const [path] of read(name).matchAll(/\/opt\/lumora\/bin\/[\w-]+/g)) {
        expect(
          path === '/opt/lumora/bin/node' || existsSync(join(files, path)),
          `${name}: ${path}`,
        ).toBe(true);
      }
    }
  });

  it('run both services unprivileged and hardened', () => {
    for (const [name, account] of [
      ['lumora-agent.service', 'lumora-agent'],
      ['lumora-kiosk.service', 'lumora-kiosk'],
    ] as const) {
      const content = unit(name);
      expect(accounts.map((entry) => entry.name)).toContain(account);
      expect(valuesOf(content, 'User')).toEqual([account]);
      expect(valuesOf(content, 'CapabilityBoundingSet')).toEqual(['']);
      expect(valuesOf(content, 'NoNewPrivileges')).toEqual(['yes']);
      expect(valuesOf(content, 'ProtectSystem')).toEqual(['strict']);
      expect(valuesOf(content, 'Restart')).toEqual(['always']);
    }
  });

  it('limit the browser to loopback addresses', () => {
    const { id } = accounts.find((entry) => entry.name === 'lumora-kiosk')!;
    // The login moves the kiosk from its service to the slice of the user.
    const content = unit(`user-${id}.slice.d/lumora.conf`);
    expect(valuesOf(content, 'IPAddressDeny')).toEqual(['any']);
    expect(valuesOf(content, 'IPAddressAllow')).toEqual(['localhost']);
  });

  it('let the agent open only the port for the browser', () => {
    const content = unit('lumora-agent.service');
    expect(valuesOf(content, 'SocketBindDeny')).toEqual(['any']);
    expect(valuesOf(content, 'SocketBindAllow')).toEqual([`ipv4:tcp:${PORT}`]);
  });

  it('end the whole session of a crashed compositor', () => {
    const content = read('etc/systemd/logind.conf.d/lumora.conf');
    expect(valuesOf(content, 'KillUserProcesses')).toEqual(['yes']);
    expect(valuesOf(content, 'KillOnlyUsers')).toEqual(['lumora-kiosk']);
  });

  it('let the compositor write its socket', () => {
    const content = unit('lumora-kiosk.service');
    const { id } = accounts.find((entry) => entry.name === 'lumora-kiosk')!;
    expect(valuesOf(content, 'ReadWritePaths')).toEqual([`-/run/user/${id}`]);
    // It would make /run/user inaccessible.
    expect(valuesOf(content, 'ProtectHome')).toEqual([]);
  });

  it('start the agent before the kiosk and without a network', () => {
    expect(valuesOf(unit('lumora-kiosk.service'), 'After').join(' ')).toContain(
      'lumora-agent.service',
    );
    for (const name of Object.keys(enabledUnits)) {
      const content = unit(name);
      expect(content).not.toMatch(/network(-online)?\.target/);
      // A failed agent must not keep the slate off the screen.
      expect(valuesOf(content, 'Requires')).toEqual([]);
    }
  });

  it('never restart the device', () => {
    for (const name of readdirSync(join(files, 'usr/lib/systemd/system'))) {
      if (!name.endsWith('.service')) continue;
      expect(unit(name)).not.toMatch(
        /^(StartLimitAction|FailureAction|SuccessAction|OnFailure)=/m,
      );
    }
  });

  it('allow the browser one address, which it opens', () => {
    const policy = JSON.parse(
      read('etc/chromium/policies/managed/lumora.json'),
    ) as { URLBlocklist: string[]; URLAllowlist: string[] };
    expect(policy.URLBlocklist).toEqual(['*']);
    expect(policy.URLAllowlist).toEqual([`http://127.0.0.1:${PORT}`]);
    expect(chromiumCommand.at(-1)).toBe(`http://127.0.0.1:${PORT}/`);
    expect(chromiumCommand.join(' ')).not.toMatch(
      /remote-debugging|no-sandbox/,
    );
  });

  it('give the services the directories that the programs use', () => {
    const agent = unit('lumora-agent.service');
    expect(paths.data).toBe(`/var/lib/${valuesOf(agent, 'StateDirectory')[0]}`);
    expect(paths.status).toMatch(
      new RegExp(`^/run/${valuesOf(agent, 'RuntimeDirectory')[0]}/`),
    );
    const kiosk = unit('lumora-kiosk.service');
    expect(paths.alert).toMatch(
      new RegExp(`^/var/lib/${valuesOf(kiosk, 'StateDirectory')[0]}/`),
    );
    expect(paths.profile).toMatch(
      new RegExp(`^/run/${valuesOf(kiosk, 'RuntimeDirectory')[0]}/`),
    );
  });
});

describe('settings', () => {
  it('masks each unit once and none of its own', () => {
    expect(new Set(maskedUnits).size).toBe(maskedUnits.length);
    expect(maskedUnits).not.toContain('systemd-timesyncd.service');
    for (const name of maskedUnits) expect(name).not.toMatch(/^lumora-/);
  });

  it('keeps the serial console for a login without a network', () => {
    expect(firmwareSettings).toContain('dtoverlay=disable-bt\n');
    expect(
      kernelCommandLine('console=serial0,115200 console=tty1 quiet\n'),
    ).toContain('console=serial0,115200');
  });

  it('changes the kernel command line', () => {
    const line = kernelCommandLine(
      'console=tty1 root=PARTUUID=1-02 quiet splash plymouth.ignore-serial-consoles\n',
    );
    expect(line).toMatch(/^console=tty1 root=PARTUUID=1-02 quiet /);
    expect(line).not.toMatch(/splash|plymouth/);
    expect(line).toContain('consoleblank=0');
    expect(line.trim().split('\n')).toHaveLength(1);
  });

  it('adds accounts without a password and rejects a used ID', () => {
    const original = {
      passwd: 'root:x:0:0:root:/root:/bin/bash\n',
      group: 'root:x:0:\n',
      shadow: 'root:*:1::::::\n',
      gshadow: 'root:*::\n',
    };
    const added = addAccounts(original);
    expect(added.passwd).toContain(
      'lumora-agent:x:900:900:lumora-agent:/nonexistent:/usr/sbin/nologin\n',
    );
    expect(added.shadow).toContain('\nlumora-kiosk:!*:');
    expect(() =>
      addAccounts({ ...original, passwd: 'other:x:900:900::/:/bin/sh\n' }),
    ).toThrow('900');
  });
});

describe('manifest.json', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('manifest.json', import.meta.url), 'utf8'),
  ) as {
    os: { version: string; url: string; sha256: string };
    node: { version: string; url: string; sha256: string };
    packages: { name: string; version: string; url: string; sha256: string }[];
  };

  it('pins every input by checksum and names its version in the URL', () => {
    for (const input of [manifest.os, manifest.node, ...manifest.packages]) {
      expect(input.url).toMatch(/^https:/);
      expect(input.sha256).toMatch(/^[0-9a-f]{64}$/);
      const version = input.version.replace(/^\d+:/, '');
      expect(decodeURIComponent(input.url)).toContain(version);
    }
  });

  it('uses the Node.js version of the repository', () => {
    expect(manifest.node.version).toBe(
      readFileSync(
        new URL('../../.node-version', import.meta.url),
        'utf8',
      ).trim(),
    );
  });
});
