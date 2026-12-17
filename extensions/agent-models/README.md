# agent-models

Neuralwatt-only model management for the TDD subagent team.

`/agent-models` reviews each subagent's `model:` frontmatter against a role
policy and keeps `~/.pi/agent/settings.json` → `enabledModels` in sync with the
models the team actually uses. Every assignment comes from the `neuralwatt`
provider; no other provider is ever selected.

## Commands

```text
/agent-models                    # review only (default)
/agent-models review             # review only
/agent-models sync               # only sync enabledModels
/agent-models apply              # review each proposed change: accept/reject/amend
/agent-models apply --yes        # accept every proposed change without asking
/agent-models apply --project    # also include ./.pi/agents
```

`apply` walks each proposed agent change and asks **Accept**, **Reject**,
**Amend**, **Accept all remaining**, or **Reject all remaining**. Amend opens a
validated `provider/model[:thinking]` prompt; cancelling a prompt rejects that
change. Rejected changes keep the agent's current model, and `enabledModels` is
synced from the models the team ends up using. Without a UI (print/RPC) or with
`--yes`, every change is accepted.

`apply` snapshots each changed agent file and `settings.json` to
`~/.pi/agent/snapshots` (last 10 per file) and writes atomically.
It never touches agents without a role policy.

## Policy

1. **Neuralwatt only.** Selection filters to `provider === "neuralwatt"`. If the
   catalogue also contains Anthropic, OpenRouter, or anything else, it is
   ignored. A non-Neuralwatt pin in an agent file is reported as
   `unavailable → fix`. Exact non-Neuralwatt entries are pruned from
   `enabledModels`.
2. **Neuralwatt auth is required.** If Neuralwatt is not logged in (`/auth`), no
   assignments are made and the command warns.
3. **Flex variants win for assignments.** `-flex` is the same model at lower
   cost and slightly higher latency, so it is preferred when assigning models
   to agents. Standard (non-flex) entries in `enabledModels` are never removed
   just for having a flex twin — they may be in active use (e.g. as the
   session default model).
4. **Tracking aliases for stability.** Delivery and recon roles pin
   `nw-small-flex`, `nw-flash-flex`, and `nw-large-flex`, so a catalogue refresh
   never strands them on a retired family name. Quality-first roles also lead
   with `nw-large-flex`.
5. **Inkling 2 Mini for small, well-defined coding.** `builder` leads with
   `neuralwatt/inkling-2-mini`: it is cheaper than the Qwen tier and better at
   discrete code changes that must make pre-written tests pass. Flex workhorses
   are the fallback.
6. Non-interactive `:batch` endpoints and decision-only models (`clef`) are
   excluded from selection.

Current assignments:

| Agent | Model | Thinking | Reasoning |
|---|---|---|---|
| milestone-gate | `neuralwatt/nw-large-flex` | medium | required |
| reviewer | `neuralwatt/nw-large-flex` | medium | required |
| planner | `neuralwatt/nw-large-flex` | medium | required |
| builder | `neuralwatt/inkling-2-mini` | low | optional |
| tester | `neuralwatt/nw-large-flex` | low | optional |
| refiner | `neuralwatt/nw-large-flex` | low | optional |
| scout | `neuralwatt/nw-flash-flex` | off | optional |
| worker | `neuralwatt/nw-flash-flex` | low | optional |

Edit `ROLE_POLICIES` in `index.ts` to tune the team. Preferences are ordered
globs (`provider/model`, `*` allowed); the first available Neuralwatt match wins.
If none match, the best-quality Neuralwatt model is used.

## enabledModels sync

- Drops exact entries whose model is no longer in the catalogue.
- Drops exact entries from providers other than Neuralwatt.
- Adds every model assigned to an agent if not already covered.
- Keeps glob entries, warning about globs that currently match nothing.
- Deduplicates and preserves order.
- Keeps standard (non-flex) Neuralwatt entries even when their `-flex` twin
  exists.

Run `/agent-models apply` after a catalogue refresh or policy change.

## Development

```bash
cd ~/.pi/agent/extensions/agent-models
npm test
npm run typecheck
```

78 unit tests cover parsing, glob matching, Neuralwatt-only role policies, flex/version/cost ordering, Inkling-over-Qwen ranking, batch and
classifier exclusion, authenticated-provider filtering, frontmatter edits,
assignment planning, accept/reject/amend decisions, `enabledModels` sync
(keeping standard variants), and report rendering.

## Notes

- Agents are discovered fresh per subagent call, so `apply` takes effect
  immediately for new delegations. Run `/reload` after editing this extension.
- The extension uses `ctx.modelRegistry.getAll()`; it sees the same catalogue as
  `/model`, then filters it to Neuralwatt.
