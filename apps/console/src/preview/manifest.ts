import {
  MAX_LEASE_MS,
  STILL_DURATION_MS,
  type Asset as ManifestAsset,
  type ManifestItem,
  type ManifestPayload,
} from '@lumora/contracts';
import type { Asset, Publication, Venue } from '../api/types.ts';

/** What is on a screen besides the content that is being written. */
export interface PreviewContext {
  venue: Venue;
  /** Current publications of the screen, without this content. */
  publications: readonly Publication[];
  /** Media and logos that the person can see. */
  assets: readonly Asset[];
}

export type Draft =
  | {
      kind: 'notice';
      id: string;
      title: string;
      body: string;
      priority: 'normal' | 'priority';
      startsAt: string;
      endsAt: string;
    }
  | {
      kind: 'media';
      id: string;
      assetId: string;
      position: number;
      startsAt: string;
      endsAt: string;
    };

/**
 * A schedule as the compiler of the worker would write it at `now`, with the
 * draft as if it was published at `publishedAt`. It is never signed or sent. The preview
 * evaluates it with the same code as the player.
 */
export function composeManifest(
  { venue, publications, assets }: PreviewContext,
  draft: Draft | null,
  now: number,
  publishedAt = Date.now(),
): ManifestPayload {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const files = new Map<string, ManifestAsset>();
  const use = (asset: Asset | undefined, until: number) => {
    if (!asset?.digest || !asset.mimeType || !asset.byteLength) return null;
    if (asset.state !== 'ready') return null;
    if (asset.rightsExpireAt && Date.parse(asset.rightsExpireAt) <= until) {
      return null;
    }
    const { digest, mimeType, byteLength } = asset;
    files.set(digest, { digest, mimeType, byteLength });
    return digest;
  };
  const items: ManifestItem[] = [];
  const add = (content: Draft, publishedAt: string, revisionId: string) => {
    const common = { id: content.id, revisionId, publishedAt };
    if (content.kind === 'notice') {
      const { title, body, priority } = content;
      items.push({
        ...common,
        ...{ kind: 'notice', title, body, priority },
        start: content.startsAt,
        end: content.endsAt,
      });
      return;
    }
    const asset = byId.get(content.assetId);
    const digest = use(asset, now);
    if (!asset || digest === null) return;
    const rights = asset.rightsExpireAt;
    const end =
      rights && Date.parse(rights) < Date.parse(content.endsAt)
        ? rights
        : content.endsAt;
    if (Date.parse(end) <= Date.parse(content.startsAt)) return;
    items.push({
      ...common,
      kind: 'media',
      digest,
      position: content.position,
      durationMs: asset.durationMs ?? STILL_DURATION_MS,
      start: content.startsAt,
      end,
    });
  };

  for (const publication of publications) {
    const { notice, campaign, startsAt, endsAt } = publication;
    const interval = { startsAt, endsAt };
    if (notice) {
      const { id, title, body, priority } = notice.revision;
      add(
        { kind: 'notice', id: notice.id, title, body, priority, ...interval },
        publication.publishedAt,
        id,
      );
    } else if (campaign) {
      const { id, assetId, position } = campaign.revision;
      add(
        { kind: 'media', id: campaign.id, assetId, position, ...interval },
        publication.publishedAt,
        id,
      );
    }
  }
  if (draft) add(draft, new Date(publishedAt).toISOString(), draft.id);

  const lease = now + MAX_LEASE_MS;
  const logo = assets.find(
    ({ digest }) => digest !== null && digest === venue.branding.logoDigest,
  );
  return {
    schema: 1,
    bindingId: '00000000-0000-4000-8000-000000000000',
    generation: 1,
    issuedAt: new Date(now).toISOString(),
    validUntil: new Date(lease).toISOString(),
    timeZone: venue.timeZone,
    locale: venue.locale,
    template: 'portrait-v1',
    hours: venue.hours,
    branding: { name: venue.branding.name, logoDigest: use(logo, lease) },
    items,
    assets: [...files.values()],
  };
}
