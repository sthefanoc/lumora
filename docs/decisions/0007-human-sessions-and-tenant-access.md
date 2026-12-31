# 0007 Human sessions, MFA and tenant access

**Gaps.** The specification requires bearer tokens, OIDC and administrator MFA. It does not define browser token storage, how MFA is checked or how operator access is granted.

**Decision.**

- The console uses the authorization code flow with PKCE. Access tokens stay in memory and never enter browser storage. A reload signs in again through the identity provider's session.
- A refresh token is optional and also stays in memory. It avoids an interruption while someone writes. Script that could read it could read the access token too, and it ends with the tab. When renewal fails, the person signs in again in a new window and the page keeps what was typed. That window passes on only the authorization code, which is useless without the verifier.
- The console and the API share one origin through the reverse proxy. The API therefore needs no CORS rule, and a cookie session through a backend for the console was not needed. Revisit this if the console ever loads third-party script.
- The API validates issuer, audience, signature and expiry. It reads membership and role from the database on every request, so removing a member takes effect immediately.
- Administrator actions, including reading, require a configured `acr` or `amr` value that proves MFA. Without it the API refuses the action and the console asks for a new sign-in.
- Inaccessible tenant resources return 404. An allowed resource with a forbidden action returns 403.
- Console language is saved in the user record. Before sign-in it follows a supported browser language, otherwise `pt-BR`.
- Creating a membership returns a single-use invitation link, valid for seven days, which the administrator sends. Lumora sends no email in v1.
- An invited membership exists before it has a user. It carries a name that the administrator enters, because the API stores no name or address from the identity provider.
- The last active administrator of an organization cannot be removed or become an editor. The database enforces this, also for concurrent requests.
- An invitation and an operator grant depend on the administrator who gave them. Removing or demoting that person withdraws their open invitations and ends their open grants. Otherwise they could return through their own invitation.
- An operator can replace the first administrator's invitation after it has expired, only while the organization has no member. Afterwards only an administrator can invite. The replacement is audited.
- A user is identified by issuer and subject together. Accounts of the test issuer therefore never match in another environment.
- Operators are listed in a platform table that only a deployment command can change. Every operator action requires MFA, like administrator actions.
- The API and worker use database roles that do not own tables and cannot bypass row-level security. Every transaction sets exactly one context. Policies deny access when none is set.

| Context | Set from | Rows allowed |
| --- | --- | --- |
| Identity | Verified OIDC subject, before an organization is chosen | The caller's user record, their memberships and the names of those organizations. The first sign-in creates the user record. After that only the console language is writable. An operator also sees their own operator record and grants. |
| Member | `X-Organization-Id` header, checked against the caller's membership | Administrator: the organization. Editor: venue-scoped rows of assigned venues, plus read access to approved campaigns and assets published to those venues. |
| Device | Verified token and current binding | Its own binding, screen, manifest, assets and events |
| Worker | A claimed job and its lease token | The job itself and the assets of its organization, while the lease lasts. For a job that compiles a screen also venues, screens, revisions, decisions and publications of the organization, and the targets of that screen. |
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
| Reissue first invitation | Operator | Replaces the expired invitation of an organization without a member, and returns its membership ID and expiry |
| Create or list organizations | Operator | Creates an organization and first invitation, or returns IDs, names and dates |
| Read device health | Operator | Returns binding, organization and screen IDs, last contact and diagnostics, without names or content |
| Revoke binding | Operator | Revokes one binding and records the reason |
| Reserve generation | Compiler, for the screen of its leased job | Locks a screen and returns its current binding and next generation |
| Store manifest | Compiler, for the screen of its leased job | Stores one signed manifest for the reserved generation |

- Row policies also call helpers that read a user, membership, assignment, operator or grant before the policies of those tables could allow it. They take no input and return only facts about the current context: user, operator, access, membership, assigned venues and the binding of a device token. The trigger that keeps the last administrator also runs with these rights, because it must see every membership. Two more triggers do: one applies a heartbeat to the last contact, activation receipt and lost events, and one marks reporting incomplete when a current binding is revoked. The triggers of [decision 0015](0015-publishing-and-compilation.md) create targets, queue compilations and compare a play with the schedule.
- These functions and helpers belong to a separate role that cannot sign in and cannot bypass row-level security. Policies grant it only the tables and actions listed. They fix the search path and use no dynamic SQL. Operator functions check the platform table themselves and write an audit entry.
- Venue limits are enforced in row policies as well as in the API. Only administrators change venues, screens and groups. Venues, screens, groups, bindings, notices, publications, heartbeats and playback are venue-scoped.
- A request without the organization header uses the caller's only membership. With several memberships the API returns 422.
- The operator functions need no grant and return no tenant content. Reading tenant content needs a grant from an organization administrator for at most 24 hours. The grant and each answered request that uses it are audited.
- T04 includes an editor who requests data from an unassigned venue in the same organization, and direct database checks that each function returns only the listed fields.
