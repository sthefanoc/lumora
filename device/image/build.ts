import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  copyFileSync,
  cpSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { Ext4Image } from './ext4.ts';
import {
  parsePackages,
  requiredCommands,
  unmetDependencies,
} from './requirements.ts';
import {
  addAccounts,
  enabledUnits,
  firmwareSettings,
  kernelCommandLine,
  maskedUnits,
  removedFiles,
} from './settings.ts';

/**
 * Builds the image of the player (docs/player-operations.md). The same commit,
 * keys and tool versions give the same bytes.
 */

const SECTOR = 512;
/** Space for Chromium, the fonts and Node.js. */
const EXTRA_BYTES = 1536 * 1024 * 1024;

const inputSchema = z.object({
  version: z.string(),
  url: z.url({ protocol: /^https$/ }),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
const manifestSchema = z.object({
  os: inputSchema.extend({ name: z.string() }),
  node: inputSchema,
  packages: z.array(inputSchema.extend({ name: z.string() })),
});
const keysSchema = z
  .array(
    z.strictObject({
      kid: z.string().min(1),
      kty: z.literal('OKP'),
      crv: z.literal('Ed25519'),
      // A strict object also rejects `d`, the private half.
      x: z.string().regex(/^[\w-]{43}$/),
    }),
  )
  .min(1);

const here = dirname(fileURLToPath(import.meta.url));
const repository = resolve(here, '../..');

const { values } = parseArgs({
  options: {
    keys: { type: 'string' },
    output: { type: 'string' },
    cache: { type: 'string', default: join(repository, 'device/dist/cache') },
  },
});
if (values.keys === undefined || values.output === undefined) {
  console.error(
    'Usage: build.ts --keys <public-keys.json> --output <directory> [--cache <directory>]',
  );
  process.exit(2);
}
const output = resolve(values.output);
const cache = resolve(values.cache);

const run = (command: string, args: string[], cwd = repository): string =>
  execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, LC_ALL: 'C', SOURCE_DATE_EPOCH: String(epoch) },
  });
const log = (step: string) => {
  console.error(`[image] ${step}`);
};

let epoch = 0;
epoch = Number(run('git', ['log', '-1', '--format=%ct']));
const commit = run('git', ['rev-parse', 'HEAD']).trim();
const isDirty = run('git', ['status', '--porcelain']).trim() !== '';

const manifest = manifestSchema.parse(
  JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8')),
);
const keys = keysSchema.parse(JSON.parse(readFileSync(values.keys, 'utf8')));
const testKey = z
  .object({ x: z.string() })
  .parse(
    JSON.parse(
      readFileSync(
        join(repository, 'packages/contracts/fixtures/public-key.json'),
        'utf8',
      ),
    ),
  );
if (keys.some(({ x }) => x === testKey.x)) {
  throw new Error('The key of the contract fixtures must not be in an image');
}

mkdirSync(cache, { recursive: true });
mkdirSync(output, { recursive: true });
const work = mkdtempSync(join(output, '.work-'));
try {
  await build();
} finally {
  rmSync(work, { recursive: true, force: true });
}

async function build(): Promise<void> {
  log('inputs');
  const os = await fetchInput(manifest.os);
  const node = await fetchInput(manifest.node);
  const packages: string[] = [];
  for (const input of manifest.packages) packages.push(await fetchInput(input));

  log('software');
  run('pnpm', ['--filter', '@lumora/renderer', 'build']);
  run('pnpm', ['--filter', '@lumora/device', 'build']);

  log('files');
  const release = {
    version: `${commit}${isDirty ? '-dirty' : ''}`,
    buildTime: new Date(epoch * 1000).toISOString().replace('.000Z', 'Z'),
    manifestKeys: keys,
    os: manifest.os.version,
    node: manifest.node.version,
    packages: Object.fromEntries(
      manifest.packages.map(({ name, version }) => [name, version]),
    ),
  };
  const root = join(work, 'root');
  mkdirSync(root);
  collectFiles(root, node, packages, release);

  log('base image');
  const image = join(work, 'image');
  await decompress(os, image);
  const { boot, system } = partitions(image);
  writeBootPartition(image, boot.start * SECTOR);

  log('root filesystem');
  const partition = join(work, 'partition');
  // dd keeps the holes, which most of the image consists of.
  run('dd', [
    `if=${image}`,
    `of=${partition}`,
    'bs=1M',
    'iflag=skip_bytes,count_bytes',
    'conv=sparse',
    `skip=${system.start * SECTOR}`,
    `count=${system.size * SECTOR}`,
    'status=none',
  ]);
  truncateSync(partition, system.size * SECTOR + EXTRA_BYTES);
  const filesystem = new Ext4Image(partition, epoch);
  filesystem.grow();
  const accounts = addAccounts({
    passwd: filesystem.read('/etc/passwd'),
    group: filesystem.read('/etc/group'),
    shadow: filesystem.read('/etc/shadow'),
    gshadow: filesystem.read('/etc/gshadow'),
  });
  for (const [name, content] of Object.entries(accounts)) {
    const isPrivate = name.endsWith('shadow');
    writeFile(join(root, 'etc', name), content, isPrivate ? 0o640 : 0o644);
  }
  const shadowGroup = { uid: 0, gid: 42 };
  filesystem.apply(root, removedFiles, {
    '/etc/shadow': shadowGroup,
    '/etc/gshadow': shadowGroup,
  });
  filesystem.check();
  log('verification');
  verify(filesystem);
  verifyRequirements(filesystem, packages);

  log('image');
  truncateSync(image, system.start * SECTOR + statSync(partition).size);
  run('dd', [
    `if=${partition}`,
    `of=${image}`,
    'bs=1M',
    'oflag=seek_bytes',
    'conv=notrunc',
    `seek=${system.start * SECTOR}`,
    'status=none',
  ]);
  execFileSync('sfdisk', ['--quiet', '--no-reread', '-N', '2', image], {
    input: ', +\n',
    stdio: ['pipe', 'ignore', 'inherit'],
  });

  const name = `lumora-player-${commit.slice(0, 12)}${isDirty ? '-dirty' : ''}`;
  renameSync(image, join(output, `${name}.img`));
  const record = {
    image: {
      file: `${name}.img`,
      sha256: await digest(join(output, `${name}.img`)),
    },
    ...release,
    inputs: manifest,
    tools: {
      node: process.version,
      e2fsprogs: toolVersion('debugfs', ['-V']),
      sfdisk: toolVersion('sfdisk', ['--version']),
      mtools: toolVersion('mtools', ['--version']),
    },
  };
  writeFileSync(
    join(output, `${name}.json`),
    `${JSON.stringify(record, null, 2)}\n`,
  );
  console.log(JSON.stringify(record.image));
}

async function fetchInput({
  url,
  sha256,
}: z.infer<typeof inputSchema>): Promise<string> {
  const path = join(cache, sha256);
  if (existsSync(path) && (await digest(path)) === sha256) return path;
  log(`download ${url}`);
  // curl follows the proxy settings of the host, which fetch does not.
  run('curl', ['-fsSL', '--retry', '3', '-o', `${path}.part`, url]);
  const actual = await digest(`${path}.part`);
  if (actual !== sha256) {
    rmSync(`${path}.part`);
    throw new Error(`Checksum of ${url} is ${actual}, expected ${sha256}`);
  }
  renameSync(`${path}.part`, path);
  return path;
}

async function digest(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

function writeFile(path: string, content: string, mode: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, mode);
}

function collectFiles(
  root: string,
  node: string,
  packages: string[],
  release: object,
): void {
  // Only the files of a package. Its scripts would have to run on the device
  // and only register the browser as the default of the desktop.
  for (const path of packages) run('dpkg-deb', ['--extract', path, root]);
  // Flags for desktops.
  rmSync(join(root, 'etc/chromium.d'), { recursive: true, force: true });
  // Prefers Noto for Chinese, Japanese and Korean. In the package it is a link
  // out of the directory, which not every version of tar extracts.
  const cjk = '70-fonts-noto-cjk.conf';
  rmSync(join(root, 'etc/fonts'), { recursive: true, force: true });
  mkdirSync(join(root, 'etc/fonts/conf.d'), { recursive: true });
  copyFileSync(
    join(root, 'usr/share/fontconfig/conf.avail', cjk),
    join(root, 'etc/fonts/conf.d', cjk),
  );

  const files = join(here, 'files');
  for (const entry of readdirSync(files, {
    recursive: true,
    encoding: 'utf8',
  })) {
    const source = join(files, entry);
    const info = statSync(source);
    if (!info.isFile()) continue;
    const target = join(root, entry);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    // Git keeps only the executable bit, and a umask can change the rest.
    chmodSync(target, info.mode & 0o100 ? 0o755 : 0o644);
  }

  const lumora = join(root, 'opt/lumora');
  run('tar', [
    '--extract',
    `--file=${node}`,
    `--directory=${lumora}`,
    '--strip-components=1',
    '--no-same-owner',
    '--wildcards',
    '*/bin/node',
    '*/LICENSE',
  ]);
  renameSync(join(lumora, 'LICENSE'), join(lumora, 'node-license.txt'));
  cpSync(join(repository, 'device/dist/bundle'), lumora, { recursive: true });
  cpSync(join(repository, 'apps/renderer/dist'), join(lumora, 'renderer'), {
    recursive: true,
  });
  copyFileSync(join(here, 'slate.png'), join(lumora, 'kiosk/slate.png'));
  writeFile(
    join(lumora, 'release.json'),
    `${JSON.stringify(release, null, 2)}\n`,
    0o644,
  );

  const system = join(root, 'etc/systemd/system');
  mkdirSync(system, { recursive: true });
  for (const unit of maskedUnits) symlinkSync('/dev/null', join(system, unit));
  for (const [unit, target] of Object.entries(enabledUnits)) {
    const directory = join(system, `${target}.wants`);
    mkdirSync(directory, { recursive: true });
    symlinkSync(`/usr/lib/systemd/system/${unit}`, join(directory, unit));
  }
  // Operators and logs use UTC. The schedule brings the zone of the venue.
  symlinkSync('/usr/share/zoneinfo/Etc/UTC', join(root, 'etc/localtime'));
  writeFile(join(root, 'etc/timezone'), 'Etc/UTC\n', 0o644);
  // The operator guide configures the device, not cloud-init.
  writeFile(join(root, 'etc/cloud/cloud-init.disabled'), '', 0o644);
  normalizeModes(root);
}

/** The umask of the host must not reach the image. */
function normalizeModes(root: string): void {
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory()) chmodSync(path, 0o755);
    else if (entry.isFile()) {
      chmodSync(path, statSync(path).mode & 0o100 ? 0o755 : 0o644);
    }
  }
}

async function decompress(archive: string, target: string): Promise<void> {
  const xz = spawn('xz', ['--decompress', '--stdout', '--threads=0', archive], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const done = new Promise<void>((resolve, reject) => {
    xz.on('error', reject);
    xz.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`xz ended with ${code}`));
    });
  });
  await pipeline(Readable.from(xz.stdout), createWriteStream(target));
  await done;
}

function partitions(image: string) {
  const table = z
    .object({
      partitiontable: z.object({
        partitions: z
          .array(z.object({ start: z.number(), size: z.number() }))
          .length(2),
      }),
    })
    .parse(JSON.parse(run('sfdisk', ['--json', image])));
  const [boot, system] = table.partitiontable.partitions;
  return { boot: boot!, system: system! };
}

function writeBootPartition(image: string, offset: number): void {
  const drive = `${image}@@${offset}`;
  const edit = (name: string, change: (content: string) => string) => {
    const path = join(work, name);
    writeFileSync(path, change(run('mtype', ['-i', drive, `::/${name}`])));
    run('mcopy', ['-o', '-i', drive, path, `::/${name}`]);
  };
  edit('config.txt', (content) => `${content.trimEnd()}\n${firmwareSettings}`);
  edit('cmdline.txt', kernelCommandLine);
}

/** Refuses an image that could identify a device or let someone in. */
function verify(filesystem: Ext4Image): void {
  const problems: string[] = [];
  const reject = (condition: boolean, problem: string) => {
    if (condition) problems.push(problem);
  };
  reject(
    filesystem.read('/etc/machine-id').trim() !== 'uninitialized',
    'machine-id is set',
  );
  reject(
    filesystem.list('/etc/ssh').some((name) => name.startsWith('ssh_host_')),
    'SSH host keys exist',
  );
  reject(
    filesystem.list('/etc').includes('lumora') ||
      filesystem.list('/var/lib').some((name) => name.startsWith('lumora')),
    'configuration or data of a player exists',
  );
  reject(
    ['/root/.ssh', '/home/pi/.ssh'].some(
      (path) => filesystem.list(path).length > 0,
    ),
    'an authorized key may exist',
  );
  for (const line of filesystem.read('/etc/shadow').trim().split('\n')) {
    const [name, password = ''] = line.split(':');
    reject(!/^[!*]/.test(password), `${name} has a password`);
  }
  reject(
    filesystem
      .list('/etc/NetworkManager/system-connections')
      .some((name) => name.endsWith('.nmconnection')),
    'a network connection exists',
  );
  if (problems.length > 0) throw new Error(problems.join('\n'));
}

/** Refuses an image without a program or library that something calls. */
function verifyRequirements(filesystem: Ext4Image, packages: string[]): void {
  const programs = new Set(
    ['/usr/local/bin', '/usr/bin', '/usr/sbin'].flatMap((directory) =>
      filesystem.list(directory),
    ),
  );
  const isProgram = (command: string) =>
    command.startsWith('/')
      ? filesystem.list(dirname(command)).includes(basename(command))
      : programs.has(command);
  const problems = [
    ...requiredCommands(repository)
      .filter((command) => !isProgram(command))
      .map((command) => `${command} is missing`),
    ...unmetDependencies(
      parsePackages(
        packages.map((path) => run('dpkg-deb', ['--field', path])).join('\n'),
      ),
      parsePackages(filesystem.read('/var/lib/dpkg/status')),
    ),
  ];
  if (problems.length > 0) throw new Error(problems.join('\n'));
}

/** Some tools print their version on standard error. */
function toolVersion(command: string, args: string[]): string {
  const error = openSync(join(work, 'version'), 'w+');
  const text = execFileSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', error],
  });
  closeSync(error);
  return `${text}${readFileSync(join(work, 'version'), 'utf8')}`
    .trim()
    .split('\n')[0]!;
}
