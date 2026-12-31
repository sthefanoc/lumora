import type { StorageCode } from './storage-error.ts';

export type RejectionCode =
  // The manifest itself
  | 'malformed'
  | 'unknown-key'
  | 'bad-signature'
  | 'bad-schema'
  | 'wrong-binding'
  // The manifest against the state of this player
  | 'clock-untrusted'
  | 'issued-in-future'
  | 'lease-expired'
  | 'old-generation'
  | 'generation-conflict'
  // Its media
  | 'missing-asset'
  | 'corrupt-asset'
  // The disk or the database
  | StorageCode
  // Connected, but without a pairing
  | 'not-paired'
  | 'already-paired'
  // Another import is running
  | 'busy';

/** An expected reason not to activate a manifest. The active set stays. */
export class Rejection extends Error {
  override name = 'Rejection';
  readonly code: RejectionCode;

  constructor(code: RejectionCode, message: string) {
    super(message);
    this.code = code;
  }
}
