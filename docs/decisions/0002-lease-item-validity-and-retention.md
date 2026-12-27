# 0002 Manifest lease, item validity and object retention

**Contradiction.** A manifest lasts 96 hours, but a notice or campaign can last weeks. Both limits are called validity.

**Decision.**

- `validUntil` is the lease: `issuedAt` plus 96 hours. It limits how long the player may trust the schedule as a whole.
- The service renews a lease as soon as 84 hours or less remain, instead of once a day. Daily renewal would leave exactly 72 hours in the worst case.
- `end` on an item is its exclusive end, reduced to its rights expiry where that is earlier. The compiler does not shorten it to the lease.
- An item can appear only while `start <= now < min(end, validUntil)`.
- The compiler includes every publishable item that overlaps the lease. Items that start after it enter through a later renewal.
- An offline player shows the neutral slate at lease expiry even when an item has time left. The console says so when an item outlasts the lease.
- A stored object is kept until 24 hours after the last lease that references it, then becomes eligible for deletion.

**Consequence.** A connected player holds at least 84 hours, less the polling delay. It can therefore run 72 hours offline even when renewal was down for almost 12 hours before the disconnection. Sites with longer gaps are not supported without a new decision.
