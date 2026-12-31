# Player agent

`apps/agent` runs on each player. It stores signed schedules and their media, decides what the screen shows and serves the [renderer](player-loopback.md) on the same device. Playback needs no network. With a configured service, the agent synchronizes independently of playback.

## Commands

```sh
pnpm --filter @lumora/agent agent run --config /etc/lumora/agent.json
pnpm --filter @lumora/agent agent import --config /etc/lumora/agent.json \
  --manifest schedule.jws --media media/
```

| Command | Result |
| --- | --- |
| `run` | Serves the renderer until SIGTERM. It is ready when it logs `ready`, with or without a network. |
| `import` | Verifies and activates one manifest, also while `run` is active. The running agent shows it within a second. Exit code 0 means active and 1 means rejected, with the reason in the log. |

`import` finds media in the directory by content, so file names do not matter. Importing the active manifest again repairs damaged files.

Both commands run the TypeScript source directly and write one JSON object per line. The log holds codes, generations, digests and revision IDs, never notice text or keys.

## Configuration

```json
{
  "dataDirectory": "/var/lib/lumora",
  "rendererDirectory": "/opt/lumora/renderer",
  "port": 8080,
  "softwareVersion": "1.0.0",
  "bindingId": "ba1f68be-516c-4b9f-9de5-e6e52cc646e2",
  "buildTime": "2027-03-01T00:00:00Z",
  "manifestKeys": [
    {
      "kid": "example",
      "kty": "OKP",
      "crv": "Ed25519",
      "x": "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"
    }
  ]
}
```

- Relative directories start from the directory of the file. An unknown field is an error.
- The renderer directory is served to the page. It must not contain, or be inside, the data directory, and it must not contain the configuration.
- `buildTime` and `manifestKeys` belong to the software release. The key above is an example. The key of the contract fixtures is for tests only.
- The address is always `127.0.0.1`. Clocks, disk and schedule cannot be configured. Tests replace them in code, and a test checks that production code never imports test code or reads environment variables.

## Connected mode

Replace `bindingId` with `service` for a connected installation. The service URL is an HTTPS origin without a trailing slash or path. Only loopback development may use HTTP. The audience must match the API. The release supplies `softwareVersion` and the pinned public keys.

```json
{
  "service": { "url": "https://api.example.org", "audience": "lumora" }
}
```

Start the agent with the configuration above. A device without a pairing serves only the neutral slate. In a private terminal as the agent user, run `pnpm --filter @lumora/agent agent pair --config /etc/lumora/agent.json --code "$CODE"` using a fresh 10-minute code. The local machine must be trusted because command arguments are visible to other processes. Compare all eight fingerprint groups on the device and in the [binding list](device-api.md#pairing) before the administrator confirms it. The command `identity --config /etc/lumora/agent.json` reprints the fingerprint without revealing the key. Never clone the data directory into an image.

- `claimed` means the agent is waiting for confirmation. After one hour claim another code. The first successful token exchange records `current`. Tokens stay in memory.
- Polling uses an ETag every 25–35 seconds. Failures back off with jitter up to five minutes. A new default route wakes the loops within one second. A service outage that leaves the route intact recovers on the next retry, and the first task that succeeds wakes the others. A `Retry-After` of the service is always respected, up to five minutes.
- A partial download stays under `downloads/`. Every new contact requests a fresh URL. A strong ETag allows a Range request with If-Range. The player discards an inconsistent partial response and accepts a complete replacement only after verification. No bearer token goes to storage.
- A heartbeat every minute reports the active, staged and highest accepted generations and outstanding gaps. A player selection also requests a heartbeat. Only an activation reported by the device confirms the generation. The API can report missing evidence after a crash even when the number of lost events is unknown.
- The agent uploads the oldest events first, up to 100 per request. It retries missing acknowledgments and counts rejected events as lost. A temporary authentication failure keeps playback intact. A signed challenge refused with `binding_revoked` switches to the slate and removes everything.
- A revocation first removes the identity with its key, then schedules, media and queued events. Without an identity the agent shows only the slate and removes any content that it finds, so a kill or a power cut in between cannot bring content back. No step needs free space. If the disk is **read-only**, nothing can be removed. The agent then shows the slate and tries again every second, but after a restart without a network it plays until the end of the lease. Destroy or erase such a device.
- A request may take 60 seconds with its whole answer, and one for a manifest three minutes, enough for the largest one at 70 kbit/s. A media download has no total limit, but every minute must bring at least 64 KiB. Any request ends after 20 seconds without data. Received parts stay, so an ended download continues later.
- A disconnected player cannot receive a withdrawal or revocation. It may continue to display content until its local end, the end of the lease (up to 96 hours), or reconnection, whichever stops playback first. Revoke a lost device immediately and record the exposure window. For replacement, check the last contact and wait for zero queued events if possible. Unsent events on a revoked device are lost.

- With 20% of the disk or less left, downloads pause with `insufficient-storage`. The active set stays, and the agent tries again at least every five minutes.
- If the storage needs support, as with `history-lost`, the agent still sends heartbeats with that code and still learns about a revocation. A revocation then clears the data directory, so the device can be paired again.

The log names what fails: `sync-failed` has the `task` (`poll`, `download`, `heartbeat` or `events`) and a stable `code`, and `sync-restored` follows. It never contains tokens, addresses or content.

### Tests

`pnpm exec vitest run tests/sync` runs **T05** and **T06** with the agent, the real API, compiler, PostgreSQL and storage. It needs `pnpm dev:up` and takes about four minutes. A fault proxy stands for the network: it cuts contacts after 3 MB of a 20 MB file, changes bytes, loses answers and answers in place of the service. The network, the clocks and the size of the disk are **simulated**. One test also kills the agent while the real page plays in Chromium, and compares what the page reported with the stored events and gaps. This is no evidence for a Raspberry Pi or a cabin.

`pnpm exec vitest run apps/agent/src/sync` covers the parts without a service, such as backoff and `Retry-After`.

## Activation

1. Take the import lock. A second import gets `busy`. The lock ends with its process, and a damaged lock file is repaired.
2. Verify the size, header, signature, schema and binding. The number and size of the parts are checked before anything is decoded, because decoding holds up the display states.
3. Check the lease against trusted time. Without trusted time the answer is `clock-untrusted`, and the caller can try again later.
4. Record the generation as the highest accepted one. From here an older generation is refused, even if this one never activates. The same generation needs identical bytes.
5. Empty the staging directory. Keep 20% of the disk free and evict media that neither the new, active nor previous set uses, only as needed.
6. For each missing file: write it to staging, verify length and digest, flush it, rename it into the cache and flush the directory.
7. Commit the new active set, and the replaced one as the previous set, in one SQLite transaction.

An error or a crash before the last commit leaves the active set in place. The reason stays in the database for the heartbeat until an activation succeeds. `busy` is not recorded, because the other import reports its own result.

The agent verifies the signature of a stored set at every start. It checks that all files exist with the right length before it uses the set, and compares each digest before it first serves a file and in the background for the rest. A file is read once in each run, so later damage of the same length is found at the next start. A damaged active set is replaced by the previous one while that one's lease lasts, then by the slate.

## Storage failures

Playback depends on reading the active set, not on writing. The log and the database record each failure with one of these codes:

| Code | Meaning | Agent |
| --- | --- | --- |
| `insufficient-storage` | The disk is full or the media does not fit beside the reserve | Keeps playing |
| `storage-busy` | Another process holds the database | Keeps playing |
| `storage-unavailable` | The disk is read-only or reports errors | Keeps playing |
| `storage-damaged` | The file is not an intact database | Slate |
| `storage-unsupported` | Another release wrote the database, and this one cannot read it | Slate |
| `history-lost` | The database of a provisioned player is missing or empty, or holds no accepted generation although media was imported | Slate |

- **The first three** can pass. Outcomes, problems and the trusted time wait in memory and are written when the disk accepts them. If the agent cannot open the database at all when it starts, it shows the slate and tries again every second. On a full or read-only disk it can usually still read the stored set. An import can get `storage-busy` in that time.
- **The last three** need support, because the highest accepted generation is lost or cannot be read. Remove the data directory and provision the player again. The agent never does this by itself.

The file `provisioned` in the data directory tells an empty database from a new player. Damage that SQLite itself undoes, by returning to an earlier commit, is not detected. The 96-hour lease limits what an older manifest can show then.

## Time

[Decision 0004](decisions/0004-clock-trust-and-time-zones.md) defines the rule. On Linux the agent reads:

| Input | Source |
| --- | --- |
| Synchronization since boot | Modification time of `/run/systemd/timesync/synchronized`, which systemd-timesyncd touches at every synchronization. Another time service needs a change here. |
| Hardware clock | `/sys/class/rtc/rtc0/since_epoch`. Any failed read counts as no clock and is logged. Some drivers report lost power this way. |
| Boot | `/proc/sys/kernel/random/boot_id` |

- The schedule follows the monotonic clock from the moment time was trusted. A wall clock that jumps cannot move it.
- After a jump the earlier synchronization no longer counts, also after a restart of the agent. A newer one, or the hardware clock, restores trust. A new synchronization is noticed within a second and does not wait for the retry each minute.
- When the hardware clock restores trust, the schedule continues from the last trusted time or later, so ended content cannot return.

## Playback events

- Each play is one event with event ID, binding, revision, start, played time and outcome. It is stored when the play opens, so a crash leaves an interrupted play and not a gap.
- Events stay until they are acknowledged, for at most seven days and 604,800 events. What is dropped is counted, with the time range it covers. A count above zero means that reporting is incomplete.
- Outcomes that cannot be written wait in memory, at most 10,000. Beyond that the oldest count as lost. If the agent stops first, the waiting ones are lost: a normal stop logs `events-lost` with their number, but a crash or power cut cannot count them.
- A **gap** is a time range in which plays may be missing. Each run compares its first trusted time with the last time that was saved. If more than 90 seconds lie between them, it records a gap, whatever happened: a crash, a power cut or a normal stop. The time is saved every minute after the journal, and at a normal stop. A disk that refuses writes also refuses the time, so a later run sees the silence.
- A full disk can lose plays in less than 90 seconds. The agent removes the file `journal-current` at the first event that cannot be written, which a full disk allows, and creates it again when everything is saved. If it is missing at the start, there is a gap after any silence.
- A gap is recorded and logged as `reporting-incomplete` as soon as the disk accepts writes and time is trusted. Where there is a loss count or a gap, reporting is incomplete. Without either it is complete, except for the losses below.
- Each gap has a reason if one is known: `write-failed`, `stopped` or `no-saved-time`. The reason does not prove that nothing is missing. After `stopped`, a later run may have played without leaving a trace. `no-saved-time` is the time before the first run of a new player, so every player has one gap from the start.
- In the same boot the monotonic clock measures the silence, so a corrected clock does not matter. After a reboot the range starts two minutes before the saved time, the error that clock trust accepts. The start is unknown (`null`) if the new time is not later than the saved one.
- At most 100 gaps are kept. Beyond that the two oldest become one range that covers both.
- Some losses leave no gap. The figures were [measured on Linux](https://github.com/sthefanoc/lumora/pull/38#issuecomment-8119152776), not on a player:
  - **Read-only or failing disk and a quick restart** — Such a disk also refuses to remove the file. In the same boot, a loss of up to 90 seconds is not noticed. After a reboot it is up to about **210 seconds**, because the hardware clock may be 120 seconds behind and is still trusted. Every further fault with a quick restart can lose as much again.
  - **Read-only or failing disk, wrong hardware clock and a reboot** — If the clock is behind or stopped during the outage, the unnoticed loss has **no limit**, also after a later synchronization. In the test 6 hours were lost without a gap. If the clock was ahead and was corrected during the outage, the visible silence is shorter by the correction. On a full disk there is a gap, but its range can be wrong.
  - **Kill in the instant between the failed write and the removal of the file** — At most two events are lost, on any disk, if the agent starts again within 90 seconds.
- No gap therefore does not prove complete reporting on a player with a faulty disk and a faulty clock. [`lumora-health`](player-operations.md#check-the-clock-and-the-storage) finds both faults on the device.
- A `completed` outcome must report the full duration, and that time must have passed. Otherwise the agent answers 400 and records `interrupted`.
- Media that failed is left out for one minute. Otherwise a playlist without a working file would fail many times a second.
- The 35-day progress journal of [decision 0010](decisions/0010-availability-evidence-and-retention.md) belongs to task M3-02 and does not exist yet.

## SQLite binding

The agent uses `node:sqlite`, which is part of Node.js 22. It needs no compiled add-on, so the arm64 image has no build step, downloaded binary or install script for it, and its version is fixed by `.node-version`.

Node.js 22 still marks the module as experimental, and its interface may change. The risk is small here: the Node.js version is pinned, only a few basic calls are used, and all of them are in `store.ts` apart from the import lock. The file format is ordinary SQLite. If the module becomes unsuitable, `better-sqlite3` has a similar synchronous interface.

The database uses write-ahead logging with `synchronous = FULL`, so every commit is flushed.

## Tests

`pnpm test` covers this package. The crash test starts a real import, kills it with SIGKILL between every two disk and database operations, and opens the result. For each point it also simulates a power loss by undoing what was not flushed. The clock and 72-hour tests use simulated time and drift.

None of this is hardware evidence. T01–T03 on a real player remain open, including power cuts on the actual storage and the behavior of its hardware clock.
