import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Throws unless a control group limits memory and processes of the worker,
 * including its sandboxes. systemd and container runtimes both use control
 * groups, so the same check covers both. It needs cgroup v2, the default of
 * current distributions.
 */
export async function assertHostLimits(root = '/'): Promise<void> {
  // A container usually sees its own group as the root.
  const group =
    /^0::(\/.*)$/m.exec(
      await readFile(path.join(root, 'proc/self/cgroup'), 'utf8'),
    )?.[1] ?? '/';
  const mount = path.join(root, 'sys/fs/cgroup');
  for (const name of ['memory.max', 'pids.max']) {
    if (!(await hasLimit(mount, group, name))) {
      throw new Error(
        `The worker needs a limit in ${name} of its control group. Set MemoryMax and TasksMax of the systemd service, or --memory and --pids-limit of the container`,
      );
    }
  }
}

/** The limit of a parent group counts as well. */
async function hasLimit(
  mount: string,
  group: string,
  name: string,
): Promise<boolean> {
  for (let current = path.normalize(group); ; current = path.dirname(current)) {
    const value = await readFile(path.join(mount, current, name), 'utf8').catch(
      () => 'max',
    );
    if (/^\d+$/.test(value.trim())) return true;
    if (current === '/') return false;
  }
}
