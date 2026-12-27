# 0013 Upload processing and digests

**Gap.** The digest sent with an upload describes the source, but the player needs the digest of the normalized file. Only the file size has a limit.

**Decision.**

- `sourceDigest` is the SHA-256 digest and `sourceLength` the byte length that the client declares. The upload URL signs both, so storage refuses other content. The worker checks them again.
- `digest` is the digest of the normalized file. Only this value appears in manifests, events and device downloads.
- The upload request also states when the usage rights end, or `null` when they have no end. A changed date needs a new upload.
- An upload URL lasts 15 minutes and accepts at most 100 MiB.
- Deduplication happens only inside one organization. The API never reveals that another organization has the same digest.
- The source is deleted when processing ends. Normalized files are never replaced.

| Limit | Value |
| --- | --- |
| Image source | 40 megapixels, 10,000 px per side, one frame |
| Video source | 3840 × 2160 or its portrait equivalent, 60 frames per second, 30 seconds |
| Processing | 10 minutes, 1 GiB of memory |

- A source above a limit is rejected, not trimmed. Audio tracks are removed.
- Parsing and conversion run in a separate unprivileged process without network access or credentials. A parent process moves files between it and storage. Reaching a limit stops the process and marks the asset `failed` with a stable code.
- The client reports a complete upload, because not every S3-compatible provider sends reliable notifications. The API confirms the length in storage and queues the inspection once.
- The process is a bubblewrap sandbox with its own namespaces. The worker does not start where the sandbox does not work. A filter limits its system calls and allows one process, so the memory limit holds for the whole sandbox. It counts private memory. A deployment also limits the control group of the worker.
- The frame rate of a source is its average.
- An organization has a configurable limit for uploads that wait, 20 by default.
- States are `uploading`, `processing`, `ready` and `failed`.
