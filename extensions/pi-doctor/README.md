# pi-doctor

Read-only health check for `~/.pi/agent`. Run `/pi-doctor`. It never writes files.

| Check | FAIL / WARN when |
|---|---|
| config | `settings.json`, `models.json` or `mcp.json` is invalid JSON (FAIL) or missing (WARN) |
| agents | an agent's `model:` is not in the catalogue (FAIL) or absent (WARN) |
| enabledModels | an entry or glob matches no catalogue model (FAIL) |
| skills | `SKILL.md` is missing, lacks `name`/`description`, or its name differs from its folder (FAIL) |
| extensions | an extension has no `*.test.ts` (WARN) |
| context | an enabled or agent-assigned model has under 32K context (WARN) |
| extensions (paths) | a `tsconfig.json` or `vitest.config.ts` points at a missing absolute path, e.g. an old Pi release (WARN) |
| clutter | `*.bak*` / `*.backup` files exist, or sessions exceed 500 MB (WARN) |

`collectSnapshot` reads the filesystem; `diagnose` is pure, so every check is unit-tested.

```bash
npm test && npm run typecheck
```
