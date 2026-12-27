# 0007 Human sessions, MFA and tenant access

**Gaps.** The specification requires bearer tokens, OIDC and administrator MFA. It does not define browser token storage, how MFA is checked or how operator access is granted.

**Decision.**

- The console uses the authorization code flow with PKCE. Access tokens stay in memory and never enter browser storage. A reload signs in again through the identity provider's session.
- The API validates issuer, audience, signature and expiry. It reads membership and role from the database on every request, so removing a member takes effect immediately.
- Administrator actions require a configured `acr` or `amr` value that proves MFA. Without it the API refuses the action and the console asks for a new sign-in.
- Inaccessible tenant resources return 404. An allowed resource with a forbidden action returns 403.
- Console language is saved in the user record. Before sign-in it follows a supported browser language, otherwise `pt-BR`.
- Creating a membership returns a single-use invitation link, valid for seven days, which the administrator sends. Lumora sends no email in v1.
- The API and worker use database roles that do not own tables and cannot bypass row-level security. Every transaction sets exactly one context. Policies deny access when none is set.

| Context | Set from | Rows allowed |
| --- | --- | --- |
| Member | `X-Organization-Id` header, checked against the caller's membership | Administrator: the organization. Editor: venue-scoped rows of assigned venues, plus read access to approved campaigns and assets published to those venues. |
| Device | Verified token and current binding | Its own binding, screen, manifest, assets and events |
| Worker | The claimed job's organization. One restricted database function claims jobs across organizations and returns only the job. | The job's organization |
| Operator | An unexpired access grant for one organization | That organization, read-only |

- Venue limits are enforced in row policies as well as in the API. Venues, screens, groups, bindings, notices, publications, heartbeats and playback are venue-scoped.
- A request without the organization header uses the caller's only membership. With several memberships the API returns 422.
- A platform operator can create organizations, see device health and revoke bindings without a grant. These routes return no tenant content. Reading tenant content needs a grant from an organization administrator for at most 24 hours. The grant and each use are audited.
- T04 includes an editor who requests data from an unassigned venue in the same organization.
