import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { directorySource } from '@lumora/agent/src/activate.ts';
import { importManifest, type Environment } from '@lumora/agent/src/agent.ts';
import type { Config } from '@lumora/agent/src/config.ts';
import type { Disk } from '@lumora/agent/src/disk.ts';

/** Points of T03 at which an import is interrupted. */
export const STAGES = ['download', 'rename', 'commit'] as const;
export type Stage = (typeof STAGES)[number];

/**
 * The import of the agent, which calls `reached` when half of the last file is
 * written, when the last file waits for its rename, or when only the commit of
 * the new set is missing.
 */
export async function importUntil(
  config: Config,
  environment: Environment,
  directory: string,
  stage: Stage,
  reached: () => Promise<void>,
): Promise<void> {
  const { disk } = environment;
  const jws = readFileSync(join(directory, 'schedule.jws'), 'utf8');
  const { assets } = JSON.parse(
    Buffer.from(jws.split('.')[1]!, 'base64url').toString(),
  ) as { assets: { digest: string }[] };
  // Files are named by their digest. Earlier ones may already be stored.
  const last = assets.at(-1)?.digest;
  const isLast = (path: string) => basename(path) === last;
  let isComplete = false;

  const watched: Disk = {
    ...disk,
    async write(path, chunks) {
      if (stage !== 'download' || !isLast(path)) {
        return disk.write(path, chunks);
      }
      await disk.write(path, firstHalf(chunks));
      await reached();
    },
    async rename(from, to) {
      if (stage === 'rename' && isLast(to)) await reached();
      await disk.rename(from, to);
      isComplete = isLast(to);
    },
    async syncDirectory(path) {
      await disk.syncDirectory(path);
      if (stage === 'commit' && isComplete) await reached();
    },
  };
  await importManifest(
    config,
    { ...environment, disk: watched },
    jws,
    directorySource(join(directory, 'media')),
  );
}

/** Flushed to the disk like a complete file, so that a restart finds it. */
async function* firstHalf(
  chunks: AsyncIterable<Uint8Array>,
): AsyncIterable<Uint8Array> {
  for await (const chunk of chunks) {
    yield chunk.subarray(0, Math.ceil(chunk.length / 2));
    return;
  }
}
