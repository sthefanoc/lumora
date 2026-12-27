import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { localeSchema } from '@lumora/contracts';
import {
  activateManifest,
  directorySource,
  readSet,
  type Content,
} from './activate.ts';
import type { Disk } from './disk.ts';
import { pinKeys } from './manifest.ts';
import type { RejectionCode } from './rejection.ts';
import {
  BINDING,
  fillDisk,
  fixtureDirectory,
  fixtureJws,
  fixtureKey,
  fullDiskError,
  manifestWith,
  mediaItem,
  memorySource,
  MINUTE,
  openTestContent,
  simulatedDisk,
  START,
  syntheticAsset,
  temporaryDirectory,
} from './testing/support.ts';

const files = ['one', 'two', 'three'].map((name) => syntheticAsset(name));
const [one, two, three] = files as [
  (typeof files)[0],
  (typeof files)[0],
  (typeof files)[0],
];
const source = memorySource(...files);
const NOW = START + MINUTE;

const manifest = (generation: number, ...used: (typeof files)[0][]) =>
  manifestWith({
    generation,
    assets: used.map(({ asset }) => asset),
    items: used.map(({ asset }, index) => mediaItem(asset, index)),
  });
const activate = (content: Content, jws: string, from = source) =>
  activateManifest(content, jws, from, NOW);
const generation = (content: Content, slot: 'active' | 'previous') =>
  readSet(content, slot)?.payload.generation ?? null;
const cached = (content: Content) =>
  readdirSync(join(content.directory, 'media')).sort();
const digests = (...used: (typeof files)[0][]) =>
  used.map(({ asset }) => asset.digest).sort();
const rejection = (code: RejectionCode): unknown =>
  expect.objectContaining({ code });

describe('activation', () => {
  it('imports the four fixtures in sequence from a directory', async () => {
    const content = openTestContent(temporaryDirectory());
    const media = directorySource(fixtureDirectory);
    for (const locale of localeSchema.options) {
      await activate(content, fixtureJws(locale), media);
      expect(readSet(content, 'active')?.payload.locale).toBe(locale);
    }
    expect(generation(content, 'previous')).toBe(3);
    expect(cached(content)).toHaveLength(2);
    expect(readdirSync(join(content.directory, 'staging'))).toEqual([]);
  });

  it('flushes and renames each file before the commit', async () => {
    const operations: string[] = [];
    const disk = simulatedDisk();
    const recorded: Disk = {
      ...disk,
      write: async (path, chunks) => {
        await disk.write(path, chunks);
        operations.push('flush');
      },
      rename: async (from, to) => {
        await disk.rename(from, to);
        operations.push('rename');
      },
      syncDirectory: async (path) => {
        await disk.syncDirectory(path);
        operations.push(path.endsWith('media') ? 'flush media' : 'flush other');
      },
    };
    const content = openTestContent(temporaryDirectory(), recorded);
    await activate(content, manifest(1));
    operations.length = 0;
    const commit = content.store.activate.bind(content.store);
    content.store.activate = (...values) => {
      operations.push('commit');
      commit(...values);
    };
    await activate(content, manifest(2, one, two));
    const file = ['flush', 'rename', 'flush media'];
    expect(operations).toEqual([...file, ...file, 'commit']);
  });

  it('writes only files that are not cached', async () => {
    const content = openTestContent(temporaryDirectory());
    await activate(content, manifest(1, one));
    await activate(content, manifest(2, one, two), memorySource(two));
    expect(generation(content, 'active')).toBe(2);
  });
});

describe('generations', () => {
  it('never activates an older one and survives a restart', async () => {
    const directory = temporaryDirectory();
    const first = openTestContent(directory);
    await activate(first, manifest(5));
    first.store.close();

    const content = openTestContent(directory);
    await expect(activate(content, manifest(4))).rejects.toThrow(
      rejection('old-generation'),
    );
    expect(generation(content, 'active')).toBe(5);
    expect(content.store.highestAccepted(BINDING)).toBe(5);
  });

  it('accepts the same one again only with the same bytes', async () => {
    const content = openTestContent(temporaryDirectory());
    await activate(content, manifest(1));
    const jws = manifest(2, one);
    await activate(content, jws);
    await activate(content, jws);
    expect(generation(content, 'previous')).toBe(1);
    await expect(activate(content, manifest(2, two))).rejects.toThrow(
      rejection('generation-conflict'),
    );
  });

  it('stays at the accepted one when staging fails', async () => {
    const content = openTestContent(temporaryDirectory());
    await activate(content, manifest(1));
    const jws = manifest(3, one);
    await expect(activate(content, jws, memorySource())).rejects.toThrow(
      rejection('missing-asset'),
    );
    expect(generation(content, 'active')).toBe(1);
    expect(content.store.highestAccepted(BINDING)).toBe(3);
    await expect(activate(content, manifest(2))).rejects.toThrow(
      rejection('old-generation'),
    );
    await activate(content, jws);
    expect(generation(content, 'active')).toBe(3);
  });
});

describe('validity', () => {
  it.each([
    ['clock-untrusted', null, {}],
    ['issued-in-future', START - 5 * MINUTE - 1, {}],
    ['lease-expired', START + MINUTE, { validUntil: '2027-04-01T12:01:00Z' }],
  ] as const)(
    'rejects %s before it changes anything',
    async (code, now, change) => {
      const content = openTestContent(temporaryDirectory());
      await expect(
        activateManifest(content, manifestWith(change), source, now),
      ).rejects.toThrow(rejection(code));
      expect(content.store.highestAccepted(BINDING)).toBeNull();
      expect(content.store.problem('content')?.code).toBe(code);
    },
  );

  it('accepts an issue time five minutes ahead', async () => {
    const content = openTestContent(temporaryDirectory());
    await activateManifest(content, manifest(2), source, START - 5 * MINUTE);
    expect(generation(content, 'active')).toBe(2);
  });

  it('ignores stored sets when a release removes their key', async () => {
    const content = openTestContent(temporaryDirectory());
    await activate(content, manifest(1));
    const updated = { ...content, keys: pinKeys([fixtureKey]) };
    expect(readSet(updated, 'active')).toBeNull();
  });
});

describe('media faults', () => {
  it.each([
    ['other bytes of the same length', 'ONE'],
    ['a short file', 'on'],
    ['a long file', 'one and more'],
  ])('rejects %s and keeps the active set', async (_, bytes) => {
    const content = openTestContent(temporaryDirectory());
    await activate(content, manifest(1, two));
    const corrupt = memorySource({
      asset: one.asset,
      bytes: Buffer.from(bytes),
    });
    await expect(activate(content, manifest(2, one), corrupt)).rejects.toThrow(
      rejection('corrupt-asset'),
    );
    expect(generation(content, 'active')).toBe(1);
    expect(cached(content)).toEqual(digests(two));
    expect(readdirSync(join(content.directory, 'staging'))).toEqual([]);
    expect(content.store.problem('content')).toEqual({
      code: 'corrupt-asset',
      generation: 2,
      atMs: NOW,
    });
    await activate(content, manifest(3, one));
    expect(content.store.problem('content')).toBeNull();
  });

  it('reports a disk that fills up during staging', async () => {
    const disk = simulatedDisk();
    const content = openTestContent(temporaryDirectory(), {
      ...disk,
      write: async (path, chunks) => {
        for await (const chunk of chunks) writeFileSync(path, chunk);
        throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      },
    });
    await activate(content, manifest(1));
    await expect(activate(content, manifest(2, one))).rejects.toThrow(
      rejection('insufficient-storage'),
    );
    expect(generation(content, 'active')).toBe(1);
    expect(content.store.problem('content')?.code).toBe('insufficient-storage');
    expect(readdirSync(join(content.directory, 'staging'))).toEqual([]);
  });

  it('repairs a damaged file of the active generation', async () => {
    const directory = temporaryDirectory();
    const first = openTestContent(directory);
    await activate(first, manifest(1));
    const jws = manifest(2, one);
    await activate(first, jws);
    writeFileSync(first.cache.path(one.asset.digest), 'ONE');

    const content = openTestContent(directory);
    await activate(content, jws);
    const path = content.cache.path(one.asset.digest);
    expect(readFileSync(path, 'utf8')).toBe('one');
    expect(generation(content, 'previous')).toBe(1);
  });

  it('keeps the older set for recovery when the active one is damaged', async () => {
    const directory = temporaryDirectory();
    const first = openTestContent(directory);
    await activate(first, manifest(1, one));
    await activate(first, manifest(2, two));
    writeFileSync(first.cache.path(two.asset.digest), 'TWO');

    const content = openTestContent(directory);
    await activate(content, manifest(3, three));
    expect(generation(content, 'active')).toBe(3);
    expect(generation(content, 'previous')).toBe(1);
  });
});

describe('disk reserve', () => {
  /** A disk whose free space follows the cached files. */
  const smallDisk = (total: number) => {
    const disk = simulatedDisk();
    let directory = '';
    return {
      use: (path: string) => (directory = path),
      disk: {
        ...disk,
        space: () => {
          const used = readdirSync(join(directory, 'media')).reduce(
            (sum, name) =>
              sum + readFileSync(join(directory, 'media', name)).length,
            0,
          );
          return Promise.resolve({ total, available: total - used });
        },
      } satisfies Disk,
    };
  };

  function setUp(total: number) {
    const { use, disk } = smallDisk(total);
    return openTestContent(use(temporaryDirectory()), disk);
  }

  it('evicts only media that neither set references', async () => {
    // Ten bytes, of which two stay free: eight for "one", "two" and "three".
    const content = setUp(10);
    await activate(content, manifest(1, one));
    await activate(content, manifest(2, two));
    await activate(content, manifest(3));
    expect(cached(content)).toEqual(digests(one, two));

    // Set 2 is kept for recovery, set 1 is not.
    await activate(content, manifest(4, three));
    expect(cached(content)).toEqual(digests(two, three));
  });

  it('keeps both sets and reports when the media cannot fit', async () => {
    const content = setUp(10);
    await activate(content, manifest(1, one));
    await activate(content, manifest(2, two));
    await expect(activate(content, manifest(3, three))).rejects.toThrow(
      rejection('insufficient-storage'),
    );
    expect(generation(content, 'active')).toBe(2);
    expect(cached(content)).toEqual(digests(one, two));
    expect(content.store.problem('content')).toMatchObject({
      code: 'insufficient-storage',
      generation: 3,
    });
  });

  it('activates a text change on a disk below the reserve', async () => {
    const content = setUp(4);
    await activate(content, manifest(1, one));
    await activate(content, manifest(2, one));
    expect(generation(content, 'active')).toBe(2);
  });
});

describe('storage failures', () => {
  it('rejects and records a full disk at any commit', async () => {
    const content = openTestContent(temporaryDirectory());
    await activate(content, manifest(1));
    const { store } = content;
    for (const step of ['accept', 'activate'] as const) {
      const original = store[step].bind(store) as () => void;
      store[step] = () => {
        throw fullDiskError();
      };
      await expect(activate(content, manifest(2, one))).rejects.toThrow(
        rejection('insufficient-storage'),
      );
      store[step] = original;
      expect(generation(content, 'active')).toBe(1);
      expect(store.problem('content')).toMatchObject({
        code: 'insufficient-storage',
        generation: 2,
      });
    }
    await activate(content, manifest(2, one));
    expect(store.problem('content')).toBeNull();
  });

  it('keeps a problem in memory until it can be written', async () => {
    const directory = temporaryDirectory();
    const content = openTestContent(directory);
    await activate(content, manifest(1));
    const release = fillDisk(content.store);
    await expect(activate(content, manifest(2))).rejects.toThrow(
      rejection('insufficient-storage'),
    );
    release();
    expect(openTestContent(directory).store.problem('content')).toBeNull();
    content.store.saveProblems();
    expect(openTestContent(directory).store.problem('content')).toMatchObject({
      code: 'insufficient-storage',
    });
  });

  it('repairs a damaged import lock', async () => {
    const content = openTestContent(temporaryDirectory());
    writeFileSync(join(content.directory, 'import.lock'), 'x'.repeat(8_192));
    await activate(content, manifest(1));
    expect(generation(content, 'active')).toBe(1);
  });

  it('does not call another lock failure busy', async () => {
    const content = openTestContent(temporaryDirectory());
    mkdirSync(join(content.directory, 'import.lock'));
    await expect(activate(content, manifest(1))).rejects.toThrow(
      rejection('storage-unavailable'),
    );
  });
});

describe('concurrent imports', () => {
  it('rejects a second one', async () => {
    const content = openTestContent(temporaryDirectory());
    const lock = new DatabaseSync(join(content.directory, 'import.lock'));
    lock.exec('BEGIN EXCLUSIVE');
    await expect(activate(content, manifest(1))).rejects.toThrow(
      rejection('busy'),
    );
    lock.close();
    await activate(content, manifest(1));
  });
});

it('finds media by content, not by name', async () => {
  const directory = temporaryDirectory();
  mkdirSync(join(directory, 'folder'));
  writeFileSync(join(directory, 'a.png'), 'ONE');
  writeFileSync(join(directory, 'b.png'), 'one');
  const content = openTestContent(temporaryDirectory());
  await activate(content, manifest(1, one), directorySource(directory));
  expect(cached(content)).toEqual(digests(one));
});
