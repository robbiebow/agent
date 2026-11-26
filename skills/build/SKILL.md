---
name: build
description: Implement code using strict red-green-refactor TDD. Use when writing or modifying implementation code, whether directly or on behalf of a delegated task.
---

# Build

Implement one behavior at a time with the red-green-refactor cycle. Never write implementation code without a failing test that justifies it.

## The cycle

1. **Red.** Write one failing test for the next behavior. Run it and watch it fail for the right reason: the behavior is missing, not a typo or a bad fixture.
2. **Green.** Write the minimal code that makes the test pass. Simple, direct, no speculation. Run the test.
3. **Refactor.** With the suite green, remove duplication and improve names. Small moves, suite green after each.
4. **Repeat** until the behavior set is complete, then run the full suite.

## Rules

- One behavior per test, one test at a time.
- Fake it until you make it: return a constant, then generalize. Triangulate to a general solution only when a second test forces it.
- Never weaken, skip, or delete a test to make code pass. If a test is wrong, fix the test and say why.
- A green suite is the checkpoint. Commit-able state after every cycle.
- If a test fails unexpectedly later, stop adding features and fix it first.
- If the work turns out larger than the task, split it and report; don't expand scope silently.

## Before you start

- Confirm how to run the suite and the single test (discover commands, check `package.json`, CI config, or a test dir).
- Confirm the test framework and existing conventions; match them.
- If a plan exists, follow its task order.

## Finishing

The work is done when:
- Every behavior is covered by a test that failed first.
- The full suite passes.
- No debug output, commented-out code, or TODOs that hide unfinished behavior.
- Naming and structure are clean (leave larger restructuring to the `refiner` agent or `refine` skill when delegated).

Report: what was built, the final suite result (exact command and counts), files changed, and anything deferred.
