/**
 * Stable codes of failed requests. The console translates them, so a code
 * is never renamed. Responses carry no other text.
 */
export const errorCodes = {
  malformed_request: 400,
  binding_revoked: 401,
  invalid_token: 401,
  binding_pending: 403,
  forbidden: 403,
  mfa_required: 403,
  manifest_not_available: 404,
  not_found: 404,
  already_decided: 409,
  already_member: 409,
  approval_required: 409,
  asset_not_publishable: 409,
  binding_not_pending: 409,
  idempotency_key_reused: 409,
  invitation_not_expired: 409,
  last_administrator: 409,
  organization_has_member: 409,
  public_key_in_use: 409,
  publication_ended: 409,
  schedule_full: 409,
  upload_incomplete: 409,
  upload_limit_reached: 409,
  target_group_changed: 412,
  version_mismatch: 412,
  payload_too_large: 413,
  unsupported_media_type: 415,
  invalid_request: 422,
  organization_required: 422,
  if_match_required: 428,
  rate_limited: 429,
  internal_error: 500,
  identity_provider_unavailable: 503,
  storage_unavailable: 503,
} as const;

export type ErrorCode = keyof typeof errorCodes;

/** Stable codes of single fields in an `invalid_request` error. */
export const fieldErrorCodes = [
  'required',
  'invalid_value',
  'too_short',
  'too_long',
  'unknown_field',
  'duplicate_value',
  'control_character_not_allowed',
  'markup_not_allowed',
  'text_overflow',
  'must_be_future',
  'end_not_after_start',
  'outside_approved_interval',
  'exceeds_24_hours',
  'exceeds_100_mib',
  'administrator_has_all_venues',
  'orientation_not_available',
  'reference_not_found',
  'asset_not_publishable',
  'asset_type_not_allowed',
  'different_venue',
  'fingerprint_mismatch',
  'binding_mismatch',
] as const;
export type FieldErrorCode = (typeof fieldErrorCodes)[number];

export interface FieldError {
  /** Dot-separated, such as `hours.0.open`. */
  path: string;
  code: FieldErrorCode;
}
