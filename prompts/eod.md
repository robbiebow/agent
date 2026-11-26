---
description: Close out the day by updating project docs, verifying the work, committing and pushing it, and summarizing the session
---

Close out this session cleanly and leave the repository in a known state:

1. **Review the work.** Inspect `git status`, `git diff`, and recent commits. Identify completed work, remaining work, and unrelated pre-existing changes. Never silently include unrelated changes in the session commit.
2. **Update the documentation.** Revise both `docs/STATUS.md` and `docs/plans/current.md` to reflect the implementation and its verified state. Update completed checklist items, current milestone progress, next steps, and known issues. Do not describe unfinished or unverified work as complete.
3. **Run all required verification from the repository root**, giving long-running commands explicit timeouts:
   - `corepack pnpm test`
   - `corepack pnpm typecheck`
   - `corepack pnpm test:integration`
   - `corepack pnpm e2e`

   Do not run the intentionally separate future-parity `test:contract` or `test:fidelity` suites as end-of-day gates. If a required check fails, diagnose it and fix genuine regressions where practical, then rerun the affected checks. Do not commit or push a broken state. Record the final test counts and typecheck result in `docs/STATUS.md`.
4. **Review and commit the final state.** If code changed, run `graphify update .` from the repository root to refresh the knowledge graph. Review the final diff, stage only the session's completed work and documentation updates, and commit them with a clear message. Do not commit secrets, generated local state, or unrelated files.
5. **Push the current branch to its configured upstream.** If no upstream is configured or the push is rejected, stop and report the situation. Do not choose a different branch or force-push.
6. **Summarize the handoff.** After the push succeeds, run `/session` to summarize the session. Finish with a concise handoff covering the documentation updates, verification commands and pass counts, commit hash, push result, and any remaining issues or follow-ups.
