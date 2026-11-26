# pi-retro

Measures recent Pi sessions so the setup can improve in a loop.

```text
/pi-retro              # last 14 days: report + snapshot
/pi-retro 30           # custom window (days)
/pi-retro 14 propose   # also ask the agent to draft backlog items
```

Reports cost by model, failed/aborted/truncated responses, tool errors per tool,
subagent runs/failures/truncations/cost per agent, user corrections (with
examples), and skill/command use. Each run appends a snapshot to
`~/.pi/agent/retro/history.jsonl`, and the next report shows trends against it.

`propose` sends the report to the agent and asks it to append ranked items to
`~/.pi/agent/retro/backlog.md`: problem, evidence, smallest fix. It never
applies changes.

## The loop

1. `/pi-doctor`: config is healthy.
2. `/pi-retro 14 propose`: measure, then draft backlog items.
3. Approve items; implement each test-first (`/tdd`).
4. Next `/pi-retro` shows whether cost, corrections, and errors moved.

## Limits

- Corrections are a heuristic (messages starting "no", "actually", "don't", or
  containing "you said", "that's wrong", ...). Expect some misses.
- `bash` errors include any non-zero exit, such as `rg` finding no match.

```bash
npm test && npm run typecheck
```
