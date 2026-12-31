# Background worker

The worker turns uploads into files that players can show, removes files that nobody needs and compiles the schedule of each screen. This page covers the upload route, the worker's host requirements, its queue, the compiler and its limits. [Decision 0013](decisions/0013-upload-processing-and-digests.md) defines the limits. [API and database](api.md) covers the routes' general rules.

## Upload

1. The console sends the type, length and SHA-256 digest of the source file and the end of its usage rights to POST `/v1/assets`. The answer has the asset and an `upload` with `method`, `url`, `headers` and `expiresAt`.
2. The browser sends the file to that URL with exactly those headers. Storage refuses another length, digest, type, key or method, and any request after 15 minutes.
3. POST `/v1/assets/{id}/complete` starts processing. It answers 409 `upload_incomplete` while storage has no file of the announced length. Repeating it returns the current state and starts nothing.
4. GET `/v1/assets/{id}` shows `processing`, then `ready` or `failed` with a `failureCode`.

An organization can have 20 uploads waiting at the same time, so that it cannot fill the queue that all share. `PENDING_UPLOAD_LIMIT` of the API changes the number. Starting an upload counts files in processing and uploads whose URL is still valid. Completing one counts files in processing. At the limit both answer 409 `upload_limit_reached`, and the client can try again later.

Only administrators can upload. They and operators with a grant can read assets. Editors see the media of campaigns that are published in their venues, and the logos of those venues.

`publishable` is true for a ready asset whose rights have not ended. Everything that uses an asset must call `isPublishable` from `@lumora/db` at that moment, because rights can end after processing. A ready or failed asset never changes. A corrected file or date is a new asset.

| `failureCode` | Meaning |
| --- | --- |
| `source_mismatch` | Storage has no file, or one with another length or digest |
| `type_mismatch` | The content is not of the announced type |
| `malformed_media` | The file is damaged |
| `unsupported_media` | A codec other than H.264 or HEVC, high dynamic range, or no picture |
| `dimensions_out_of_range` | Above the limits, or less than 16 pixels wide or high |
| `multiple_frames` | An animated PNG |
| `frame_rate_too_high`, `duration_too_long` | Above 60 frames per second on average, or 30 seconds. A short burst can be faster. The result never exceeds 30. |
| `processing_limit_exceeded` | Processing reached its limit of time, memory or output |
| `rights_expired` | The rights ended before processing did |
| `processing_failed` | Five attempts ended without a result |
| `upload_expired` | The upload was not completed within 24 hours |

## Result

| Source | Result |
| --- | --- |
| JPEG | JPEG of at most 1920 pixels per side |
| PNG | PNG of at most 1920 pixels per side, with transparency |
| MP4 | Silent H.264 High 4.1 MP4, yuv420p, at most 1920 × 1080 or 1080 × 1920 and 30 frames per second |

The worker decodes the source and encodes a new file. Metadata, sound, captions, further tracks and appended data are lost, including a second picture behind a JPEG. Pictures are turned upright and never enlarged. Stills have a duration of 10 seconds.

Uploads are under `quarantine/{organization}/{asset}` in the bucket, results under `media/{organization}/{asset}/{digest}`. Each asset has its own file, also when another asset has the same digest. A device can still download a digest once.

## Host requirements

These apply to a deployment, to CI and to local development:

- Linux on an x86-64 processor. The system call filter has a list for this architecture only, and the worker does not start on another one.
- `/usr/bin/ffmpeg` and `/usr/bin/ffprobe` 6.1 or later, `/usr/bin/bwrap` 0.8 or later and `/usr/bin/prlimit`. On Ubuntu 24.04: `sudo apt-get install ffmpeg bubblewrap`.
- Permission for bubblewrap to create user namespaces. Ubuntu 24.04 restricts them, so install the AppArmor profile, which allows them for `/usr/bin/bwrap`:

```sh
sudo install -m 644 deploy/worker/bwrap.apparmor /etc/apparmor.d/lumora-bwrap
sudo apparmor_parser --replace /etc/apparmor.d/lumora-bwrap
```

Any local program can start another one through bubblewrap. On a host with this profile, the restriction therefore no longer stops a local attacker. Give the worker its own host or virtual machine, without other untrusted programs.

- A user other than root. The worker refuses root outside development.
- Outside development, a limit for memory and one for processes on the control group of each worker, with cgroup v2. The worker reads `memory.max` and `pids.max` when it starts and ends with an error when one is missing. It does not judge the values.
- A temporary directory with at least 1 GiB free.

| Deployment | Limits for one worker process |
| --- | --- |
| systemd | `MemoryMax=3G`, `TasksMax=256` and `OOMPolicy=continue`, so that the end of a media tool does not stop the service |
| Container | `--memory=3g --pids-limit=256`, or the same settings of the orchestrator |

These values are calculated from the limits below and have not been measured in a deployment. Container runtimes often forbid user namespaces, so test the image with its final security profile.

Do not turn off the restriction of user namespaces for the whole system. The worker tries the sandbox when it starts and ends with an error when it does not work. There is no way to process media without it, in any environment. On another operating system, run the worker and its tests in a Linux virtual machine.

## Isolation

Uploads are hostile input. The worker itself reads only their first bytes and their digest. `ffprobe` and `ffmpeg` run without a shell in a bubblewrap sandbox:

- New user, network, process, mount and other namespaces, with no network, no capabilities and an unprivileged user.
- No environment variables, so no credentials. Only system libraries, the source as a read-only file and one output file are visible.
- A system call filter that allows only the calls the tools need. Sockets of every family, new processes, files in memory, kernel keyrings, `io_uring` and `userfaultfd` are refused. `apps/worker/src/seccomp.ts` has the list.
- 110 MiB of output and 10 minutes for all steps. The kernel ends the tools when the worker ends.
- A fixed demuxer for the announced type and only the decoders it needs. The `file` protocol is the only one, so playlists and references inside a file lead nowhere.

Memory and processes are limited twice:

| Limit | Set by | Holds for |
| --- | --- | --- |
| 1 GiB of private memory, 2 GiB of address space | Worker, in every environment | The whole sandbox, because the filter allows a single process with threads |
| 64 threads | Worker | All sandboxes of the user. It has no effect when the worker runs as root, which only development allows. |
| `memory.max`, `pids.max` | Deployment. The worker checks that they exist. | The worker and its sandboxes together, also for memory of the kernel |

After an update of ffmpeg or the C library, run the worker's tests on the new version. A tool that needs another system call fails with `Operation not permitted`.

Each job has a private temporary directory that is deleted when the job ends. A start removes directories older than one hour, which a crash can leave behind.

## Queue

Jobs are rows in PostgreSQL. `app.claim_job` leases one due job for two minutes, and the worker renews the lease every 30 seconds. The worker's role sees no organization until it has claimed a job. Inside `withJob`, the database derives the organization from the lease in every statement and locks the job. A worker that has lost its lease can therefore store nothing. Any number of workers can run at the same time.

- A failed attempt is repeated after 30 seconds, then after twice as long each time. A change since the claim is worked on at once. A crash counts as an attempt once the lease has ended. After five attempts the job is given up.
- SIGTERM stops the current conversion and returns the job without counting the attempt.
- A clean-up job runs 24 hours after the start of each upload. It ends uploads that nobody completed and deletes the source and all files that the asset does not refer to. It never deletes the file of a ready asset.
- A `screen.compile` job belongs to one screen and stays as long as the screen has a device.

To add a kind of job, extend `JobKind` in `packages/db/src/jobs.ts`, write a `Handler` and add it to `apps/worker/src/main.ts`.

## Compiler

The compiler in `apps/worker/src/compiler` turns the current publications of a screen into the next signed manifest. [Decision 0015](decisions/0015-publishing-and-compilation.md) explains the steps and what makes a compilation due.

- A change is compiled within about a second. Without a change, a job renews the lease of 96 hours every 12 hours.
- Signing happens inside the transaction, which has two seconds. A key service must answer well within that time.
- PostgreSQL ends the session of a worker that hangs in a transaction after 1.5 seconds more. Until then publications and device replacements for that screen wait. The revocation of a device never waits.
- Watch the log for `job_given_up` with the kind `screen.compile`. The screen then keeps its last manifest, and shows the neutral slate when that lease ends.

The [manifest keys](decisions/0012-manifest-format-and-signing-keys.md#keys) of an environment belong in its managed secret storage. Create one with `openssl genpkey -algorithm ed25519 -out manifest.pem` and give the worker the path of the file. Only the user of the worker may read it. To rotate, change both variables and restart the worker. `pnpm dev:up` creates a key for development.

## Configuration

| Variable | Value |
| --- | --- |
| `LUMORA_ENV` | `development`, `staging` or `production` |
| `DATABASE_URL` | PostgreSQL URL of a login role that is a member of `lumora_worker` and not of `lumora_api` |
| `MANIFEST_KEY_ID` | The `kid` under which players have pinned the public key |
| `MANIFEST_SIGNING_KEY_FILE` | Path of the private Ed25519 key in PEM form (PKCS #8) |
| `STORAGE_*` | The [storage variables](api.md#configuration) of the API |

`pnpm --filter @lumora/worker build` writes `apps/worker/dist/main.js`. The log is JSON on standard output. It has identifiers, codes and durations, but no file content, URLs or output of the media tools.

Give the API and the worker separate storage credentials where the provider allows it. The API needs to read and write objects under `quarantine/` and to read those under `media/`, because it signs the download URLs. The worker needs to read, write and delete objects and list the bucket. The bucket stays private and needs a CORS rule that lets the console's origin send PUT requests with `Content-Type` and `x-amz-checksum-sha256`.
