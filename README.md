# Pi agent harness: a test-driven team of coding agents

My working configuration for [Pi](https://github.com/earendil-works/pi), a terminal coding agent. It turns a single assistant into a small software team that plans, writes failing tests, implements, refactors and reviews, with guardrails around the risky parts and tooling to measure whether the setup is improving.

## The idea

Coding agents are fast, but left alone they skip tests, retry broken commands, and declare work finished too early. This setup addresses each of those directly:

| Problem | What handles it |
|---|---|
| Code written without tests | Separate `tester` and `builder` agents. The builder is told not to start without a failing test. |
| "Done" without evidence | `verify-gate` asks for a test run and exact counts when code changed after the last run. |
| Repeating a failing command | `config-guard` blocks a command that failed twice with the same output until something changes. |
| Destructive commands | `config-guard` asks before `rm -r`, force pushes, hard resets and similar. With no UI to ask in, it blocks them. |
| Using an expensive model for everything | Each role has its own model and thinking level, checked by `agent-models`. |
| Not knowing if changes to the setup help | `pi-retro` reports cost, errors and user corrections, and compares them with earlier runs. |

## The team

| Agent | Job | Can it edit files? |
|---|---|---|
| `scout` | Explores the code and hands over a compressed summary | No |
| `planner` | Writes a test-first plan | No |
| `tester` | Writes failing tests (red) | Yes |
| `builder` | Writes the minimum code to pass (green) | Yes |
| `refiner` | Improves structure while tests stay green (refactor) | Yes |
| `reviewer` | Reviews correctness, security and test quality | No |
| `milestone-gate` | Runs every suite and reviews the whole milestone | No |
| `worker` | Handles delegated tasks outside the TDD roles | Yes |

For `scout`, `reviewer` and `milestone-gate`, which have shell access, "No" is an instruction in the prompt and not a sandbox.

A medium-sized change runs as a chain:

```text
scout → planner → tester → builder → reviewer
```

Larger work is split into waves. Independent tasks run in parallel, and two writing tasks never share a file within a wave. Small changes skip the team altogether. The rules are in [`skills/orchestrate`](skills/orchestrate/SKILL.md) and [`skills/parallelize-plan`](skills/parallelize-plan/SKILL.md).

## Extensions

Written in TypeScript, each with its own Vitest suite.

| Extension | What it does |
|---|---|
| [`subagent`](extensions/subagent) | Runs agents in separate `pi` processes: single, parallel or chained, with live status |
| [`plan-mode`](extensions/plan-mode) | Read-only planning, then tracked step-by-step execution |
| [`config-guard`](extensions/config-guard) | Confirms risky commands, snapshots config before changes, stops blind retries |
| [`verify-gate`](extensions/verify-gate) | Asks for test evidence before a turn ends |
| [`agent-models`](extensions/agent-models) | Reviews and applies the model policy for each role |
| [`pi-doctor`](extensions/pi-doctor) | Read-only health check of the whole setup |
| [`pi-retro`](extensions/pi-retro) | Measures recent sessions and drafts improvements |
| [`nw-quota`](extensions/nw-quota) | Shows provider allowance and context size per request |
| `timestamps` | Adds times to messages |

## Commands

```text
/plan                    read-only planning, then tracked execution
/tdd <behavior>          one red-green-refactor cycle
/parallel <task>         split work into waves for the team
/review [focus | gate]   review the diff, or close a milestone
/pi-doctor               check the setup
/pi-retro 14 propose     measure two weeks and draft improvements
```

## Layout

```text
AGENTS.md     principles every session follows
agents/       role definitions: prompt, tools, model
skills/       build, test, refine, review, plan, orchestrate, parallelize-plan
prompts/      slash commands
extensions/   TypeScript extensions and tests
```

## Using it

This is a personal configuration, so treat it as a reference and copy the parts you want into `~/.pi/agent/`. The agents are pinned to [Neuralwatt](https://neuralwatt.com) models. To use another provider, change the `model:` line in each file under `agents/`. API keys live in `auth.json`, which is not in this repository.

To run one extension's checks:

```bash
cd extensions/config-guard
npm install
npm test && npm run typecheck
```

Type checking, and the `subagent` tests, also need Pi's own packages. The configs look for them at `install/releases/1.10.0`, where Pi's managed installer puts them, so update that version to match yours.

## Credits

- `subagent`, `plan-mode` and several agent prompts started from the examples that ship with [Pi](https://github.com/earendil-works/pi) (MIT, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)). `subagent/agents.ts` is unchanged. My additions include live worker status, handing a plan to parallel agents, the repository plan fallback and the tests.
- Built with AI coding agents, including this setup.

## License

[MIT](LICENSE)
