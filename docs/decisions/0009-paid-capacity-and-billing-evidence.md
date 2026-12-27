# 0009 Paid capacity and billing evidence

**Gaps.** "Half the media time in each scheduled hour" does not define the hour, partial hours, the effect of interruptions or how the player enforces the limit. Playback data can arrive a week late.

**Decision.**

- An hour is a UTC clock hour. Its scheduled seconds are those inside the venue's operating hours. Paid capacity is half of them, per screen.
- A reservation is plays per hour multiplied by actual clip duration, for each screen and hour. All overlapping reservations count. The booking transaction locks the screens and rejects the whole booking if any hour exceeds capacity.
- The player alternates venue content with paid clips. It does not start a paid clip that would exceed the hour's capacity or the reservation. It rebuilds its counts from the event journal after a restart. House media or branding fills gaps.
- Priority notices reduce delivery, not sold capacity. An interrupted play is reported, never charged and not made up automatically.
- Only a unique `completed` event for an approved revision, inside its reservation, is billable. A play without evidence is listed as missing and not charged.
- A statement can close seven days after its period ends, which matches the offline event queue. Later evidence becomes an adjustment on the next statement. A closed statement is immutable.
- Money is an integer in minor units with a currency. Amounts in different currencies are never added.
- Renderer completion, a powered display, a QR scan and human attention are separate facts. No report converts one into another.

**Consequence.** Delivery can fall below the reservation. The statement shows the shortfall. Compensation is a contract matter.
