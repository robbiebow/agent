---
name: refine
description: Refactor and optimize code under a green test suite. Use to improve structure, remove duplication, pay down technical debt, or optimize measured performance.
---

# Refine

Refactor in small, safe steps with the test suite as the safety net. Behavior does not change; structure improves.

## Non-negotiables

1. **Start green.** Run the full suite. If it isn't green, stop: fixing red comes first.
2. **Stay green.** One small refactor at a time; run the suite after each step.
3. **No behavior change.** If a change must alter behavior, stop and hand back to red (new failing test first). Public APIs change only via a test that specifies the new contract.

## What to refine

- **Duplication** — within a file, across files, between test setup blocks.
- **Long functions** — extract until each does one thing; guard clauses over nesting.
- **Naming** — names that say what, not how; consistent vocabulary with the domain.
- **Dead code** — unused functions, commented-out blocks, speculative parameters.
- **Boundaries** — enforce module boundaries; stop leaks of internals.
- **Complexity** — replace clever with obvious.

## Performance work

1. **Measure first.** Benchmark or profile before touching anything. State the baseline.
2. **Write a guard test** for the outcome where practical (a budget assertion, a timing bound on a representative input).
3. **Optimize** the measured hotspot, smallest change first.
4. **Measure again.** Report baseline vs. result. No improvement: revert the complexity.
5. Prefer algorithmic wins over micro-optimizations.

## Debt paydown

When refining a legacy area without tests: first pin current behavior with characterization tests (see the `test` skill), then refactor under them.

## Finishing

Report: what changed and why, suite status before and after (green both), files touched, and any debt found but deliberately left with the reason.
