/**
 * Access class of every table. The schema tests fail for a table that is not
 * listed, whose policies do not match its class, or that has no rows in the
 * isolation tests. Add each new table here in the pull request that creates it.
 */
export const tables: Readonly<
  Record<
    string,
    | {
        /**
         * - `venue`: editors see rows of assigned venues at most. Needed for
         *   every table with a venue.
         * - `organization`: no venue. Editors see nothing.
         */
        scope: 'venue' | 'organization';
        /** Policies that differ from the standard forms, each with a reason. */
        exceptions?: Readonly<Record<string, string>>;
      }
    | {
        scope: 'global';
        /** Why its rows belong to no organization. */
        reason: string;
        exceptions: Readonly<Record<string, string>>;
      }
    | {
        /** Only restricted functions reach it. No runtime role has a right. */
        scope: 'internal';
        exceptions?: undefined;
      }
  >
> = {
  access_grants: {
    scope: 'organization',
    exceptions: { identity_select: 'Operators see grants given to them' },
  },
  assets: {
    scope: 'organization',
    exceptions: {
      published_select: 'Editors see media and logos used in their venues',
    },
  },
  audit_events: {
    scope: 'organization',
    exceptions: { actor_insert: 'Every member records their own actions' },
  },
  bindings: {
    scope: 'venue',
    exceptions: {
      device_select: 'A device sees its own binding',
      device_update: 'A device records its latest acknowledged event',
    },
  },
  campaign_decisions: {
    scope: 'organization',
    exceptions: {
      published_select: 'Editors see campaigns published in their venues',
    },
  },
  campaign_revisions: {
    scope: 'organization',
    exceptions: {
      published_select: 'Editors see campaigns published in their venues',
    },
  },
  campaigns: {
    scope: 'organization',
    exceptions: {
      published_select: 'Editors see campaigns published in their venues',
    },
  },
  device_challenges: { scope: 'internal' },
  device_tokens: { scope: 'internal' },
  heartbeats: {
    scope: 'venue',
    exceptions: {
      device_select: 'A device gets the receipt of its heartbeat',
      device_insert: 'A device reports its own state',
    },
  },
  idempotency_keys: {
    scope: 'organization',
    exceptions: {
      actor_select: 'Every member repeats their own requests',
      actor_insert: 'Every member stores their own requests',
      actor_delete: 'Every member removes their own expired requests',
    },
  },
  invitations: { scope: 'organization' },
  jobs: { scope: 'organization' },
  manifest_assets: {
    scope: 'venue',
    exceptions: { device_select: 'A device downloads its own media' },
  },
  manifests: {
    scope: 'venue',
    exceptions: { device_select: 'A device reads its own manifests' },
  },
  membership_venues: {
    scope: 'venue',
    exceptions: { identity_select: 'People see their own assignments' },
  },
  memberships: {
    scope: 'organization',
    exceptions: { identity_select: 'People see their own memberships' },
  },
  notice_revisions: { scope: 'venue' },
  notices: { scope: 'venue' },
  organizations: {
    scope: 'organization',
    exceptions: {
      identity_select: 'People see the names of their organizations',
      tenant_select: 'Its key is id. Every member sees the name.',
    },
  },
  pairings: { scope: 'venue' },
  platform_audit_events: {
    scope: 'global',
    reason: 'Actions of operators across organizations',
    exceptions: {},
  },
  platform_operators: {
    scope: 'global',
    reason: 'Operators belong to the platform',
    exceptions: { identity_select: 'Operators see their own record' },
  },
  playback_events: {
    scope: 'venue',
    exceptions: {
      device_insert: 'A device reports its own playback',
      device_select: 'A device learns which events were stored',
    },
  },
  publication_targets: { scope: 'venue' },
  publications: { scope: 'venue' },
  reporting_gaps: { scope: 'venue' },
  screen_group_members: { scope: 'venue' },
  screen_groups: { scope: 'venue' },
  screens: {
    scope: 'venue',
    exceptions: { device_select: 'A device sees the screen of its binding' },
  },
  users: {
    scope: 'global',
    reason: 'A person can belong to several organizations',
    exceptions: {
      identity_select: 'People see their own record',
      identity_insert: 'The first sign-in creates it',
      identity_update: 'People change their console language',
    },
  },
  venues: { scope: 'venue' },
};
