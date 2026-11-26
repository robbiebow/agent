# nw-quota

Adds the agent-callable `nw_quota` tool, the `/nw-quota` slash command, and
`/ctx-report`.

## `/nw-quota`

Neuralwatt account allowance, reset date, and credit balance. The provider itself
comes from `pi-neuralwatt-provider`; this extension only exposes the quota check.

Credentials resolve through pi's model registry (`auth.json`, environment, or
`models.json`), and a `baseUrl` in `~/.pi/agent/extensions/neuralwatt.json` is
honoured for proxy setups.

## `/ctx-report`

How big the context was on each request of the current session, plus what the
prompt costs on every turn.

```
## Context report

528 turns · context per request:
- first: 4,615 tok
- last:  365,383 tok
- peak:  365,383 tok
- growth: 360,768 tok over the session (~685 per turn)

Stop reasons: toolUse 509 · stop 14 · error 5

### Prompt sections (~3,197 tok on every request)

| section | chars | ~tok |
|---|---|---|
| project_context | 6,964 | 1,741 |
| skills | 3,058 | 765 |
...
```

Context is computed as `usage.input + usage.cacheRead + usage.cacheWrite`.
`usage.input` alone is only the *uncached* remainder, so on a warm prompt cache it
looks tiny (135 tokens when the real request was 4,615).

Prompt sections come from the session's system entries, merged in order the way pi
replays them, so later patches and removed sections are reflected. Section tokens
are estimated at 4 characters per token.

Reads `ctx.sessionManager.buildContextEntries()`, which honors compaction: the
figures are what the model actually saw, not the raw file history.

```bash
cd ~/.pi/agent/extensions/nw-quota
npm test
npm run typecheck
```
