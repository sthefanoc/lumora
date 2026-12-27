# 0011 Acceptance evidence levels

**Gap.** Some cases need target hardware, a building or elapsed time. The test sheet does not separate them from what software can prove.

**Decision.**

- The [external evidence register](../external-evidence.md) classifies each case. Simulated results are labeled `simulated` and never close a hardware or field gate.
- T01–T03 run in all four languages on the Pi. Each language needs its own ten valid and ten untrusted boots and its own 72-hour disconnection. Languages may run in parallel on identical imaged devices.
- In the T02 hardware run, only the time between hour 72 and lease expiry may be advanced with a controlled clock.
- T04, T05, T06, T08, T11 and T12 use synthetic tenants, contracts and simulated players and can close in software. The separate milestone exit conditions still apply.
- T07 closes only after the restore is measured on the deployed pilot environment and the failed update is reproduced on a Pi.

**Consequence.** Sequential T02 runs on one device take at least 12 days. Reducing the language coverage on hardware would change acceptance and needs the owner's approval.
