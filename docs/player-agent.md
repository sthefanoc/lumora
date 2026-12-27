# Player agent

`apps/agent` runs on each player. It stores signed schedules and their media, decides what the screen shows and serves the [renderer](player-loopback.md) on the same device. It needs no network. Task M2-05 adds pairing, polling and uploads.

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
- `buildTime` and `manifestKeys` belong to the software release. The key above is an example. The key of the contract fixtures is for tests only.
- The address is always `127.0.0.1`. Clocks, disk and schedule cannot be configured. Tests replace them in code, and a test checks that production code never imports test code or reads environment variables.

## Activation

1. Take the import lock. A second import gets `busy`. The lock ends with its process.
2. Verify the size, header, signature, schema and binding.
3. Check the lease against trusted time. Without trusted time the answer is `clock-untrusted`, and the caller can try again later.
4. Record the generation as the highest accepted one. From here an older generation is refused, even if this one never activates. The same generation needs identical bytes.
5. Empty the staging directory. Keep 20% of the disk free and evict media that neither the new, active nor previous set uses, only as needed.
6. For each missing file: write it to staging, verify length and digest, flush it, rename it into the cache and flush the directory.
7. Commit the new active set, and the replaced one as the previous set, in one SQLite transaction.

An error or a crash before the last commit leaves the active set in place. The reason stays in the database for the heartbeat until an activation succeeds.

The agent verifies the signature of a stored set at every start. It checks that all files exist with the right length before it uses the set, and compares each digest before it first serves a file and in the background for the rest. A damaged active set is replaced by the previous one while that one's lease lasts, then by the slate.

If the database itself is damaged, the agent shows only the slate and logs `storage-failed`. It does not create a new one, because the highest accepted generation would be lost. Support must provision the player again.

## Time

[Decision 0004](decisions/0004-clock-trust-and-time-zones.md) defines the rule. On Linux the agent reads:

| Input | Source |
| --- | --- |
| Synchronization since boot | Modification time of `/run/systemd/timesync/synchronized`, which systemd-timesyncd touches at every synchronization. Another time service needs a change here. |
| Hardware clock | `/sys/class/rtc/rtc0/since_epoch`. A failed read, which some drivers use to report lost power, counts as no clock. |
| Boot | `/proc/sys/kernel/random/boot_id` |

- The schedule follows the monotonic clock from the moment time was trusted. A wall clock that jumps cannot move it.
- After a jump the earlier synchronization no longer counts, also after a restart of the agent. A newer one, or the hardware clock, restores trust. A new synchronization is noticed within a second and does not wait for the retry each minute.
- When the hardware clock restores trust, the schedule continues from the last trusted time or later, so ended content cannot return.

## Playback events

- Each play is one event with event ID, binding, revision, start, played time and outcome. It is stored when the play opens, so a crash leaves an interrupted play and not a gap.
- Events stay until they are acknowledged, for at most seven days and 604,800 events. What is dropped or cannot be written is counted, with the time range it covers. A count above zero means that reporting is incomplete.
- Media that failed is left out for one minute. Otherwise a playlist without a working file would fail many times a second.
- The 35-day progress journal of [decision 0010](decisions/0010-availability-evidence-and-retention.md) belongs to task M3-02 and does not exist yet.

## SQLite binding

The agent uses `node:sqlite`, which is part of Node.js 22. It needs no compiled add-on, so the arm64 image has no build step, downloaded binary or install script for it, and its version is fixed by `.node-version`.

Node.js 22 still marks the module as experimental, and its interface may change. The risk is small here: the Node.js version is pinned, only a few basic calls are used, and all of them are in `store.ts` apart from the import lock. The file format is ordinary SQLite. If the module becomes unsuitable, `better-sqlite3` has a similar synchronous interface.

The database uses write-ahead logging with `synchronous = FULL`, so every commit is flushed.

## Tests

`pnpm test` covers this package. The crash test starts a real import, kills it with SIGKILL between every two disk and database operations, and opens the result. For each point it also simulates a power loss by undoing what was not flushed. The clock and 72-hour tests use simulated time and drift.

None of this is hardware evidence. T01–T03 on a real player remain open, including power cuts on the actual storage and the behavior of its hardware clock.
