/**
 * verify-gate: don't let a turn end with unverified code changes.
 *
 * If code files were written or edited after the last test run in the current
 * prompt, the gate asks the agent once (via agent_before_settle) to run the
 * relevant tests and report the exact command and counts. One nudge per user
 * prompt, so it can never loop.
 *
 *   /verify-gate on|off   # toggle for this session (default on)
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const VERIFY_MESSAGE =
	"verify-gate: you changed code after the last test run. Before finishing, run the tests that cover your changes " +
	"(or the full suite) and report the exact command and pass/fail counts. If no test suite applies, say so explicitly.";

const DOC_FILE = /\.(md|mdx|txt|rst|adoc)$/i;
const TEST_COMMAND =
	/(?:\bvitest\b(?!\.config)|\bjest\b|\bpytest\b|\bmocha\b|\bplaywright\s+test\b|\bgo\s+test\b|\bcargo\s+test\b|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::[\w-]+)?\b|\bmake\s+test\b|\brspec\b|\bphpunit\b|\bdotnet\s+test\b)/;

type Input = Record<string, unknown>;

export function isCodeChange(toolName: string, input: Input): boolean {
	return (toolName === "write" || toolName === "edit") && typeof input.path === "string" && !DOC_FILE.test(input.path);
}

export function isTestRun(toolName: string, input: Input): boolean {
	if (toolName !== "bash" || typeof input.command !== "string") return false;
	const command = input.command;
	return TEST_COMMAND.test(command) && !/^\s*(cat|less|head|tail|ls|rg|grep)\b/.test(command);
}

export function createGate() {
	let enabled = true;
	let unverified = false;
	let nudged = false;
	return {
		userPrompt() {
			unverified = false;
			nudged = false;
		},
		toolCall(toolName: string, input: Input) {
			if (isCodeChange(toolName, input)) unverified = true;
			else if (isTestRun(toolName, input)) unverified = false;
		},
		/** Returns the nudge to send, or undefined to let the turn settle. */
		beforeSettle(): string | undefined {
			if (!enabled || !unverified || nudged) return undefined;
			nudged = true;
			return VERIFY_MESSAGE;
		},
		setEnabled(value: boolean) {
			enabled = value;
		},
	};
}

export default function verifyGateExtension(pi: ExtensionAPI) {
	const gate = createGate();

	pi.on("input", async () => {
		gate.userPrompt();
		return undefined;
	});
	pi.on("tool_call", async (event) => {
		gate.toolCall(event.toolName, event.input as Input);
		return undefined;
	});
	pi.on("agent_before_settle", async (event) => {
		const nudge = gate.beforeSettle();
		if (!nudge) return undefined;
		return {
			entries: [...event.entries, { type: "custom_message", customType: "verify-gate", content: nudge, display: true }],
			continue: true,
		};
	});

	pi.registerCommand("verify-gate", {
		description: "Toggle the verify-before-finishing gate: /verify-gate on|off",
		handler: async (args, ctx) => {
			const value = args.trim().toLowerCase();
			if (value !== "on" && value !== "off") {
				ctx.ui.notify("Usage: /verify-gate on|off", "warning");
				return;
			}
			gate.setEnabled(value === "on");
			ctx.ui.notify(`verify-gate ${value}`, "info");
		},
	});
}
