---
name: test
description: Write high-quality failing tests that specify behavior. Use before implementing (the red step), when adding coverage for existing behavior, or when evaluating or repairing a test suite.
---

# Test

Tests are the specification. Write them to fail for the right reason, and make each one earn its place.

## Writing the red test

1. State the behavior as a sentence; the test name is that sentence.
2. Arrange-Act-Assert, one behavior per test.
3. Run it. Confirm it fails because the behavior is missing — not a syntax error, missing import, or wrong fixture. A test that fails for the wrong reason is worth nothing.
4. If it unexpectedly passes, the behavior exists: report it and adjust the plan.

## What to cover

For each behavior:
- Happy path: the normal case.
- Boundaries: empty, zero, one, many, max, off-by-one.
- Errors: invalid input, failure paths, timeouts, and that errors are the *right* errors.
- Concurrency and state transitions, where applicable.

Use the test pyramid: many fast unit tests, fewer integration tests, minimal end-to-end tests. Push tests as close to the behavior as possible.

## Test quality

- **Deterministic**: no reliance on ordering, wall clock, network, or randomness. Seed what you can't control.
- **Isolated**: each test sets up its own state; no shared mutable fixtures.
- **Meaningful**: would this test fail if the behavior regressed? A test that can't fail doesn't specify anything.
- **Readable**: names state the expectation; the test reads like a specification.
- **Fast**: a slow suite gets skipped. Keep unit tests milliseconds-fast.

## Test doubles

- Don't mock what you don't own; wrap it and mock the wrapper.
- Prefer the real dependency when it's fast and deterministic.
- Verify interactions sparingly; prefer asserting on state and output.

## Repairing a suite

- Flaky test: make it deterministic or delete it with justification. Never mark tests `skip` to go green.
- Untested behavior you must change: write a characterization test that pins current behavior first, then change the test to the new specification.

## Never

- Write an assertion-free test.
- Copy the implementation's structure into the test and call it verified.
- Assert on internals that make refactoring impossible.
