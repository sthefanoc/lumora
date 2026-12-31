/** Decision 0013. A ready or failed asset never changes again. */
export type AssetState = 'uploading' | 'processing' | 'ready' | 'failed';

/** Stable reasons of a failed asset. Clients translate them. */
export const assetFailureCodes = [
  /** The stored file has another length or digest than announced. */
  'source_mismatch',
  /** The content is not of the announced type. */
  'type_mismatch',
  'malformed_media',
  /** A codec, colour format or structure that is not accepted. */
  'unsupported_media',
  'dimensions_out_of_range',
  'multiple_frames',
  'frame_rate_too_high',
  'duration_too_long',
  /** Processing reached its time, memory or output limit. */
  'processing_limit_exceeded',
  'rights_expired',
  /** Repeated attempts ended without a result. */
  'processing_failed',
  /** The upload was not completed within 24 hours. */
  'upload_expired',
] as const;
export type AssetFailureCode = (typeof assetFailureCodes)[number];

/** Uploads that nobody completed, and all sources, are gone after this time. */
export const UPLOAD_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Whether an asset may enter a publication or manifest now (R-MEDIA-05). Every
 * use of an asset checks this at the time of use, because rights can end after
 * processing.
 */
export const isPublishable = (
  asset: { state: string; rightsExpireAt: Date | null },
  now: Date,
): boolean =>
  asset.state === 'ready' &&
  (asset.rightsExpireAt === null || asset.rightsExpireAt > now);
