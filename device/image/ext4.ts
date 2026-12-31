import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { posix } from 'node:path';

/**
 * Changes an ext4 image without mounting it, so the build needs no root and
 * leaves no trace of the host in the image.
 */
export class Ext4Image {
  readonly #path: string;
  readonly #epoch: number;
  readonly #env: NodeJS.ProcessEnv;

  /** @param epoch Every time that the tools write, in seconds. */
  constructor(path: string, epoch: number) {
    this.#path = path;
    this.#epoch = epoch;
    this.#env = {
      ...process.env,
      LC_ALL: 'C',
      E2FSPROGS_FAKE_TIME: String(epoch),
      SOURCE_DATE_EPOCH: String(epoch),
    };
  }

  run(command: string, args: string[]): string {
    return execFileSync(command, [...args, this.#path], {
      env: this.#env,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  /** Repairs nothing: an inconsistent image is an error. */
  check(): void {
    this.run('e2fsck', ['-f', '-n']);
  }

  grow(): void {
    // resize2fs asks for a check first. Exit code 1 means "changed".
    try {
      this.run('e2fsck', ['-f', '-y']);
    } catch (error) {
      if ((error as { status?: number }).status !== 1) throw error;
    }
    // The only time that e2fsck takes from the clock of the host.
    this.#script([`set_super_value lastcheck ${this.#epoch}`], true);
    this.run('resize2fs', []);
  }

  read(path: string): string {
    return this.run('debugfs', ['-R', `cat ${quote(path)}`]);
  }

  list(path: string): string[] {
    return this.run('debugfs', ['-R', `ls -p ${quote(path)}`])
      .split('\n')
      .map((line) => line.split('/')[5] ?? '')
      .filter((name) => name !== '' && name !== '.' && name !== '..');
  }

  /** The type and mode of each path that exists. */
  #existing(paths: string[]): Map<string, 'directory' | 'other'> {
    const output = this.#script(paths.map((path) => `stat ${quote(path)}`));
    const found = new Map<string, 'directory' | 'other'>();
    let current = '';
    for (const line of output.split('\n')) {
      const command = /^debugfs: stat "(.*)"$/.exec(line);
      if (command) current = command[1]!;
      const type = /^Inode: \d+\s+Type: (\w+)/.exec(line)?.[1];
      if (type) found.set(current, type === 'directory' ? type : 'other');
    }
    return found;
  }

  /**
   * Copies a directory over the root of the image. Everything belongs to root
   * unless `owners` says otherwise, and has the mode of the source.
   */
  apply(
    source: string,
    removed: string[],
    owners: Record<string, { uid: number; gid: number }> = {},
  ): void {
    const paths = readdirSync(source, { recursive: true, encoding: 'utf8' })
      .map((path) => `/${path}`)
      .sort();
    const existing = this.#existing([...paths, ...removed]);
    const commands: string[] = [];
    for (const path of removed) {
      if (existing.has(path)) commands.push(`rm ${quote(path)}`);
    }
    for (const path of paths) {
      const file = `${source}${path}`;
      const info = lstatSync(file);
      const kind = existing.get(path);
      if (info.isDirectory()) {
        if (kind === 'other') throw new Error(`${path} is not a directory`);
        if (kind) continue;
      } else if (kind === 'directory') {
        throw new Error(`${path} is a directory in the image`);
      } else if (kind) {
        commands.push(`rm ${quote(path)}`);
      }

      commands.push(`cd ${quote(posix.dirname(path))}`);
      const name = quote(posix.basename(path));
      if (info.isSymbolicLink()) {
        commands.push(`symlink ${name} ${quote(readlinkSync(file))}`);
        continue;
      }
      commands.push(
        info.isDirectory() ? `mkdir ${name}` : `write ${quote(file)} ${name}`,
      );
      const { uid, gid } = owners[path] ?? { uid: 0, gid: 0 };
      commands.push(
        `sif ${name} mode 0${info.mode.toString(8)}`,
        `sif ${name} uid ${uid}`,
        `sif ${name} gid ${gid}`,
      );
    }
    this.#script(commands, true);
  }

  #script(commands: string[], write = false): string {
    const script = `${this.#path}.debugfs`;
    writeFileSync(script, `${commands.join('\n')}\n`);
    try {
      const output = this.run('debugfs', [
        ...(write ? ['-w'] : []),
        '-f',
        script,
      ]);
      return output;
    } finally {
      rmSync(script);
    }
  }
}

function quote(path: string): string {
  if (/["\n]/.test(path)) throw new Error(`Unsupported name: ${path}`);
  return `"${path}"`;
}
