---
name: parallelize-plan
description: Breaks down a coding plan into discrete, dependency-ordered waves of parallel subagent tasks for the TDD team. Use when the user has a plan and wants to parallelize it across subagents.
---

# Parallelize Plan

Break a plan into waves of independent tasks and run each wave in parallel with the `subagent` tool. The team roster, agent roles, and models live in the `orchestrate` skill and the agent files; this skill only covers decomposition.

## When to use

- The user has a plan (plan mode, a TODO list, a brief) and wants it parallelized.
- The user says "break this down for agents", "swarm this", "parallelize this", or "parallelize this plan".
- Skip it for small work. One behavior in one area is a `chain`, not a parallel plan.

## Agent assignment

| Task type | Agent | Constraint |
|---|---|---|
| Recon of unfamiliar code | `scout` | read-only |
| Failing tests for a behavior (red) | `tester` | test files only |
| Minimal implementation (green) | `builder` | only after its red tests exist |
| Refactor under green | `refiner` | behavior unchanged |
| Review, lint, security audit | `reviewer` | read-only |

TDD ordering is mandatory: a `builder` task always depends on the `tester` task that wrote its failing tests.

## How to decompose

1. **Analyze.** Find the files involved, the behaviors to add, and which steps need earlier outputs.
2. **Group into waves.** Wave 1 has no dependencies. Wave N needs outputs from earlier waves only. Tasks within a wave are independent.
3. **Define each task:** agent, self-contained instructions (paths, commands, behaviors, test command), files touched, dependencies.
4. **Size tasks.** One deliverable, at most 3-5 related files, finishable in one subagent session.
5. **Never put two writing tasks on the same file in the same wave.**

## Output format

```
## Parallel Plan

**Goal**: <one line>
**Tasks**: <N> · **Waves**: <M>

### Wave 1 (parallel)
1. [agent:tester] **<title>**
   - Task: <self-contained instructions>
   - Files: <paths>

2. [agent:scout] **<title>**
   - Task: ...
   - Files: ...

### Wave 2 (depends on 1)
3. [agent:builder] **<title>**
   - Task: ... — make the failing tests from task 1 pass
   - Files: ...
```

## Execute

Ask: "Execute this decomposition? Waves run in order; tasks in a wave run in parallel."

On confirmation, run each wave as one parallel `subagent` call (max 8 tasks, 4 concurrent). Agents may be mixed within a wave:

```
subagent({
  tasks: [
    { agent: "tester", task: "Write failing tests for <behavior> in <test file>. Run <command>; they must fail because the behavior is missing." },
    { agent: "scout", task: "Map callers of <function> in <dir>. Report paths and line numbers." }
  ]
})
```

Between waves:
1. Read every result. If a task failed or was truncated, fix the cause or the task; never blind-retry.
2. Paste the findings the next wave needs into its task text. Subagents can't see this conversation.
3. After the last wave, run the full suite, review the combined diff for seams between parallel tasks, and finish with a `reviewer` pass.

## Common shapes

- **Feature:** `tester` ×N → `builder` ×N → `refiner` → `reviewer`
- **Bug fix:** `scout` → `tester` (reproducing test) → `builder` → `reviewer`
- **Audit:** `reviewer` ×N on separate directories, in one wave

## Anti-patterns

- ❌ A `builder` task without failing tests from an earlier wave
- ❌ Two writing tasks on the same file in one wave
- ❌ Vague tasks like "handle auth": name the file, function, behavior, and test command
- ❌ One "do everything" task, or every task depending on every earlier task
