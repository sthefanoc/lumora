import type { Branding, Hours, Locale, MimeType } from '@lumora/contracts';

/** Answers of the API, described in docs/api.md. Times are RFC 3339 in UTC. */

export type Role = 'administrator' | 'editor';

export interface Me {
  id: string;
  consoleLanguage: Locale;
  mfa: boolean;
  memberships: {
    id: string;
    organizationId: string;
    organizationName: string;
    role: Role;
    venueIds: string[];
  }[];
  operator: {
    id: string;
    accessGrants: { id: string; organizationId: string; expiresAt: string }[];
  } | null;
}

export interface Venue {
  id: string;
  name: string;
  timeZone: string;
  locale: Locale;
  hours: Hours;
  branding: Branding;
  version: number;
}

export interface Screen {
  id: string;
  venueId: string;
  placement: string;
  orientation: 'portrait' | 'landscape';
  lastContactAt: string | null;
  version: number;
}

export interface Group {
  id: string;
  venueId: string;
  name: string;
  screenIds: string[];
  version: number;
}

export interface Binding {
  id: string;
  status: 'pending' | 'expired' | 'current' | 'revoked';
  fingerprint: string;
  createdAt: string;
  expiresAt: string | null;
  confirmedAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  lastContactAt: string | null;
  queuedEvents: number | null;
}

export interface Pairing {
  code: string;
  expiresAt: string;
}

export interface Membership {
  id: string;
  userId: string | null;
  name: string;
  role: Role;
  venueIds: string[];
  status: 'invited' | 'active';
  invitationExpiresAt: string | null;
}

export interface AccessGrant {
  id: string;
  operatorId: string;
  createdAt: string;
  expiresAt: string;
  endedAt: string | null;
}

export interface Asset {
  id: string;
  state: 'uploading' | 'processing' | 'ready' | 'failed';
  failureCode: string | null;
  source: { mimeType: MimeType; byteLength: number };
  rightsExpireAt: string | null;
  digest: string | null;
  byteLength: number | null;
  mimeType: MimeType | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  publishable: boolean;
  createdAt: string;
}

export interface Upload {
  method: string;
  url: string;
  headers: Record<string, string>;
}

export interface NoticeRevision {
  id: string;
  number: number;
  title: string;
  body: string;
  priority: 'normal' | 'priority';
  startsAt: string;
  endsAt: string;
  createdAt: string;
}

export interface Notice {
  id: string;
  venueId: string;
  version: number;
  revision: NoticeRevision;
  updatedAt: string;
}

export interface CampaignRevision {
  id: string;
  number: number;
  name: string;
  assetId: string;
  position: number;
  startsAt: string;
  endsAt: string;
  createdAt: string;
  approval: {
    status: 'pending' | 'approved' | 'rejected';
    decidedBy: string | null;
    decidedAt: string | null;
  };
}

export interface Campaign {
  id: string;
  version: number;
  revision: CampaignRevision;
  updatedAt: string;
}

export type DeliveryStatus =
  'pending' | 'downloaded' | 'active' | 'expired' | 'failed';

export interface Target {
  screenId: string;
  status: DeliveryStatus;
  removalStatus: DeliveryStatus | null;
  error: string | null;
  lastContactAt: string | null;
  activatedAt: string | null;
  leaseEndsAt: string | null;
}

export interface Publication {
  id: string;
  venueId: string;
  notice: { id: string; revision: NoticeRevision } | null;
  campaign: { id: string; revision: CampaignRevision } | null;
  screenIds: string[];
  group: { id: string; version: number } | null;
  startsAt: string;
  endsAt: string;
  effectiveEndsAt: string;
  publishedAt: string;
  endedAt: string | null;
  endReason: string | null;
}

export interface PublicationWithTargets extends Publication {
  targets: Target[];
}

export interface AuditEvent {
  id: string;
  occurredAt: string;
  actorType: 'member' | 'operator';
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
}

export interface Organization {
  id: string;
  name: string;
  createdAt: string;
}

export interface DeviceHealth {
  bindingId: string;
  organizationId: string;
  screenId: string;
  lastContactAt: string | null;
  issuedGeneration: number;
  activeGeneration: number | null;
  generationBehind: boolean;
  queuedEvents: number | null;
  diagnostics: unknown;
}

export interface Page<Item> {
  items: Item[];
  nextCursor: string | null;
}
