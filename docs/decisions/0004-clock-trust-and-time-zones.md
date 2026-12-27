# 0004 Clock trust, time zones and operating hours

**Gaps.** Trusted time is required but not defined. Ambiguous local times are rejected, but skipped times and the form of operating hours are not covered.

**Decision.**

- Time is trusted when either condition holds:
  1. The operating system reports time-service synchronization since this boot. Losing the network later does not end this.
  2. The hardware RTC is present, does not report lost power, is no more than 120 seconds before the last trusted time and differs from the system clock by at most 120 seconds.
- The last trusted time is the latest of the software build time, the active manifest's `issuedAt` and the time the player saves every 60 seconds while time is trusted. Synchronization replaces the saved value, also with an earlier one.
- The 120 seconds are the drift budget. They cover a full 96-hour lease at a relative drift of about 340 ppm, far above the few tens of ppm expected from the lab hardware.
- The image sets the system clock from the RTC before the agent starts. Condition 2 still reads the RTC device itself, because the operating system can restore a plausible saved time without an RTC. If the driver cannot report lost power, the other checks still apply.
- The rule runs when the agent starts. While the agent runs, slow drift never ends trust. Only a jump does: the player compares the wall clock with the monotonic clock every second, and runs the rule again if they moved apart by more than two seconds since the previous comparison.
- A failed rule shows the neutral slate within one second. The rule then runs again once a minute until it passes.
- The schedule clock never runs backwards after a reboot. If the RTC is behind the last trusted time but within the budget, scheduling starts from the last trusted time, so an item that ended before the saved time does not return.
- A time that is implausibly far ahead needs no separate limit. It passes the lease end and shows the slate. The next synchronization corrects the saved value.
- The heartbeat response carries server time. A difference above 60 seconds raises an alert but never sets the clock or changes trust, so a server fault cannot blank the fleet.
- Limits of one second in the test sheet are measured against the player's clock. Its offset from true time is recorded beside the result, because offline drift is a hardware property.
- Automated tests boot offline, then run 72 simulated hours with drift of +300 and −300 ppm and several reboots. Playback must continue throughout. Other tests cover a missing RTC with a plausible system time, a reset RTC and a sudden jump.
- The API accepts instants with `Z` or a numeric offset and stores UTC. A time without an offset returns 422.
- The console converts local input using the venue zone. For a repeated local time it asks which offset applies. It rejects a local time that the zone skips.
- Changing a venue's zone does not move published instants. The console warns and lists affected notices.
- Operating hours are the string `"always"` or a non-empty array such as `[{"day": 1, "open": "08:00", "close": "22:00"}]`. `day` is the ISO weekday, 1 for Monday to 7 for Sunday. Times are `HH:MM` from `00:00` to `23:59` in the venue zone.
- An interval includes `open` and excludes `close`. If `close` is not later than `open`, it falls on the next day, so equal values mean 24 hours. Overlapping intervals merge. A day without an entry is closed, apart from an interval that continues from the previous day.
- The player converts the current instant to local weekday and time and compares those values. A repeated hour is therefore treated the same both times, and a skipped hour never occurs.
- Outside operating hours the slate is shown, even when a priority notice is eligible. The preview warns about it. Lumora is not an emergency channel.

**Consequence.** The player needs time-zone data. It ships with the software release.
