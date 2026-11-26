# verify-gate

If code files were written or edited after the last test run in the current prompt, the gate
asks the agent once, before the turn settles, to run the covering tests and report the exact
command and counts. One nudge per user prompt, so it can't loop. Doc-only edits (`.md`, `.txt`,
...) don't count.

```text
/verify-gate off   # disable for this session
/verify-gate on
```

```bash
npm test && npm run typecheck
```
