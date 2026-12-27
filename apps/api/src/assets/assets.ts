import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { assetSchema } from '@lumora/contracts';
import {
  isPublishable,
  UPLOAD_RETENTION_MS,
  type AssetState,
  type Prisma,
} from '@lumora/db';
import {
  MAX_SOURCE_BYTES,
  mediaKey,
  quarantineKey,
  Storage,
  UPLOAD_URL_SECONDS,
} from '@lumora/storage';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, describe, invalidField, issue } from '../errors.ts';
import {
  afterCursor,
  idPipe,
  instant,
  oldestFirst,
  pageSchema,
  SchemaPipe,
  toPage,
} from '../http.ts';
import type { Config } from '../config.ts';
import { CONFIG } from '../tokens.ts';
import { Tenancy, type TenantScope } from '../tenancy.ts';

const createSchema = z.strictObject({
  mimeType: assetSchema.shape.mimeType,
  sourceLength: z
    .int()
    .min(1)
    .refine((value) => value <= MAX_SOURCE_BYTES, issue('exceeds_100_mib')),
  sourceDigest: assetSchema.shape.digest,
  /** End of the usage rights, or null when they have none. */
  rightsExpireAt: instant.nullable(),
});

type Asset = Prisma.AssetGetPayload<object>;

const present = (asset: Asset) => ({
  id: asset.id,
  state: asset.state as AssetState,
  /** A stable code that clients translate, only for a failed asset. */
  failureCode: asset.failureCode,
  source: {
    mimeType: asset.sourceMimeType,
    byteLength: asset.sourceLength,
    digest: asset.sourceDigest,
  },
  rightsExpireAt: asset.rightsExpireAt,
  /** The normalized file. Null until the asset is ready. */
  digest: asset.digest,
  byteLength: asset.byteLength,
  mimeType: asset.mimeType,
  width: asset.width,
  height: asset.height,
  durationMs: asset.durationMs,
  /** Ready and with current rights. */
  publishable: isPublishable(asset, new Date()),
  createdAt: asset.createdAt,
  updatedAt: asset.updatedAt,
});

/**
 * Administrators upload media and follow its processing. Row policies show
 * editors only the media and logos that their venues use.
 */
@Controller('assets')
export class AssetsController {
  readonly #tenancy: Tenancy;
  readonly #storage: Storage;
  readonly #pendingLimit: number;

  constructor(
    @Inject(Tenancy) tenancy: Tenancy,
    @Inject(Storage) storage: Storage,
    @Inject(CONFIG) { pendingUploadLimit }: Config,
  ) {
    this.#tenancy = tenancy;
    this.#storage = storage;
    this.#pendingLimit = pendingUploadLimit;
  }

  @Get()
  list(
    @Req() request: FastifyRequest,
    @Query(new SchemaPipe(pageSchema)) page: z.infer<typeof pageSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const rows = await scope.transaction.asset.findMany({
        where: {
          organizationId: scope.organizationId,
          ...afterCursor(page.cursor),
        },
        orderBy: oldestFirst,
        take: page.limit + 1,
      });
      return toPage(rows, page.limit, (row) => row, present);
    });
  }

  @Get(':id')
  read(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) {
    return this.#tenancy.organization(request, async (scope) =>
      present(await findAsset(scope, id)),
    );
  }

  /** A short-lived URL of the normalized file, for previews and approval. */
  @Get(':id/content')
  content(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) {
    return this.#tenancy.organization(request, async (scope) => {
      const asset = await findAsset(scope, id);
      const now = new Date();
      if (asset.digest === null || !isPublishable(asset, now)) {
        throw new ApiError('asset_not_publishable');
      }
      return this.#storage.presignDownload(
        mediaKey(scope.organizationId, asset.id, asset.digest),
        { notAfter: asset.rightsExpireAt, now },
      );
    });
  }

  /** Announces one exact file and returns a URL that accepts only that file. */
  @Post()
  create(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(createSchema)) input: z.infer<typeof createSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireAdministrator();
      const now = new Date();
      if (input.rightsExpireAt && input.rightsExpireAt <= now) {
        throw invalidField('rightsExpireAt', 'must_be_future');
      }
      const { organizationId } = scope;
      const urlsSince = now.getTime() - UPLOAD_URL_SECONDS * 1000;
      await this.#requireCapacity(scope, [
        { state: 'processing' },
        // Later than that, storage accepts no file any more.
        { state: 'uploading', createdAt: { gt: new Date(urlsSince) } },
      ]);
      const asset = await scope.transaction.asset.create({
        data: {
          organizationId,
          sourceMimeType: input.mimeType,
          sourceLength: input.sourceLength,
          sourceDigest: input.sourceDigest,
          rightsExpireAt: input.rightsExpireAt,
        },
      });
      await scope.transaction.job.createMany({
        data: {
          organizationId,
          kind: 'asset.clean',
          subjectId: asset.id,
          runAt: new Date(now.getTime() + UPLOAD_RETENTION_MS),
        },
      });
      await scope.audit({
        action: 'asset.created',
        targetType: 'asset',
        targetId: asset.id,
        details: { mimeType: input.mimeType },
      });
      const upload = await this.#storage.presignUpload(
        quarantineKey(organizationId, asset.id),
        {
          digest: input.sourceDigest,
          byteLength: input.sourceLength,
          mimeType: input.mimeType,
        },
        now,
      );
      return { ...present(asset), upload };
    });
  }

  /**
   * Starts processing once storage holds the file. A repeated call returns the
   * current state and starts nothing. At the limit it can be repeated later.
   */
  @Post(':id/complete')
  @HttpCode(202)
  async complete(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) id: string,
  ) {
    const { asset, organizationId } = await this.#tenancy.organization(
      request,
      async (scope) => {
        const found = await findAsset(scope, id);
        scope.requireAdministrator();
        return { asset: found, organizationId: scope.organizationId };
      },
    );
    if (asset.state !== 'uploading') return present(asset);

    // Outside of a transaction, because storage can be slow.
    const length = await this.#storage
      .size(quarantineKey(organizationId, id))
      .catch((error: unknown) => {
        request.log.error({ error: describe(error) }, 'storage_unavailable');
        throw new ApiError('storage_unavailable');
      });
    if (length !== asset.sourceLength) throw new ApiError('upload_incomplete');

    return this.#tenancy.organization(request, async (scope) => {
      // After the lock, so that a parallel call has finished.
      await lockUploads(scope);
      const current = await findAsset(scope, id);
      if (current.state !== 'uploading') return present(current);
      await this.#requireCapacity(scope, [{ state: 'processing' }]);
      const { count } = await scope.transaction.asset.updateMany({
        where: { organizationId, id, state: 'uploading' },
        data: { state: 'processing', updatedAt: new Date() },
      });
      if (count > 0) {
        await scope.transaction.job.createMany({
          data: { organizationId, kind: 'asset.process', subjectId: id },
        });
      }
      return present(await findAsset(scope, id));
    });
  }

  /** Keeps one organization from filling the queue that all share. */
  async #requireCapacity(
    scope: TenantScope,
    pending: Prisma.AssetWhereInput[],
  ): Promise<void> {
    await lockUploads(scope);
    const count = await scope.transaction.asset.count({
      where: { organizationId: scope.organizationId, OR: pending },
    });
    if (count >= this.#pendingLimit) throw new ApiError('upload_limit_reached');
  }
}

/** Serializes uploads of an organization, so that the limit is exact. */
async function lockUploads({
  transaction,
  organizationId,
}: TenantScope): Promise<void> {
  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(
      hashtextextended('uploads ' || ${organizationId}::uuid::text, 0))`;
}

async function findAsset(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Asset> {
  const asset = await transaction.asset.findFirst({
    where: { organizationId, id },
  });
  if (!asset) throw new ApiError('not_found');
  return asset;
}
