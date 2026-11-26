# agent-models

Role-aware model management for the TDD subagent team.

`/agent-models` reviews each subagent's `model:` frontmatter against a role
policy and keeps `~/.pi/agent/settings.json` → `enabledModels` in sync with the
models the team actually uses.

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

`apply` snapshots each changed agent file and `settings.json` to `~/.pi/agent/snapshots` (last 10 per file) and writes atomically.
It never touches agents without a role policy.

## Policy

The extension **checks which providers are logged in** (via `/auth`) and only
selects models from authenticated providers. If no providers are logged in, it
will warn and skip model assignments.

Provider preference is **Neuralwatt → Anthropic direct → OpenRouter**. For
delivery/recon roles that order is absolute. For quality-first gates it breaks
ties between equally good models: quality still wins, then the preferred
provider.

Quality still comes first for the gates:

1. **Gatekeeping and management keep frontier quality.** `milestone-gate` stays on
   Claude Opus-class models and `reviewer` on Sonnet-class models, served direct
   from Anthropic before the OpenRouter resale. `planner` uses the strongest
   Neuralwatt reasoning model, then Anthropic direct. If the frontier model is
   unavailable, the best-quality Neuralwatt model is used.
2. **Delivery and recon roles pin Neuralwatt tracking aliases** — `nw-large-flex`,
   `nw-small-flex`, `nw-flash-flex` — not named model families. Each alias points
   at the current model in its tier, so a catalogue refresh never strands
   `builder`, `tester`, `refiner`, `scout` or `worker` on a retired family name.
   This is the rule for those roles, enforced by a unit test.
3. **Flex variants win over their standard twins** — same model, lower cost,
   slightly slower. Every alias is the flex twin.
4. Cheaper Neuralwatt tiers handle `builder`, `tester`, `refiner`, `scout`,
   `worker`.
5. Non-interactive `:batch` endpoints and decision-only models (`clef`) are
   excluded from selection.

Current assignments:

| Agent | Model | Thinking | Reasoning |
|---|---|---|---|
| milestone-gate | `anthropic/claude-opus-5.5` | medium | required |
| reviewer | `anthropic/claude-sonnet-5.5` | medium | required |
| planner | `neuralwatt/kimi-k3.1-pro-flex` | medium | required |
| builder | `neuralwatt/nw-small-flex` | low | optional |
| tester | `neuralwatt/nw-large-flex` | low | optional |
| refiner | `neuralwatt/nw-large-flex` | low | optional |
| scout | `neuralwatt/nw-flash-flex` | off | optional |
| worker | `neuralwatt/nw-flash-flex` | low | optional |

The extension adapts to your authenticated providers:

- If only **Neuralwatt** is logged in, all roles use Neuralwatt models.
- If only **Anthropic** is logged in, gates use Anthropic direct, others fall
  back to best available.
- If only **OpenRouter** is logged in, gates use OpenRouter's Anthropic models.
- If **multiple providers** are logged in, the preference order applies.

Edit `ROLE_POLICIES` in `index.ts` to tune the team. Preferences are ordered
globs (`provider/model`, `*` allowed); the first available match wins. If none
match, the best-quality Neuralwatt model is used (quality-first policies fall
back on absolute quality instead).

## enabledModels sync

- Drops exact entries whose model is no longer in the catalogue.
- Adds every model assigned to an agent if not already covered.
- Keeps glob entries, warning about globs that currently match nothing.
- Deduplicates and preserves order.

This is what keeps subagent models selectable after a catalogue refresh. The
Neuralwatt provider refreshes its own catalogue in the background; run
`/agent-models apply` after a catalogue refresh or policy change.

## Development

```bash
cd ~/.pi/agent/extensions/agent-models
npm test
npm run typecheck
```

84 unit tests cover parsing, glob matching, role policies, provider preference
(Neuralwatt → Anthropic → OpenRouter), quality/version/flex ordering, batch
exclusion, authenticated provider filtering, frontmatter edits, assignment
planning, accept/reject/amend decisions, `enabledModels` sync, and report
rendering.

## Notes

- Agents are discovered fresh per subagent call, so `apply` takes effect
  immediately for new delegations. Run `/reload` after editing this extension.
- The extension uses `ctx.modelRegistry.getAll()`; it sees the same catalogue as
  `/model`.