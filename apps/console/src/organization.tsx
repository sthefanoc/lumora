import { createContext, useContext } from 'react';
import type { Api } from './api/client.ts';
import type { Me } from './api/types.ts';
import type { Session } from './session/session.ts';

export interface Account {
  session: Session;
  /** Requests outside of an organization. */
  api: Api;
  me: Me;
  reload: () => Promise<void>;
}

export const AccountContext = createContext<Account | null>(null);

export function useAccount(): Account {
  const account = useContext(AccountContext);
  if (!account) throw new Error('Expected an account');
  return account;
}

export interface OrganizationAccess {
  id: string;
  name: string;
  /** An operator reads with a temporary grant. */
  role: 'administrator' | 'editor' | 'operator';
  api: Api;
  /** Address of a view inside this organization. */
  path: (route: string) => string;
}

export const OrganizationContext = createContext<OrganizationAccess | null>(
  null,
);

export function useOrganization(): OrganizationAccess {
  const organization = useContext(OrganizationContext);
  if (!organization) throw new Error('Expected an organization');
  return organization;
}

/** Organizations that this person can open. */
export function accessesOf({ me, api }: Pick<Account, 'me' | 'api'>) {
  const create = (
    id: string,
    name: string,
    role: OrganizationAccess['role'],
  ): OrganizationAccess => ({
    id,
    name,
    role,
    api: api.in(id),
    path: (route) => `/organizations/${id}${route}`,
  });
  return [
    ...me.memberships.map(({ organizationId, organizationName, role }) =>
      create(organizationId, organizationName, role),
    ),
    // The grant names no organization, so its ID has to do.
    ...(me.operator?.accessGrants ?? []).map(({ organizationId }) =>
      create(organizationId, organizationId, 'operator'),
    ),
  ];
}
