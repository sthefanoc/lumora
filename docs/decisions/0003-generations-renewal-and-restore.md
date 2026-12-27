# 0003 Generations, renewal, crash recovery and database restore

**Gaps.** The specification does not say whether renewal is a new generation, how a player returns to a previous set without breaking rollback protection, or what happens to counters after a restore.

**Decision.**

- Every signed manifest increments the screen's generation and changes the `ETag`, including lease renewals and feed changes. Renewal keeps publication order and item identity, so it does not restart playback or trigger downloads.
- The generation belongs to the screen and continues when hardware is replaced.
- The player rejects a generation below the highest it has accepted. It may accept the same generation again only when the payload bytes are identical, which allows repair after local damage.
- If the active set is damaged, the player may use its previous verified set while that set's own lease is valid. The highest accepted generation does not decrease.
- A restore starts with compilation and device writes paused. The restore command adds 1,000,000 to every screen's counter. This exceeds any number of generations issued in the 24-hour loss window.
- Heartbeats carry the highest accepted generation. If it exceeds the server's counter, the server raises an alert and the operator runs the same step for that screen. The server never adopts a number from a device automatically.
- Every audited action is also written, without content, to the application log outside the database. Before reopening writes, the operator uses that log to repeat revocations, withdrawals, membership removals and deletions from the lost window.
- Players delete acknowledged events, so events acknowledged in the lost window cannot be recovered. The restore command marks playback reporting incomplete for every screen from the last recovered commit until writes reopen. Missing plays are not charged.
- T07 includes a player that accepted a generation issued after the backup. It must accept the first generation compiled after the restore.

**Consequence.** Restored counters cannot fall behind players. The review is mandatory because a restore could otherwise bring back a withdrawn notice or a revoked device. A device paired in the lost window must be paired again and keeps its content until its lease ends.
