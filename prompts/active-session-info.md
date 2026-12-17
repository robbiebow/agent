---
description: Inspect active Pi sessions and report progress, token usage, models, agents, and recent activity
---

Inspect the currently active Pi sessions and produce a concise operational dashboard. This is a read-only investigation: do not modify session files, repositories, or running processes, and do not start subagents.

1. **Discover active sessions.** Inspect running Pi processes with `ps` (and `/proc` when useful) to find their working directories, start times, and any session paths or IDs in their command lines. Correlate them with JSONL files under `~/.pi/agent/sessions/`. Also consider `PI_*` environment variables and the current session's identity. Do not label a session active based only on file modification time: report each as **running** when confirmed by a live process, **recently active / status unknown** when it cannot be matched confidently, or **stale**. Handle multiple sessions in one directory and sessions that cannot be correlated.
2. **Parse the evidence.** Use a short streaming Python script or similarly bounded commands to inspect the relevant JSONL files without loading huge logs wholesale. Skip malformed or incomplete final lines. Extract the session header, timestamps, current working directory, user/assistant turns, model changes, assistant usage, costs, tool calls/results, errors, and subagent activity. Keep the inspection bounded and avoid printing entire conversations or system prompts.
3. **Report each session** in a compact table or clearly separated sections:
   - short session ID, project/cwd, status, start and last-activity times, elapsed/idle time;
   - latest user objective and an evidence-based progress summary, including completed work, current tool/action, apparent next step, blockers, and whether it looks finished or awaiting input;
   - current model and provider, model switches, thinking level when available, and turn/tool-call counts;
   - cumulative input, output, reasoning, cache-read/write, and total tokens, plus recorded cost when present. Explain that totals are sums of assistant usage records and do not double-count cache tokens; distinguish missing data from zero;
   - agents used (for example, `subagent` agent names), invocation count, their tasks/status/results when recorded, and any active or failed agent work that can be established;
   - useful extras such as recent files or repositories touched, commands/tests run and their outcomes, repeated errors, retry loops, long-running tools, and unusually high token/cost activity.
4. **Finish with a cross-session overview:** total confirmed running sessions, aggregate tokens/cost, models and agents in use, sessions needing attention, and notable overlaps such as multiple agents working in the same repository. Include the inspection timestamp and session-file paths so the report can be verified.

Be explicit about uncertainty: recent writes do not prove a process is alive, an idle session is not necessarily stuck, and progress inferred from logs is not a claim about unrecorded work. Do not expose secrets, credentials, full prompts, private message bodies, or large raw log excerpts; summarize only what is needed for the dashboard. If no active sessions can be confirmed, say so and show the small set of recently updated sessions considered.