# 0001 Branches, merges and promotion

**Gap.** AGENTS.md links to this record, but the text it preserves describes another project. It reserves promotion for the owner, while an orchestrated run can receive delegated promotion authority.

**Decision.**

- Task branches start from `staging` and return to it by pull request. `production` receives one promotion pull request per milestone, from a branch cut at the validated commit. `staging` is never the head of a pull request.
- Automatic head-branch deletion was observed to be off on 2026-12-27, although AGENTS.md says it is on. The rule above holds either way. Check the setting again before relying on it.
- A merge needs a passing `check` job and an independent verdict on the exact head commit. A new commit needs a new verdict.
- Promotion authority is the owner's unless the owner delegates it for the current run. Delegation covers the decision, not the evidence. A milestone with an open gate in the [external evidence register](../external-evidence.md) is not promoted.
- Software for a later milestone may merge to `staging` while an earlier gate is open. First record an immutable candidate reference for the earlier milestone, so that later scope cannot enter its promotion.

**Consequence.** `staging` can hold several milestones of integrated software while `production` holds none.
