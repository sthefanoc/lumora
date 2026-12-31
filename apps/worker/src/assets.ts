import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { MimeType } from '@lumora/contracts';
import {
  finishJob,
  postponeJob,
  withJob,
  type AssetFailureCode,
  type ClaimedJob,
  type PrismaClient,
  type Transaction,
} from '@lumora/db';
import {
  ContentMismatchError,
  mediaKey,
  mediaPrefix,
  quarantineKey,
  type FileDescription,
  type Storage,
} from '@lumora/storage';
import { describeError, type Log } from './log.ts';
import { MediaRejectedError, normalizeMedia } from './media.ts';
import type { Handler } from './queue.ts';

export interface AssetOptions {
  database: PrismaClient;
  storage: Storage;
  log: Log;
  /** Holds one private directory for each running job. */
  workDirectory: string;
  /** Limit for one file, by decision 0013. */
  processingMs?: number;
}

const PROCESSING_MS = 10 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DIRECTORY_PREFIX = 'lumora-worker-';

/** Turns an upload into the file that players receive, or refuses it. */
export function processAssets(options: AssetOptions): Handler {
  const { database, storage, log } = options;

  /** Stores the end of the job once. The file is no longer needed then. */
  const end = async (
    job: ClaimedJob,
    data: { failureCode: AssetFailureCode } | ReadyAsset,
  ) => {
    const code = await withJob(database, job, async (transaction) => {
      const { rightsExpireAt } = await findAsset(transaction, job);
      const outcome = isExpired(rightsExpireAt)
        ? { failureCode: 'rights_expired' as const }
        : data;
      const failed = 'failureCode' in outcome;
      await transaction.asset.updateMany({
        where: { ...assetOf(job), state: 'processing' },
        data: {
          ...outcome,
          state: failed ? 'failed' : 'ready',
          updatedAt: new Date(),
        },
      });
      await finishJob(transaction, job);
      return failed ? outcome.failureCode : null;
    });
    log('info', 'asset_processed', { asset: job.subjectId, code });
    // The clean-up job repeats this if it fails.
    await storage
      .delete(quarantineKey(job.organizationId, job.subjectId))
      .catch((error: unknown) => {
        log('warn', 'source_not_deleted', {
          asset: job.subjectId,
          ...describeError(error),
        });
      });
  };

  return {
    async run(job, signal) {
      const asset = await withJob(database, job, async (transaction) => {
        const found = await findAsset(transaction, job);
        if (found.state === 'processing') return found;
        await finishJob(transaction, job);
        return null;
      });
      if (!asset) return;
      if (isExpired(asset.rightsExpireAt)) {
        await end(job, { failureCode: 'rights_expired' });
        return;
      }
      const directory = await mkdtemp(
        path.join(options.workDirectory, DIRECTORY_PREFIX),
      );
      try {
        await end(
          job,
          await createReadyAsset(options, job, asset, directory, signal),
        );
      } catch (error) {
        if (!(error instanceof MediaRejectedError)) throw error;
        await end(job, { failureCode: error.code });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    giveUp: (job) => end(job, { failureCode: 'processing_failed' }),
  };
}

interface ReadyAsset {
  digest: string;
  byteLength: number;
  mimeType: string;
  width: number;
  height: number;
  durationMs: number;
}

async function createReadyAsset(
  { storage, processingMs = PROCESSING_MS }: AssetOptions,
  job: ClaimedJob,
  asset: { sourceDigest: string; sourceLength: number; sourceMimeType: string },
  directory: string,
  signal: AbortSignal,
): Promise<ReadyAsset> {
  const source = path.join(directory, 'source');
  const output = path.join(directory, 'output');
  const { organizationId, subjectId } = job;
  const found = await storage
    .download(
      quarantineKey(organizationId, subjectId),
      source,
      { digest: asset.sourceDigest, byteLength: asset.sourceLength },
      signal,
    )
    .catch((error: unknown) => {
      // A shutdown can surface as an error of the transfer.
      signal.throwIfAborted();
      if (error instanceof ContentMismatchError) return false;
      throw error;
    });
  if (!found) throw new MediaRejectedError('source_mismatch');

  await writeFile(output, '', { flag: 'wx', mode: 0o600 });
  // A type outside the list cannot pass the check of the column.
  const mimeType = asset.sourceMimeType as MimeType;
  const limit = AbortSignal.any([signal, timeLimit(processingMs)]);
  const media = await normalizeMedia({ source, output, mimeType }, limit);

  const file: FileDescription = { ...(await describeFile(output)), mimeType };
  try {
    await storage.upload(
      mediaKey(organizationId, subjectId, file.digest),
      output,
      file,
      signal,
    );
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
  return { ...file, ...media };
}

/** Taking too long is a property of the file, so it is not tried again. */
function timeLimit(milliseconds: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => {
    controller.abort(new MediaRejectedError('processing_limit_exceeded'));
  }, milliseconds).unref();
  return controller.signal;
}

async function describeFile(file: string) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  const { size } = await stat(file);
  return { digest: hash.digest('hex'), byteLength: size };
}

/**
 * Runs 24 hours after the start of an upload. Removes the source and every
 * file that no asset refers to, such as one from a worker that lost its lease.
 *
 * It never deletes the file of a ready asset, because campaigns, manifests and
 * venue logos can use it. Foreign keys from all three also keep the row. A task
 * that deletes ready assets must delete the row before the file.
 */
export function cleanAssets({
  database,
  storage,
}: Pick<AssetOptions, 'database' | 'storage'>): Handler {
  return {
    async run(job, signal) {
      const asset = await withJob(database, job, async (transaction) => {
        const found = await findAsset(transaction, job);
        if (found.state === 'processing') {
          await postponeJob(transaction, job, {
            delayMs: HOUR_MS,
            attempts: 0,
          });
          return null;
        }
        // From here on it can no longer be completed.
        await transaction.asset.updateMany({
          where: { ...assetOf(job), state: 'uploading' },
          data: {
            state: 'failed',
            failureCode: 'upload_expired',
            updatedAt: new Date(),
          },
        });
        return found;
      });
      if (!asset) return;

      const { organizationId, subjectId } = job;
      await storage.delete(quarantineKey(organizationId, subjectId));
      const keep =
        asset.state === 'ready' && asset.digest !== null
          ? mediaKey(organizationId, subjectId, asset.digest)
          : null;
      for (const key of await storage.list(
        mediaPrefix(organizationId, subjectId),
      )) {
        signal.throwIfAborted();
        if (key !== keep) await storage.delete(key);
      }
      await withJob(database, job, (transaction) =>
        finishJob(transaction, job),
      );
    },
    /** Storage has been away for long. Files must not stay behind for good. */
    giveUp: (job) =>
      withJob(database, job, (transaction) =>
        postponeJob(transaction, job, { delayMs: HOUR_MS, attempts: 0 }),
      ),
  };
}

const assetOf = ({ organizationId, subjectId }: ClaimedJob) => ({
  organizationId,
  id: subjectId,
});

const findAsset = (transaction: Transaction, job: ClaimedJob) =>
  transaction.asset.findFirstOrThrow({ where: assetOf(job) });

const isExpired = (rightsExpireAt: Date | null) =>
  rightsExpireAt !== null && rightsExpireAt <= new Date();

/** Removes what a crashed worker left. No job runs for as long as an hour. */
export async function removeStaleDirectories(
  workDirectory: string,
): Promise<void> {
  for (const name of await readdir(workDirectory)) {
    if (!name.startsWith(DIRECTORY_PREFIX)) continue;
    const directory = path.join(workDirectory, name);
    // Another worker can remove it at the same time or own it.
    const age = await stat(directory).then(
      ({ mtimeMs }) => Date.now() - mtimeMs,
      () => 0,
    );
    if (age > HOUR_MS) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }
}
