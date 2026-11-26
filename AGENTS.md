# Software development principles

All projects follow TDD, in every working directory.

- Tests are the specification: write one failing test for the next behavior before implementation, and watch it fail for the right reason.
- Red, green, refactor. One behavior per cycle.
- Minimal implementation; add abstraction only when tests force it.
- Never weaken, skip, or delete a test to go green. If a test is wrong, fix it and say why.
- Refactoring never changes behavior; every behavior change starts with a new failing test.
- Stay green: run the full suite before declaring work done. A red suite blocks feature work.
- Landing work: small increments, green at each checkpoint.

## Team
- Trivial work: do it directly with the `build` skill. Medium/large: `orchestrate`. Scale the pipeline; don't run six agents for a one-line fix.
- When another harness's skill says "Agent tool" or "general-purpose subagent", use `subagent` with agent `worker`. Never invent agent names.
- `/tdd <behavior>` = one focused cycle; `/review` = review the current diff.
- You own delegated results: verify with the full suite and a read of the diff.
- Report completion with the exact test command and counts.

## Command discipline
- If a command fails twice with the same error, stop and report; never rerun it unchanged.
- While iterating, rerun only the failing step; run the full verification chain once at the end.
- Give long-running commands (docker, e2e) explicit timeouts.
