# 0006 Publishing, approval, targeting and status

**Gaps.** Both a revision and a publication have an interval. Approval is listed for all content, but an editor must publish notices independently. Groups have no API. "Active" could be read as "seen".

**Decision.**

- The publication's interval is authoritative. The console fills it from the draft. For a campaign it must lie within the approved interval.
- Notices need no approval. A saved notice revision is publishable by an editor assigned to the venue. Any campaign, including house media, needs an administrator's approval of the exact revision. The approver is the authenticated administrator, never a field in the request. An administrator may approve their own house campaign, and the audit record shows this. Only administrators publish and withdraw campaigns.
- A publication covers one venue. The client sends the resolved screen IDs and, if a group was used, its ID and version. If the group changed, the API returns 412 with `target_group_changed` and the editor confirms the new list.
- The resolved list is frozen. A screen added to the group later does not receive the earlier publication.
- A notice has one current publication. Publishing a new revision replaces it on every screen, including screens left out of the new list. The console shows screens added and removed before confirmation.
- Status is recorded per screen. `active` means the player reported activating a generation that contains the revision. It does not prove that anyone saw it. `expired` is derived from the end time, with last contact shown beside it.
- A withdrawal is `pending` until the replacement generation is active on that screen.

[Decision 0015](0015-publishing-and-compilation.md) covers revisions, repeated requests, compilation and the exact meaning of each status.

**Additive API.** Groups, draft edits and binding confirmation now have routes in the [HTTP interface](../architecture.md#http-interface). A later task that needs another route adds it without breaking v1 clients.
