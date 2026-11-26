# Plan Mode Extension

A structured two-phase workflow for coding tasks in pi:

1. **Planning** — Read-only exploration; the agent analyzes code, asks clarifying questions if needed, then creates a numbered plan
2. **Execution** — Full tool access; the agent works through the plan step-by-step

## Commands & Shortcuts

| Trigger | Action |
|---------|--------|
| `/plan` | Toggle plan mode (off → planning → executing → off) |
| `/todos` | Show session plan steps, or the repository checklist when no session plan exists |
| `/decompose` | Decompose the current plan using parallelize-plan skill |
| `Ctrl+Alt+P` | Quick-toggle plan mode |
| `--plan` | Start pi in planning mode |

## How It Works

### Planning Phase

When plan mode is active only read-only tools are available (`read`, `bash`, `grep`, `find`, `ls`). Bash commands are restricted to an allowlist of safe read-only commands.

#### Clarifying Questions

The agent **stops and waits** when it needs more information. If the agent detects ambiguities, missing context, or unclear requirements, it will present clarifying questions. The UI shows:

```
📋 plan — waiting for answers
```

The agent won't create a plan until you've answered these questions. This ensures the plan is accurate and complete before execution.

#### Creating a Plan

Once the agent has all necessary information, it creates a numbered plan under a `Plan:` header:

```
Plan:
1. Read the existing auth module
2. Identify the bug in token validation
3. ...
```

After the plan is created, you're prompted to **approve** it:

- **✅ Execute the plan** — Start execution phase with full tool access
- **🎯 Decompose for parallel agents** — Hand off to the parallelize-plan skill for parallel execution
- **📝 Refine the plan** — Provide feedback, agent will revise
- **❌ Stay in planning mode** — Keep read-only access, no action

### Execution Phase

Full tool access is restored (`edit`, `write`, etc.). The agent executes steps in order and marks them complete with `[DONE:n]` tags. A progress widget above the editor tracks completion:

```
── Progress: 2/5 ──
☑ Read the existing auth module
☑ Identify the bug in token validation
▸ Fix the token expiry check
☐ Add tests for the fix
☐ Update documentation
```

When all steps are complete, plan mode turns off automatically.

### Parallel decomposition

At any point after creating a plan (or during execution), you can use the **parallelize-plan** skill to break the plan into parallel subagent tasks:

```
🎯 Decompose for parallel agents
```

This delegates the work to the TDD subagent team (`scout`, `tester`, `builder`, `refiner`, `reviewer`) via the `subagent` tool, in parallel waves. The decomposition happens automatically based on your plan steps.

### /decompose Command

The `/decompose` command can be run at any time when you have an active plan:

- **In planning phase**: Decomposes the full plan for parallel execution without entering execution phase
- **In execution phase**: Confirms then decomposes remaining incomplete steps
- **When no plan exists**: Shows a helpful warning

This is useful when you realize a plan would benefit from parallel execution after already creating it.

### Bash Allowlist (Planning Phase)

**Allowed:** `cat`, `ls`, `grep`, `find`, `git status/log/diff`, `npm list`, `curl`, `rg`, `jq`, etc.

**Blocked:** `rm`, `mv`, `cp`, `git add/commit/push`, `npm install`, `sudo`, editors (`vim`, `code`, etc.)

## Repository plan fallback

When the current session has no plan-mode steps, `/todos` reads `docs/plans/current.md` relative to the project cwd. Put Markdown checklist items in that file to expose repository status without activating plan mode:

```markdown
Plan:
- [x] Completed milestone
- [ ] Remaining milestone
```

Session steps always take precedence. The repository fallback is read-only: update the Markdown checkboxes to change the displayed status. Projects without this file retain the original no-plan message.

## Session Persistence

Plan state (phase + steps) is persisted in the session. If you `/resume` or restart pi, the extension restores your plan and re-scans messages for `[DONE:n]` markers to rebuild completion state.

## Installation

Copy into `~/.pi/agent/extensions/plan-mode/` or install as a pi package.
