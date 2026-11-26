# config-guard

Confirms risky tool calls and snapshots Pi config before it changes.

- **Destructive bash** (recursive `rm`, force push, `reset --hard`, `git clean`, `branch -D`, `sudo`,
  `chmod 777`, `dd`/`mkfs`, `DROP TABLE`, `prisma migrate reset`, `docker volume rm`/`system prune`)
  needs confirmation. Quoted text is ignored, so `echo 'rm -rf'` passes.
- **Writes to `~/.pi/agent/{auth,models,settings,mcp}.json`** via write, edit, or bash need
  confirmation; the file is snapshotted to `~/.pi/agent/snapshots` first.
- Without a UI (print/RPC mode), both are blocked.

`snapshot.ts` (`snapshotFile`) keeps the last 10 copies per file. `agent-models` uses it before
rewriting config. Restore with `cp ~/.pi/agent/snapshots/<file>.<timestamp> ~/.pi/agent/<file>`.

```bash
npm test && npm run typecheck
```
