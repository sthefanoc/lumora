import { createReadStream, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Asset } from '@lumora/contracts';
import { fileSize, listDirectory } from './disk.ts';
import { messageOf } from './log.ts';
import {
  verifyManifest,
  type PinnedKeys,
  type VerifiedManifest,
} from './manifest.ts';
import { digestOf, type MediaCache, type MediaSource } from './media-cache.ts';
import { Rejection } from './rejection.ts';
import { storageCodeOf } from './storage-error.ts';
import type { Slot, Store } from './store.ts';

const MAX_CLOCK_LEAD_MS = 5 * 60 * 1_000;

export interface Content {
  /** Directory of the database, the media and the import lock. */
  directory: string;
  store: Store;
  cache: MediaCache;
  keys: PinnedKeys;
  bindingId: string;
}

/**
 * Verifies a manifest, stores its media and makes it active. Until the last
 * transaction commits, a crash or an error leaves the active set as it was.
 *
 * Importing the active generation again repairs damaged files.
 *
 * @param nowMs Trusted time, or null when there is none.
 * @throws {Rejection} for every expected reason not to activate.
 */
export async function activateManifest(
  content: Content,
  jws: string,
  source: MediaSource,
  nowMs: number | null,
): Promise<VerifiedManifest> {
  const { store, cache } = content;
  let manifest: VerifiedManifest | null = null;
  let unlock = () => {};
  try {
    unlock = lockImports(content.directory);
    manifest = verifyManifest(jws, content);
    accept(content, manifest, nowMs);

    await cache.clearStaging();
    const { assets } = manifest.payload;
    const missing: Asset[] = [];
    for (const asset of assets) {
      if (!(await cache.verify(asset))) missing.push(asset);
    }
    const active = readSet(content, 'active');
    const kept = [manifest, active, readSet(content, 'previous')];
    await cache.makeRoom(
      missing.reduce((sum, { byteLength }) => sum + byteLength, 0),
      new Set(
        kept.flatMap((set) => set?.payload.assets ?? []).map((a) => a.digest),
      ),
    );

    // Decided before staging, which could repair the active set on the way.
    const replaced = await replacedSet(cache, active, manifest);
    for (const asset of missing) await cache.add(asset, source);
    store.activate(manifest, replaced, nowMs);
    return manifest;
  } catch (error) {
    throw reportRejection(store, error, manifest, nowMs);
  } finally {
    unlock();
  }
}

/**
 * Does the checks of `activateManifest` that need no media. From here on every
 * older manifest is refused, even if this one is never activated.
 */
export function acceptManifest(
  content: Content,
  jws: string,
  nowMs: number | null,
): VerifiedManifest {
  let manifest: VerifiedManifest | null = null;
  try {
    manifest = verifyManifest(jws, content);
    accept(content, manifest, nowMs);
    return manifest;
  } catch (error) {
    throw reportRejection(content.store, error, manifest, nowMs);
  }
}

function accept(
  { store }: Content,
  manifest: VerifiedManifest,
  nowMs: number | null,
): void {
  checkTime(manifest, nowMs);
  store.markProvisioned();
  store.accept(manifest);
}

/** Records why an update did not activate. Returns the error to throw. */
export function reportRejection(
  store: Store,
  error: unknown,
  manifest: VerifiedManifest | null,
  atMs: number | null,
): unknown {
  const rejection = asRejection(error);
  if (!rejection) return error;
  if (rejection.code !== 'busy') {
    store.reportProblem('content', {
      code: rejection.code,
      generation: manifest?.payload.generation ?? null,
      atMs,
    });
  }
  return rejection;
}

function checkTime({ payload }: VerifiedManifest, nowMs: number | null) {
  if (nowMs === null) {
    throw new Rejection(
      'clock-untrusted',
      'The validity cannot be checked without trusted time',
    );
  }
  if (Date.parse(payload.issuedAt) > nowMs + MAX_CLOCK_LEAD_MS) {
    throw new Rejection('issued-in-future', `Issued at ${payload.issuedAt}`);
  }
  if (Date.parse(payload.validUntil) <= nowMs) {
    throw new Rejection('lease-expired', `Ended at ${payload.validUntil}`);
  }
}

/** The active set if it is complete and is not the one being repaired. */
async function replacedSet(
  cache: MediaCache,
  active: VerifiedManifest | null,
  next: VerifiedManifest,
): Promise<string | null> {
  if (!active || active.digest === next.digest) return null;
  for (const asset of active.payload.assets) {
    if (!(await cache.verify(asset))) return null;
  }
  return active.jws;
}

/**
 * Reads a stored set and verifies it again. A release that no longer pins its
 * key, or a new binding, makes it unusable.
 */
export function readSet(
  { store, keys, bindingId }: Content,
  slot: Slot,
): VerifiedManifest | null {
  const jws = store.manifest(slot);
  if (jws === null) return null;
  try {
    return verifyManifest(jws, { keys, bindingId });
  } catch (error) {
    if (error instanceof Rejection) return null;
    throw error;
  }
}

/** Real time is not before the build or the issue of the active manifest. */
export const earliestTime = (
  buildTimeMs: number,
  active: VerifiedManifest | null,
): number =>
  Math.max(buildTimeMs, active ? Date.parse(active.payload.issuedAt) : 0);

/**
 * Lets only one import run, also across processes. SQLite releases the lock
 * when its process dies, so a crash cannot block later imports.
 */
function lockImports(directory: string): () => void {
  const path = join(directory, 'import.lock');
  const lock = new DatabaseSync(path, { timeout: 0 });
  const acquire = () => {
    lock.exec('BEGIN EXCLUSIVE');
  };
  try {
    try {
      acquire();
    } catch (error) {
      if (storageCodeOf(error) !== 'storage-damaged') throw error;
      // The file never has content. Emptying it in place keeps the locks of
      // other processes, which a new file would not.
      truncateSync(path);
      acquire();
    }
  } catch (error) {
    lock.close();
    if (storageCodeOf(error) === 'storage-busy') {
      throw new Rejection('busy', 'Another import is running');
    }
    throw error;
  }
  return () => {
    lock.close();
  };
}

/** The reason not to activate, or null for an unexpected error. */
export function asRejection(error: unknown): Rejection | null {
  if (error instanceof Rejection) return error;
  const code = storageCodeOf(error);
  return code && new Rejection(code, messageOf(error));
}

/** Finds media in a directory by content, so file names do not matter. */
export function directorySource(directory: string): MediaSource {
  return async (asset) => {
    for (const name of await listDirectory(directory)) {
      const path = join(directory, name);
      if ((await fileSize(path)) !== asset.byteLength) continue;
      if ((await digestOf(path)) === asset.digest) {
        return createReadStream(path);
      }
    }
    return null;
  };
}
