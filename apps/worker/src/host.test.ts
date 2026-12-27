import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertHostLimits } from './host.ts';

// Files laid out like those of the kernel. No real group is changed.

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'lumora-host-test-'));
});
afterEach(() => rm(root, { recursive: true }));

async function host(files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${content}\n`);
  }
}
const service = 'sys/fs/cgroup/system.slice/worker.service';

describe('limits of the host', () => {
  it('can come from a systemd service or its slice', async () => {
    await host({
      'proc/self/cgroup': '0::/system.slice/worker.service',
      [`${service}/memory.max`]: '3221225472',
      [`${service}/pids.max`]: 'max',
      'sys/fs/cgroup/system.slice/pids.max': '256',
    });
    await assertHostLimits(root);
  });

  it('can come from a container', async () => {
    await host({
      'proc/self/cgroup': '0::/',
      'sys/fs/cgroup/memory.max': '3221225472',
      'sys/fs/cgroup/pids.max': '256',
    });
    await assertHostLimits(root);
  });

  it.each([
    ['memory.max', { 'memory.max': 'max', 'pids.max': '256' }],
    ['pids.max', { 'memory.max': '3221225472', 'pids.max': 'max' }],
    ['memory.max', {}],
  ])('are required: %s', async (missing, limits) => {
    await host({
      'proc/self/cgroup': '0::/system.slice/worker.service',
      ...Object.fromEntries(
        Object.entries(limits).map(([name, value]) => [
          `${service}/${name}`,
          value,
        ]),
      ),
    });
    await expect(assertHostLimits(root)).rejects.toThrow(missing);
  });

  it('are not found in the older version of control groups', async () => {
    await host({
      'proc/self/cgroup': '4:memory:/worker\n3:pids:/worker',
      'sys/fs/cgroup/memory/worker/memory.limit_in_bytes': '3221225472',
    });
    await expect(assertHostLimits(root)).rejects.toThrow('memory.max');
  });
});
