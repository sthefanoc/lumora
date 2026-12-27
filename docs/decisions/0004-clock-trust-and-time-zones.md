# 0004 Clock trust, time zones and operating hours

**Gaps.** Trusted time is required but not defined. Ambiguous local times are rejected, but skipped times and the form of operating hours are not covered.

**Decision.**

- Time is trusted when either condition holds:
  1. The operating system reports time-service synchronization since this boot.
  2. The hardware RTC is present, does not report lost power, is within two seconds of the system clock and is not earlier than the floor.
- The floor is the latest of the software build time, the last trusted time saved on disk and the active manifest's `issuedAt`. While time is trusted, the player saves it every 60 seconds.
- Condition 2 reads the RTC device itself. The system clock alone is not enough, because the operating system can restore a plausible saved time at boot without an RTC. If the driver cannot report lost power, the other checks still apply.
- The rule runs at start, once a minute, and when the wall clock moves more than two seconds against the monotonic clock. A failed check shows the neutral slate within one second.
- After a failed check, only condition 1 restores trust during the same boot.
- The heartbeat response carries server time. A difference above 60 seconds raises an alert but never sets the clock or changes trust, so a server fault cannot blank the fleet.
- An RTC that jumped forward cannot be detected offline. It only makes content expire early.
- The API accepts instants with `Z` or a numeric offset and stores UTC. A time without an offset returns 422.
- The console converts local input using the venue zone. For a repeated local time it asks which offset applies. It rejects a local time that the zone skips.
- Changing a venue's zone does not move published instants. The console warns and lists affected notices.
- Operating hours are the string `"always"` or a non-empty array such as `[{"day": 1, "open": "08:00", "close": "22:00"}]`. `day` is the ISO weekday, 1 for Monday to 7 for Sunday. Times are `HH:MM` from `00:00` to `23:59` in the venue zone.
- An interval includes `open` and excludes `close`. If `close` is not later than `open`, it falls on the next day, so equal values mean 24 hours. Overlapping intervals merge. A day without an entry is closed, apart from an interval that continues from the previous day.
- The player converts the current instant to local weekday and time and compares those values. A repeated hour is therefore treated the same both times, and a skipped hour never occurs.
- Outside operating hours the slate is shown, even when a priority notice is eligible. The preview warns about it. Lumora is not an emergency channel.

**Consequence.** The player needs time-zone data. It ships with the software release.
