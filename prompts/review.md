---
description: Review the current diff with the reviewer agent, or close a milestone with the milestone-gate agent
argument-hint: "[focus] | gate"
---

If the argument is "gate", close a milestone:

1. Use the subagent tool to run the "milestone-gate" agent. Give it:
   - the milestone commit range (for example, the commits since the previous gate),
   - the full gate commands (`corepack pnpm test`, `corepack pnpm test:integration`, `corepack pnpm e2e`) and the baseline counts to beat,
   - the milestone brief path under `docs/plans/`.
2. If it reports FAIL or critical findings, fix them (builder agent for code, direct edits for docs), then have the milestone-gate agent re-check only the fixes.
3. On PASS, append the milestone outcome notes to the brief and update `docs/STATUS.md`.

Otherwise, review the current diff:

Use the subagent tool to run the "reviewer" agent with a task that reviews the current uncommitted changes (staged and unstaged), plus the wave's commit range if the wave landed in several commits.

Ask the reviewer to run the full test suite, review the diff (including deleted or weakened tests), and report findings by severity: critical, warnings, suggestions. Focus: ${1:-correctness, test quality, security, and maintainability}.

If the reviewer reports critical findings, present them and offer to fix them with the "builder" agent.
