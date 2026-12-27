import {
  hoursSchema,
  localeSchema,
  MAX_LEASE_MS,
  type Asset,
  type ManifestItem,
  type ManifestPayload,
  type MimeType,
} from '@lumora/contracts';
import { isPublishable, type ManifestSlot, type Transaction } from '@lumora/db';

/** What a manifest of one screen contains, before it has a generation. */
export interface Schedule {
  content: Omit<ManifestPayload, 'bindingId' | 'generation'>;
  publicationIds: string[];
  /** Files in the manifest. Two of them can have the same digest. */
  files: { assetId: string; digest: string; rightsExpireAt: Date | null }[];
}

interface Screen {
  organizationId: string;
  venueId: string;
  screenId: string;
}

const mediaFields = {
  id: true,
  state: true,
  rightsExpireAt: true,
  digest: true,
  byteLength: true,
  mimeType: true,
  durationMs: true,
} as const;

/**
 * Reads the schedule of a screen as it is at `now`. It holds every publication
 * that can be shown during the lease. Approval and usage rights are checked
 * here again, because rights can end after a publication.
 */
export async function readSchedule(
  transaction: Transaction,
  { organizationId, venueId, screenId }: Screen,
  now: Date,
): Promise<Schedule> {
  const validUntil = new Date(now.getTime() + MAX_LEASE_MS);
  const venue = await transaction.venue.findFirstOrThrow({
    where: { organizationId, id: venueId },
    select: {
      timeZone: true,
      locale: true,
      hours: true,
      brandingName: true,
      logo: { select: mediaFields },
    },
  });
  const publications = await transaction.publication.findMany({
    where: {
      organizationId,
      targets: { some: { organizationId, screenId } },
      endedAt: null,
      endsAt: { gt: now },
      startsAt: { lt: validUntil },
    },
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      publishedAt: true,
      noticeRevision: {
        select: {
          id: true,
          noticeId: true,
          title: true,
          body: true,
          priority: true,
        },
      },
      campaignRevision: {
        select: {
          id: true,
          campaignId: true,
          position: true,
          asset: { select: mediaFields },
          decision: { select: { decision: true } },
        },
      },
    },
    orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
  });

  const items: ManifestItem[] = [];
  const publicationIds: string[] = [];
  const assets = new Map<string, Asset>();
  const files = new Map<string, Schedule['files'][number]>();
  const use = (asset: {
    id: string;
    digest: string | null;
    byteLength: number | null;
    mimeType: string | null;
    rightsExpireAt: Date | null;
  }) => {
    const { id: assetId, rightsExpireAt } = asset;
    // A ready asset has all of them.
    const digest = asset.digest!;
    assets.set(digest, {
      digest,
      byteLength: asset.byteLength!,
      mimeType: asset.mimeType as MimeType,
    });
    files.set(assetId, { assetId, digest, rightsExpireAt });
    return digest;
  };

  for (const publication of publications) {
    const { noticeRevision: notice, campaignRevision: campaign } = publication;
    const common = {
      publishedAt: publication.publishedAt.toISOString(),
      start: publication.startsAt.toISOString(),
    };
    if (notice) {
      items.push({
        ...common,
        kind: 'notice',
        id: notice.noticeId,
        revisionId: notice.id,
        end: publication.endsAt.toISOString(),
        priority: notice.priority as 'normal' | 'priority',
        title: notice.title,
        body: notice.body,
      });
    } else if (campaign) {
      const { asset } = campaign;
      if (campaign.decision?.decision !== 'approved') continue;
      if (!isPublishable(asset, now)) continue;
      const end = earliest(publication.endsAt, asset.rightsExpireAt);
      if (end <= publication.startsAt) continue;
      items.push({
        ...common,
        kind: 'media',
        id: campaign.campaignId,
        revisionId: campaign.id,
        end: end.toISOString(),
        digest: use(asset),
        position: campaign.position,
        durationMs: asset.durationMs!,
      });
    } else {
      throw new Error('The publication has no content');
    }
    publicationIds.push(publication.id);
  }

  const { logo } = venue;
  // A logo has no end of its own in a manifest, so its rights must cover the
  // whole lease.
  const logoDigest = logo && isPublishable(logo, validUntil) ? use(logo) : null;

  return {
    content: {
      schema: 1,
      issuedAt: now.toISOString(),
      validUntil: validUntil.toISOString(),
      timeZone: venue.timeZone,
      locale: localeSchema.parse(venue.locale),
      template: 'portrait-v1',
      hours: hoursSchema.parse(venue.hours),
      branding: { name: venue.brandingName, logoDigest },
      assets: [...assets.values()],
      items,
    },
    publicationIds,
    files: [...files.values()],
  };
}

const earliest = (end: Date, other: Date | null) =>
  other !== null && other < end ? other : end;

/** Records which files and publications a stored generation contains. */
export async function recordContents(
  transaction: Transaction,
  { organizationId, venueId, screenId }: Screen,
  { bindingId, generation }: ManifestSlot,
  { publicationIds, files }: Schedule,
): Promise<void> {
  await transaction.manifestAsset.createMany({
    data: files.map((file) => ({
      ...file,
      organizationId,
      venueId,
      screenId,
      bindingId,
      generation,
    })),
  });
  await transaction.publicationTarget.updateMany({
    where: {
      organizationId,
      screenId,
      publicationId: { in: publicationIds },
      firstGeneration: null,
    },
    data: { firstGeneration: generation },
  });
  await recordRemovals(
    transaction,
    { organizationId, screenId },
    generation,
    publicationIds,
  );
}

/** Publications of earlier generations that `generation` no longer has. */
export async function recordRemovals(
  transaction: Transaction,
  { organizationId, screenId }: Omit<Screen, 'venueId'>,
  generation: number,
  publicationIds: string[],
): Promise<void> {
  await transaction.publicationTarget.updateMany({
    where: {
      organizationId,
      screenId,
      publicationId: { notIn: publicationIds },
      firstGeneration: { not: null },
      removedGeneration: null,
    },
    data: { removedGeneration: generation },
  });
}
