---
name: review
description: Review code and tests for correctness, security, quality, and TDD discipline. Use before merging or finishing any unit of work, whether the diff is yours or delegated.
---

# Review

Gate every unit of work through review. Review tests as rigorously as implementation.

## Procedure

1. **See the change.** `git diff` for unstaged, `git diff --staged` for staged, or the named files. Read the surrounding code, not just the diff.
2. **Run the suite.** Record the exact command and result. A failing suite is an automatic critical finding; skip the rest of the checklist and report.
3. **Check TDD discipline.**
   - Does each test specify observable behavior, or does it mirror the implementation?
   - Would each test fail if its behavior regressed?
   - Were any tests weakened, skipped, or deleted to go green? Check `git diff` for test deletions and softened assertions.
4. **Check correctness.** Logic errors, boundary conditions, null/undefined handling, error paths, resource cleanup.
5. **Check security.** Injection, secrets in code, unsafe deserialization, missing authorization, overly broad permissions.
6. **Check maintainability.** Naming, duplication, dead code, needless complexity, leaks across module boundaries.
7. **Check the plan.** If a plan existed, does the change match its scope? Unrequested additions are findings, not bonuses.

## Findings format

Report by severity, each with `file:line` and a concrete fix:

- **Critical (must fix)**: bugs, security issues, broken or missing tests for changed behavior, suite not green.
- **Warnings (should fix)**: fragile tests, missing edge cases, duplication, misleading names.
- **Suggestions (consider)**: improvements that don't block merge.

End with a verdict: approve, approve with warnings, or request changes.

## Delegated work

For medium and large projects, delegate review to the `reviewer` agent with the changed file list and how to run the suite. Send critical findings back to the `builder` agent, then re-review only the fixes.

## Reviewing your own work

The same checklist applies. Bias check: your own tests deserve the most suspicion — confirm each one actually fails when the behavior breaks.
