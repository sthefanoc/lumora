# 0007 Human sessions, MFA and tenant access

**Gaps.** The specification requires bearer tokens, OIDC and administrator MFA. It does not define browser token storage, how MFA is checked or how operator access is granted.

**Decision.**

- The console uses the authorization code flow with PKCE. Access tokens stay in memory and never enter browser storage. A reload signs in again through the identity provider's session.
- The API validates issuer, audience, signature and expiry. It reads membership and role from the database on every request, so removing a member takes effect immediately.
- Administrator actions require a configured `acr` or `amr` value that proves MFA. Without it the API refuses the action and the console asks for a new sign-in.
- Inaccessible tenant resources return 404. An allowed resource with a forbidden action returns 403.
- Console language is saved in the user record. Before sign-in it follows a supported browser language, otherwise `pt-BR`.
- Creating a membership returns a single-use invitation link, valid for seven days, which the administrator sends. Lumora sends no email in v1.
- Operators are listed in a platform table that only a deployment command can change. Every operator action requires MFA, like administrator actions.
- The API and worker use database roles that do not own tables and cannot bypass row-level security. Every transaction sets exactly one context. Policies deny access when none is set.

| Context | Set from | Rows allowed |
| --- | --- | --- |
| Identity | Verified OIDC subject, before an organization is chosen | The caller's user record, their memberships and the names of those organizations. Only their console language is writable. |
| Member | `X-Organization-Id` header, checked against the caller's membership | Administrator: the organization. Editor: venue-scoped rows of assigned venues, plus read access to approved campaigns and assets published to those venues. |
| Device | Verified token and current binding | Its own binding, screen, manifest, assets and events |
| Worker | The claimed job's organization | The job's organization |
| Operator grant | An unexpired access grant for one organization | That organization, read-only |

- A few operations must act before one of these contexts exists or across organizations. Each uses one database function with fixed inputs and outputs, and nothing else can:

| Function | Caller | Effect |
| --- | --- | --- |
| Accept invitation | Identity | Consumes one token hash and creates that membership |
| Claim device | Unauthenticated | Consumes one pairing code hash and creates a pending binding |
| Create challenge | Unauthenticated | Stores one nonce for a binding ID |
| Redeem challenge | Unauthenticated | Consumes one nonce and returns the public key and binding state for the signature check |
| Issue device token | API, after a valid signature | Stores one token hash for a confirmed binding |
| Resolve device token | API | Returns the binding, screen and organization of one token hash |
| Claim job | Worker | Leases one job and returns it with its organization |
| Create or list organizations | Operator | Creates an organization and first invitation, or returns IDs, names and dates |
| Read device health | Operator | Returns binding, organization and screen IDs, last contact and diagnostics, without names or content |
| Revoke binding | Operator | Revokes one binding and records the reason |

- These functions belong to a separate role that cannot sign in and cannot bypass row-level security. Policies grant it only the tables and actions listed. They fix the search path and use no dynamic SQL. Operator functions check the platform table themselves and write an audit entry.
- Venue limits are enforced in row policies as well as in the API. Venues, screens, groups, bindings, notices, publications, heartbeats and playback are venue-scoped.
- A request without the organization header uses the caller's only membership. With several memberships the API returns 422.
- The operator functions need no grant and return no tenant content. Reading tenant content needs a grant from an organization administrator for at most 24 hours. The grant and each use are audited.
- T04 includes an editor who requests data from an unassigned venue in the same organization, and direct database checks that each function returns only the listed fields.
