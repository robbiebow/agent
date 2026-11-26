/**
 * config-guard: confirm risky tool calls and snapshot Pi config before it changes.
 *
 * - Destructive bash (rm -r, force push, reset --hard, DROP TABLE, ...) needs confirmation.
 * - write/edit/bash that modify ~/.pi/agent/{auth,models,settings,mcp}.json need
 *   confirmation, and the file is snapshotted to ~/.pi/agent/snapshots first.
 * - Without a UI (print/RPC mode) both are blocked.
 * - A bash command that failed twice in a row with identical output is blocked until
 *   a write/edit happens or it succeeds (see repeat-guard.ts).
 */
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { RepeatGuard } from "./repeat-guard.ts";
import { snapshotFile } from "./snapshot.ts";

export interface Guard {
	kind: "destructive" | "protected";
	reason: string;
	files?: string[];
}

export interface GuardContext {
	agentDir: string;
	cwd: string;
	/** Home directory for `~` expansion (default: os.homedir()). */
	home?: string;
}

const PROTECTED = ["auth.json", "models.json", "settings.json", "mcp.json"];

// Matched against the command with quoted strings removed, so `echo 'rm -rf'` is fine.
const CMD = String.raw`(?:^|[;&|(]\s*|\bsudo\s+|\bxargs\s+)`;
const DESTRUCTIVE: [RegExp, string][] = [
	[new RegExp(`${CMD}rm\\s+(?:-\\w*[rR]\\w*|--recursive)`), "recursive delete"],
	[/\bgit\s+push\b.*\s(?:--force(?:-with-lease)?|-f)\b/, "force push"],
	[/\bgit\s+reset\s+--hard\b/, "git reset --hard"],
	[/\bgit\s+clean\s+-\w*f/, "git clean"],
	[/\bgit\s+branch\s+-D\b/, "force-delete branch"],
	[/\bgit\s+checkout\s+--\s+\./, "discard all changes"],
	[/\bsudo\b/, "sudo"],
	[/\bchmod\b.*\b777\b/, "chmod 777"],
	[/\bdd\b.*\bof=\/dev\//, "dd to a device"],
	[/\bmkfs(?:\.\w+)?\b/, "format filesystem"],
	[/\b(?:prisma\s+migrate\s+reset|docker\s+(?:volume\s+rm|system\s+prune))\b/, "destroys data"],
];
// Matched against the raw command: SQL usually sits inside quotes.
const DESTRUCTIVE_RAW: [RegExp, string][] = [[/\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b/i, "destroys data"]];

const WRITE_HINT = /(?:>|\bsed\s+-i|\btee\b|\brm\b|\bmv\b|\bcp\b|\btruncate\b|writeFile|\.write\(|json\.dump)/;

function stripQuotes(command: string): string {
	return command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "''");
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

function protectedPath(path: string, context: GuardContext): string | undefined {
	const home = context.home ?? homedir();
	const expanded = path.startsWith("~/") ? join(home, path.slice(2)) : path;
	const absolute = isAbsolute(expanded) ? resolve(expanded) : resolve(context.cwd, expanded);
	const match = PROTECTED.find((name) => absolute === join(context.agentDir, name));
	return match ? join(context.agentDir, match) : undefined;
}

function protectedFilesInCommand(command: string, context: GuardContext): string[] {
	const files = new Set<string>();
	const agentDir = context.agentDir;
	const tilde = agentDir.replace(context.home ?? homedir(), "~");
	for (const name of PROTECTED) {
		const escaped = escapeRegExp(name);
		const full = new RegExp(`(?:${escapeRegExp(agentDir)}|${escapeRegExp(tilde)})/${escaped}\\b`);
		const bare = new RegExp(`(?:^|[\\s"'=(/])${escaped}\\b`);
		if (full.test(command) || (context.cwd === agentDir && bare.test(command))) files.add(join(agentDir, name));
	}
	return [...files];
}

export function classifyToolCall(
	toolName: string,
	input: Record<string, unknown>,
	context: GuardContext,
): Guard | undefined {
	if ((toolName === "write" || toolName === "edit") && typeof input.path === "string") {
		const file = protectedPath(input.path, context);
		return file ? { kind: "protected", reason: `${toolName} ${file}`, files: [file] } : undefined;
	}
	if (toolName !== "bash" || typeof input.command !== "string") return undefined;

	const command = input.command;
	const unquoted = stripQuotes(command);
	const hit =
		DESTRUCTIVE.find(([pattern]) => pattern.test(unquoted)) ??
		DESTRUCTIVE_RAW.find(([pattern]) => pattern.test(command));
	if (hit) return { kind: "destructive", reason: hit[1] };

	if (WRITE_HINT.test(command)) {
		const files = protectedFilesInCommand(command, context);
		if (files.length > 0) return { kind: "protected", reason: `bash may modify ${files.join(", ")}`, files };
	}
	return undefined;
}

export default function configGuardExtension(pi: ExtensionAPI) {
	const agentDir = join(homedir(), ".pi", "agent");
	const repeats = new RepeatGuard();

	pi.on("tool_result", async (event) => {
		if (event.toolName === "write" || event.toolName === "edit") {
			if (!event.isError) repeats.recordFileChange();
			return undefined;
		}
		const command = (event.input as { command?: unknown }).command;
		if (event.toolName !== "bash" || typeof command !== "string") return undefined;
		const output = (event.content ?? [])
			.map((part) => (part.type === "text" ? part.text : ""))
			.join("\n");
		repeats.recordBash(command, Boolean(event.isError), output);
		return undefined;
	});

	pi.on("tool_call", async (event, ctx) => {
		const command = (event.input as { command?: unknown }).command;
		if (event.toolName === "bash" && typeof command === "string") {
			const repeated = repeats.check(command);
			if (repeated) return { block: true, reason: `config-guard: ${repeated}` };
		}
		const guard = classifyToolCall(event.toolName, event.input as Record<string, unknown>, { agentDir, cwd: ctx.cwd });
		if (!guard) return undefined;

		if (!ctx.hasUI) return { block: true, reason: `config-guard: ${guard.reason} (no UI to confirm)` };

		const detail = event.toolName === "bash" ? String((event.input as { command?: unknown }).command) : guard.reason;
		const title = guard.kind === "destructive" ? `⚠️ Destructive command (${guard.reason})` : "⚠️ Pi config change";
		const allowed = await ctx.ui.confirm(title, `${detail.slice(0, 600)}\n\nAllow?`);
		if (!allowed) return { block: true, reason: `config-guard: ${guard.reason} blocked by user` };

		for (const file of guard.files ?? []) {
			const snapshot = snapshotFile(file);
			if (snapshot) ctx.ui.notify(`Snapshot: ${snapshot}`, "info");
		}
		return undefined;
	});
}
