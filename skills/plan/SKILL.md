---
name: plan
description: Plan a feature, refactor, or project before building. Use when starting new work that needs requirements, scope, architecture, or a task breakdown, especially before delegating to team agents.
---

# Plan

Turn a request into a test-first implementation plan. Scale effort to project size: a small change needs a lightweight plan; a large project needs milestones.

## Workflow

1. **Clarify requirements.** Restate the goal. List acceptance criteria as observable behavior. Ask the user when a requirement is ambiguous; do not guess on scope.
2. **Explore the codebase.** For unfamiliar or non-trivial code, delegate recon to the `scout` agent. For small changes in known files, look directly.
3. **Define scope.** Explicit in-scope and out-of-scope lists. Cut scope aggressively for a first milestone.
4. **Design.** Choose the simplest design that satisfies the acceptance criteria. Note the modules, interfaces, and data flow. For large projects, record alternatives rejected and why.
5. **Define the test strategy.** Framework, test levels (unit/integration/e2e), what each acceptance criterion looks like as a test, and edge cases that must be covered.
6. **Break into TDD tasks.** Each task is one behavior: the failing test that specifies it, then the minimal implementation that makes it pass. Order tasks so foundational behavior comes first and each task leaves the suite green.
7. **Identify risks.** Integration points, migrations, performance, security, and areas with weak test coverage.

## Output

Write the plan to `docs/plans/<slug>.md` (or present it inline for small work) with these sections:

- **Goal** — one sentence.
- **Scope** — in / out.
- **Design** — short, with a diagram only if it earns its place.
- **Test strategy** — levels, framework, commands to run.
- **Tasks** — numbered, each phrased as *Test: <behavior>* → *Implement: <change>*.
- **Risks** — with mitigations.

## Sizing guidance

| Size | Signals | Planning effort |
|---|---|---|
| Small | One behavior, 1-2 files, no design choices | One-line plan; go straight to `/tdd` |
| Medium | Several behaviors, existing patterns to follow | Plan tasks only; design is "follow the pattern" |
| Large | New module/subsystem, design choices, many tasks | Full plan with milestones; each milestone ends green |

## Handoff

- Small: implement directly using the `build` skill.
- Medium/large: hand the plan to the `planner` agent for refinement or to `orchestrate` for delegation.
