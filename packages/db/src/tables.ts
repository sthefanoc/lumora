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
  >
> = {
  access_grants: {
    scope: 'organization',
    exceptions: { identity_select: 'Operators see grants given to them' },
  },
  audit_events: {
    scope: 'organization',
    exceptions: { actor_insert: 'Every member records their own actions' },
  },
  invitations: { scope: 'organization' },
  membership_venues: {
    scope: 'venue',
    exceptions: { identity_select: 'People see their own assignments' },
  },
  memberships: {
    scope: 'organization',
    exceptions: { identity_select: 'People see their own memberships' },
  },
  organizations: {
    scope: 'organization',
    exceptions: {
      identity_select: 'People see the names of their organizations',
      tenant_select: 'Its key is id. Every member sees the name.',
    },
  },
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
  screen_group_members: { scope: 'venue' },
  screen_groups: { scope: 'venue' },
  screens: { scope: 'venue' },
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
