---
name: orchestrate
description: Coordinate the software development team (scout, planner, tester, builder, refiner, reviewer subagents) for medium and large projects. Use when delegating or chaining work across multiple agents.
---

# Orchestrate

Dispatch work to the team with the `subagent` tool. Subagents run in isolated context windows: they don't see this conversation, so every task must be self-contained and every handoff must carry the context the next agent needs.

## Team roster

| Agent | Role | Step | Tools |
|---|---|---|---|
| `scout` | Codebase recon, compressed findings | Before planning | read-only |
| `planner` | Test-first implementation plans | After recon | read-only |
| `tester` | Writes failing tests (red) | Before implementation | read, write, edit, bash |
| `builder` | Minimal implementation to green | After red | all |
| `refiner` | Refactors under green | After green | all |
| `reviewer` | Reviews tests + code | Before merge | read-only + tests |
| `milestone-gate` | Milestone-gate review (strictest model) | At milestone gates | read-only + tests |
| `worker` | General-purpose tasks outside TDD roles (e.g. a skill's "Agent tool" steps) | As needed | all |

Each agent file's `model:` frontmatter is the source of truth for which model runs; this table deliberately omits it so the two can't drift apart. Edit an agent file's `model:` field to change one. When `model` is omitted, the agent inherits this session's model. Agents are discovered fresh on each call, so edits take effect immediately.

## Cost discipline

- Start a fresh orchestrator session for each wave. The brief and `docs/STATUS.md` carry state between sessions; a long-lived session re-sends its whole context every turn.
- Inside a wave, run only the test files a task touches (`vitest run <paths>`). Run the full unit and integration suites only at wave and milestone gates.
- Give the reviewer a commit range and the exact test commands, not an open-ended brief.
- Never blind-retry a failed or truncated (`stopReason: length`) subagent result. Read the failure, fix the cause or the task, then re-run.
- Call the `nw_quota` tool when a wave starts (the interactive equivalent for users is `/nw-quota`); if the allowance is nearly spent, move only the builder to an OpenRouter model and say why.

## Subagent tool modes

- **Single**: `{ agent, task }` — one delegated task.
- **Parallel**: `{ tasks: [...] }` — independent tasks concurrently (max 8, 4 concurrent). Use for multiple scouts or independent builder tasks.
- **Chain**: `{ chain: [...] }` — sequential steps; `{previous}` in a task text receives the prior step's final output.

## Workflows by project size

**Small** (one behavior, obvious change): skip subagents. Do it yourself with the `build` skill.

**Medium** (several behaviors, one area):
```
chain: scout → planner → tester → builder → reviewer
```
If the reviewer reports critical findings, send a `builder` follow-up task with the findings.

**Large** (subsystem, many tasks):
1. `scout` — one thorough recon.
2. `planner` — full plan with milestones.
3. Per milestone: `tester` (red) → `builder` (green) → `refiner` (refactor) → `reviewer` (gate).
4. Parallelize *independent* builder tasks within a milestone; never parallelize tasks that touch the same files.
5. Integrate: after all milestone tasks land, run the full suite and a final `reviewer` pass on the whole diff.

## Delegation rules
0. **Parallel by default.** Independent tasks always go in a single `subagent` call with a `tasks` array; never run them one after another. If the `subagent` tool is unavailable, stop and tell the user rather than doing the work serially.
0b. **Do not skip refactor.** Run `refiner` after each green milestone; skip it only if you state why there's nothing to refactor.

1. Tasks must be self-contained: include paths, commands, and any needed findings from prior steps (paste them in; subagents can't see this conversation). Every `tester` and `builder` task names the exact command that runs its tests.
1a. Keep each `tester` task to at most 3 related behaviors. Split larger red steps into parallel tester tasks on separate test files.
2. Use `{previous}` in chains to pass output forward. When a later step needs context from a *non-adjacent* step, inline that context into the task text yourself.
3. One agent, one concern. Don't ask the tester to implement or the builder to redesign.
4. Keep each task scoped so a subagent finishes with the suite green.
5. When a chain step fails, fix the cause yourself or adjust the task; don't blind-retry.
6. Verify yourself: after any delegation, run the test suite and read the key diffs. You own the result, not the subagent.

## Integration

After delegated work completes:
1. Run the full test suite.
2. Review the combined diff for seams between parallel tasks.
3. Summarize per agent: what ran, what changed, test status.
