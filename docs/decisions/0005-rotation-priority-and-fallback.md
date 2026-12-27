# 0005 Rotation, priority and fallback order

**Gaps.** Regular notices rotate every 10 seconds, but the starting point is not defined, so a preview could differ from the player. The boundary between branding and the neutral slate is also unclear.

**Decision.**

- Eligible regular notices are ordered by publication time, oldest first, then by ascending ID. The visible one is `floor(UTC seconds / 10) mod count`. Preview and player therefore agree and a restart does not change the result.
- A republished correction takes the time of its new publication. A renewal keeps the original time. Manifest items must carry `publishedAt`.
- Notice `priority` is `normal` or `priority`. No other value exists in schema 1.
- Among overlapping priority notices only one appears: the newest publication, then the lowest ID. The others appear if they are still eligible when it ends.
- Media plays in sequence by position, then ID. After an interruption or restart, playback continues with the next eligible item, not the interrupted one. Preview starts the media sequence from its first item and labels its position illustrative.
- A new generation does not interrupt a playing clip unless it removes or expires that clip, or makes a priority notice eligible. A new `revisionId` of the item counts as a removal, even with the same file, because one play must not span two revisions. A renewal keeps the revision and does not interrupt.
- Venue branding fills an empty notice or media region under a valid lease. The neutral slate replaces the whole screen when time is untrusted, the lease has expired, no valid set exists or the venue is closed.
- Text limits count Unicode code points after NFC normalization. [Decision 0012](0012-manifest-format-and-signing-keys.md#markup-in-notices) defines rejected markup. All text is rendered as plain text.
