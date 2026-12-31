# 0015 Publishing and compilation

**Gaps.** The specification asks for an outbox, serialized compilation and a status for each screen, but not how they work together. It also leaves open what a repeated or outdated request returns.

**Decision.**

## Content and publications

- A revision never changes after it is saved. An edit adds one, and only the latest revision can be published. A correction is a new publication of a new revision. The runtime role has no right to update a revision, a decision or the content of a publication.
- A campaign has one asset. An administrator's first decision about a revision is final. Another decision needs a new revision.
- A notice has one current publication. A campaign has one in each venue. A new publication ends the earlier one with the reason `replaced`, also on screens that the new list leaves out.
- `If-Match` holds the version of the notice or campaign that the person saw. Screens of another venue, and a group whose version or members differ, are refused.
- An `Idempotency-Key` belongs to one person in one organization for 24 hours. A repeated request finds the same publication and returns its current state. A failed request is not remembered. A simultaneous one waits for the first.
- One screen has at most 500 current items, the limit of a manifest. The API refuses more, because such a schedule could not be compiled.

## Outbox and compiler

- Each screen has at most one job of the kind `screen.compile`. Database triggers make it due in the transaction of the change: a publication or its end, a new device, and a change of the venue's zone, locale, hours, branding name or logo. The change and its job therefore exist together or not at all.
- The compiler locks the job, reads the schedule, reserves the generation, stores the signed manifest and sets the next due time, 12 hours later, in one transaction. A crash undoes all of it. A change that commits meanwhile waits for the lock and then makes the job due again.
- A compiler can hang. Its transaction has two seconds, and PostgreSQL ends its session 1.5 seconds later at most. The API waits four seconds for a lock, so the change is stored and not undone.
- A revocation queues no job and therefore never waits for a compiler. A manifest that is being compiled for the revoked device is not stored, or the device can no longer read it.
- In one API process an organization has three places for simultaneous writes, and a person has two. The others wait up to five seconds without a database connection. Revocations of devices have separate places: three for an organization and one for a person.
- A request waits first for a place of the person. A short transaction then confirms the access, and only then does the request wait for a place of the organization. People without access therefore never use one, and the flood of one person waits behind itself and leaves a place to the other members. The work checks the access again.
- A person also has two places for reads, so one account uses at most five of the ten connections. Several accounts that act together are not limited by this. A limit in front of the API has to stop them.
- Changes of one venue follow each other through an advisory lock, and jobs are locked in the order of the screen IDs. Two publications can therefore not block each other.
- The compiler reads everything again: approval, usage rights and intervals. It includes every publication that starts before the lease ends. Media ends with its usage rights. A logo has no end in the manifest, so it is left out once its rights end within the lease, up to 96 hours early.
- A job without a device ends at its next run. The confirmation of the next device creates it again.
- After five failed attempts the compiler logs an error and tries again every hour. A change that arrives meanwhile is compiled at once. The screen keeps its last manifest until the lease ends.

## Status

- Each target records the first generation with the publication and the one that removed it. The status follows from these two numbers and the last heartbeat of the current device, so compiling or delivering a manifest never counts as activation.
- `expired` also covers a lease that has ended (`lease_expired`) and a withdrawn publication that the screen no longer shows.
- `failed` needs an error code in a heartbeat that is newer than the manifest.
- A withdrawn or replaced publication has a second status for its removal. It is `active` once the player confirms a generation without it, and `expired` once every lease with it has ended. A revoked device can show it until then.

## Media and playback

- A device can download only the files of its latest manifest, while the lease and the usage rights last. The URL works for at most five minutes. Every refusal is the same 404.
- An editor sees a campaign, its approval and its media once it is published in an assigned venue, and the logos of assigned venues.
- Foreign keys from campaigns, manifests and venues keep an asset in use from being deleted.
- A trigger marks each playback event as `scheduled` when a manifest of that device held the revision at that time, with the two minutes of drift from [decision 0004](0004-clock-trust-and-time-zones.md). For a campaign the exact asset must appear in that generation. The earliest of its recorded rights expiry, the publication end and the lease end limits the play start before applying drift. Other events are acknowledged and kept, but must not be charged.
