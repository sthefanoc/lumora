import type { ConsoleKey } from '@lumora/i18n';

// Texts for codes that can grow without a change here. An unknown one gets a
// general text that names the code, or no code at all.

const keys = <Prefix extends string, Code extends string>(
  prefix: Prefix,
  codes: readonly Code[],
) =>
  Object.fromEntries(
    codes.map((code) => [code, `${prefix}.${code}`]),
  ) as Readonly<Record<string, `${Prefix}.${Code}` & ConsoleKey>>;

/** `assetFailureCodes` of the worker. */
export const assetFailureKeys = keys('mediaError', [
  'source_mismatch',
  'type_mismatch',
  'malformed_media',
  'unsupported_media',
  'dimensions_out_of_range',
  'multiple_frames',
  'frame_rate_too_high',
  'duration_too_long',
  'processing_limit_exceeded',
  'rights_expired',
  'processing_failed',
  'upload_expired',
]);

/** Errors of a target: two of the API, the others reported by the player. */
export const targetErrorKeys = keys('targetError', [
  'no_device',
  'lease_expired',
  'insufficient-storage',
  'storage-busy',
  'storage-unavailable',
  'storage-damaged',
  'clock-untrusted',
  'missing-asset',
  'corrupt-asset',
]);

/** Actions in the audit history. */
export const auditActionKeys = keys('audit', [
  'access_grant.created',
  'access_grant.ended',
  'access_grant.used',
  'asset.created',
  'binding.confirmed',
  'binding.revoked',
  'campaign.approved',
  'campaign.created',
  'campaign.rejected',
  'campaign.updated',
  'group.created',
  'group.removed',
  'group.updated',
  'invitation.accepted',
  'invitation.reissued',
  'membership.created',
  'membership.removed',
  'membership.updated',
  'notice.created',
  'notice.updated',
  'organization.created',
  'pairing.created',
  'publication.created',
  'publication.withdrawn',
  'screen.created',
  'screen.updated',
  'venue.created',
  'venue.updated',
]);
