# 0010 Availability evidence and retention periods

**Contradiction.** Diagnostics are kept for 30 days, but T10 reviews a full 30 days. Raw playback is deleted after 90 days, but statements must remain explainable. Backups still hold data deleted from the live system.

**Decision.**

- The player records frame progress in its local journal and uploads compact intervals. It keeps them for 35 days, separate from the seven-day playback event queue.
- Availability is confirmed eligible progress divided by scheduled seconds, per screen. Closed hours are not scheduled. Unknown time and unintended fallback count as unavailable. A forced slate after an expired lease or untrusted clock is unintended fallback.
- Daily availability totals per screen contain no personal data and are kept for 12 months.
- A closed statement stores the counts and evidence digest it relied on. A dispute that needs raw events must be raised within 90 days.
- Deletion removes live data immediately. Backups expire after 30 days. The restore procedure applies recorded deletions again.
- Retention periods are configuration. The values are proposals until the legal review in the [external evidence register](../external-evidence.md) is complete.
