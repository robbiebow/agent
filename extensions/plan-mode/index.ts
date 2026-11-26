/**
 * Plan Mode Extension for pi
 *
 * A structured workflow for coding tasks:
 *   1. **Planning phase** — Read-only exploration, agent asks clarifying questions if needed, then creates a numbered plan
 *   2. **Execution phase** — Full tool access, agent works through the plan step-by-step
 *
 * Features:
 *   - `/plan` command or `Ctrl+Alt+P` to toggle planning phase
 *   - `/todos` command to show current plan steps and progress
 *   - `/decompose` command to decompose the plan using parallelize-plan skill
 *   - Bash restricted to a read-only allowlist during planning
 *   - Detects clarifying questions and waits for user answers before creating plan
 *   - Automatic extraction of numbered plan steps from agent responses
 *   - `[DONE:n]` markers for explicit step completion during execution
 *   - Progress widget above the editor showing checklist
 *   - Footer status indicator showing current phase and progress
 *   - "Decompose for parallel agents" option to hand off the plan to the parallelize-plan skill
 *   - Session persistence — state survives `/resume` and restarts
 *   - `--plan` CLI flag to start in planning mode
 */

import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, TextContent } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import { CURRENT_PLAN_PATH, resolveCurrentPlanSteps } from "./currentPlan.js";
import {
	extractPlanSteps,
	isSafeCommand,
	markCompletedSteps,
	detectQuestions,
	type Phase,
	type PlanStep,
} from "./utils.js";

// ---------------------------------------------------------------------------
// Tool sets
// ---------------------------------------------------------------------------

const PLAN_TOOLS = ["read", "bash", "grep", "find", "ls"];
const EXEC_TOOLS = ["read", "bash", "edit", "write", "grep", "find", "ls"];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isAssistant(m: AgentMessage): m is AssistantMessage {
	return m.role === "assistant" && Array.isArray(m.content);
}

function textOf(message: AssistantMessage): string {
	return message.content
		.filter((b): b is TextContent => b.type === "text")
		.map((b) => b.text)
		.join("\n");
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

export default function planModeExtension(pi: ExtensionAPI): void {
	let phase: Phase = "off";
	let steps: PlanStep[] = [];
	let waitingForClarification = false;
	let hasPresentedPlan = false;

	// ── UI updates ──────────────────────────────────────────────────────

	function refreshUI(ctx: ExtensionContext): void {
		// Footer status
		if (phase === "executing" && steps.length > 0) {
			const done = steps.filter((s) => s.completed).length;
			ctx.ui.setStatus("plan-mode", ctx.ui.theme.fg("accent", `⚡ ${done}/${steps.length}`));
		} else if (phase === "planning" && waitingForClarification) {
			ctx.ui.setStatus("plan-mode", ctx.ui.theme.fg("warning", "📋 plan — waiting for answers"));
		} else if (phase === "planning") {
			ctx.ui.setStatus("plan-mode", ctx.ui.theme.fg("warning", "📋 plan"));
		} else {
			ctx.ui.setStatus("plan-mode", undefined);
		}

		// Widget above editor
		if (steps.length > 0 && phase !== "off") {
			const lines = steps.map((s) => {
				if (s.completed) {
					return (
						ctx.ui.theme.fg("success", "☑ ") +
						ctx.ui.theme.fg("muted", ctx.ui.theme.strikethrough(s.text))
					);
				}
				const icon = phase === "executing" && s === steps.find((x) => !x.completed) ? "▸" : "☐";
				return `${ctx.ui.theme.fg(phase === "executing" ? "accent" : "muted", `${icon} `)}${s.text}`;
			});

			if (phase === "executing") {
				const done = steps.filter((s) => s.completed).length;
				lines.unshift(ctx.ui.theme.fg("dim", `── Progress: ${done}/${steps.length} ──`));
			} else {
				lines.unshift(ctx.ui.theme.fg("dim", "── Plan ──"));
			}

			ctx.ui.setWidget("plan-steps", lines);
		} else {
			ctx.ui.setWidget("plan-steps", undefined);
		}
	}

	// ── Persist / restore ─────────────────────────────────────────────

	function persist(): void {
		pi.appendEntry("plan-mode", { phase, steps, waitingForClarification, hasPresentedPlan, executing: phase === "executing" });
	}

	function restoreState(ctx: ExtensionContext): void {
		const entries = ctx.sessionManager.getEntries();

		const last = entries
			.filter((e: { type: string; customType?: string }) => e.type === "custom" && e.customType === "plan-mode")
			.pop() as { data?: { phase?: Phase; steps?: PlanStep[]; waitingForClarification?: boolean; hasPresentedPlan?: boolean; executing?: boolean } } | undefined;

		if (last?.data) {
			phase = last.data.phase ?? "off";
			steps = last.data.steps ?? [];
			waitingForClarification = last.data.waitingForClarification ?? false;
			hasPresentedPlan = last.data.hasPresentedPlan ?? false;
			// Back-compat: older entries used `executing` boolean
			if (last.data.executing && phase !== "executing") phase = "executing";
		}

		// Re-scan for completion markers after execution start
		if (phase === "executing" && steps.length > 0) {
			let execIndex = -1;
			for (let i = entries.length - 1; i >= 0; i--) {
				const e = entries[i] as { type: string; customType?: string };
				if (e.customType === "plan-execute-start") {
					execIndex = i;
					break;
				}
			}
			const msgs: AssistantMessage[] = [];
			for (let i = execIndex + 1; i < entries.length; i++) {
				const e = entries[i];
				if (e.type === "message" && "message" in e && isAssistant(e.message as AgentMessage)) {
					msgs.push(e.message as AssistantMessage);
				}
			}
			markCompletedSteps(msgs.map(textOf).join("\n"), steps);
		}

		// Apply correct tool set
		if (phase === "planning") {
			pi.setActiveTools(PLAN_TOOLS);
		} else if (phase === "executing") {
			pi.setActiveTools(EXEC_TOOLS);
		}

		refreshUI(ctx);
	}

	// ── Commands ──────────────────────────────────────────────────────

	pi.registerCommand("plan", {
		description: "Toggle plan mode (read-only planning → execute → off)",
		handler: async (_args, ctx) => {
			switch (phase) {
				case "off":
					phase = "planning";
					steps = [];
					pi.setActiveTools(PLAN_TOOLS);
					ctx.ui.notify("Plan mode ON — read-only tools, create a plan");
					break;
				case "planning":
					if (waitingForClarification) {
						// Currently waiting for user answers — give options
						const choice = await ctx.ui.select("Waiting for answers...", [
							"Answer questions (type below)",
							"Skip questions and create plan",
							"🎯 Decompose for parallel agents (if plan exists)",
							"Cancel plan mode",
						]);
						if (choice === "Answer questions (type below)") {
							return; // Just let the user type
						} else if (choice === "Skip questions and create plan") {
							waitingForClarification = false;
							refreshUI(ctx);
							// Fall through to check if we have steps already
							if (steps.length === 0) {
								ctx.ui.notify("No plan steps yet. Type your request to create a plan.", "info");
								return;
							}
						} else if (choice === "🎯 Decompose for parallel agents (if plan exists)") {
							if (steps.length > 0) {
								startParallelPlan(ctx);
							} else {
								ctx.ui.notify("No plan to decompose yet. Answer the questions first.", "warning");
							}
							return;
						} else {
							turnOff(ctx);
						}
					} else if (steps.length > 0) {
						// Has a plan — ask what to do
						const choice = await ctx.ui.select("You have a plan. What next?", [
							"Execute the plan",
							"🎯 Decompose for parallel agents",
							"Refine the plan",
							"Cancel plan mode",
						]);
						if (choice === "Execute the plan") {
							startExecution(ctx);
						} else if (choice === "🎯 Decompose for parallel agents") {
							startParallelPlan(ctx);
						} else if (choice === "Refine the plan") {
							const refinement = await ctx.ui.editor("Refine the plan:", "");
							if (refinement?.trim()) pi.sendUserMessage(refinement.trim());
							return;
						} else {
							turnOff(ctx);
						}
					} else {
						turnOff(ctx);
					}
					break;
				case "executing":
					turnOff(ctx);
					break;
			}
			refreshUI(ctx);
		},
	});

	pi.registerCommand("todos", {
		description: "Show current plan steps and progress",
		handler: async (args, ctx) => {
			const visibleSteps = resolveCurrentPlanSteps(steps, ctx.cwd);
			if (visibleSteps.length === 0) {
				ctx.ui.notify(`No plan yet. Use /plan to start or add ${CURRENT_PLAN_PATH}.`, "info");
				return;
			}
			const list = visibleSteps
				.map((s, i) => `${i + 1}. ${s.completed ? "✓" : "○"} ${s.text}`)
				.join("\n");
			ctx.ui.notify(`Plan:\n${list}`, "info");

			const actions: Record<string, string> = {
				continue: "Continue with the plan",
				edit: "Edit the plan",
				abandon: "Abandon the plan",
			};
			const arg = (args ?? "").trim().toLowerCase();
			let choice: string | undefined = actions[arg];
			if (!choice) {
				choice = await ctx.ui.select("Plan actions", [...Object.values(actions), "Dismiss"]);
			}
			if (choice === actions.continue) {
				startExecution(ctx);
			} else if (choice === actions.edit) {
				const edit = await ctx.ui.editor("Edit the plan:", visibleSteps.map((s, i) => `${i + 1}. ${s.text}`).join("\n"));
				if (edit?.trim()) pi.sendUserMessage(`Revise the plan as follows:\n${edit.trim()}`);
			} else if (choice === actions.abandon) {
				turnOff(ctx);
			}
		},
	});

	pi.registerCommand("decompose", {
		description: "Decompose the current plan using the parallelize-plan skill",
		handler: async (_args, ctx) => {
			if (steps.length === 0) {
				ctx.ui.notify("No plan to decompose. Use /plan to create one first.", "warning");
				return;
			}
			if (phase === "planning") {
				startParallelPlan(ctx);
			} else if (phase === "executing") {
				const confirm = await ctx.ui.confirm("Decompose for parallel agents?", "You're in execution phase. Decompose the remaining steps?");
				if (confirm) {
					startParallelPlan(ctx);
				}
			} else {
				ctx.ui.notify("No plan to decompose. Use /plan to create one first.", "warning");
			}
		},
	});

	pi.registerShortcut(Key.ctrlAlt("p"), {
		description: "Toggle plan mode",
		handler: async (ctx) => {
			if (phase === "off") {
				phase = "planning";
				steps = [];
				pi.setActiveTools(PLAN_TOOLS);
				ctx.ui.notify("Plan mode ON — read-only tools, create a plan");
			} else {
				turnOff(ctx);
			}
			refreshUI(ctx);
		},
	});

	pi.registerFlag("plan", {
		description: "Start in plan mode (read-only exploration)",
		type: "boolean",
		default: false,
	});

	// ── Phase transitions ─────────────────────────────────────────────

	function startExecution(ctx: ExtensionContext): void {
		phase = "executing";
		pi.setActiveTools(EXEC_TOOLS);
		refreshUI(ctx);
		persist();

		const first = steps.find((s) => !s.completed);
		const kickoff = first
			? `Execute the plan. Start with step ${first.step}: ${first.text}`
			: "Execute the plan you just created.";

		pi.sendMessage(
			{ customType: "plan-execute-start", content: kickoff, display: true },
			{ triggerTurn: true },
		);
	}

	function startParallelPlan(ctx: ExtensionContext): void {
		phase = "off";
		pi.setActiveTools(EXEC_TOOLS);
		refreshUI(ctx);
		persist();

		const planText = steps.map((s) => `${s.step}. ${s.text}`).join("\n");
		const message = [
			"Use the parallelize-plan skill to break this plan into discrete, dependency-ordered tasks for parallel subagent execution.",
			"",
			"Plan:",
			planText,
		].join("\n");

		ctx.ui.notify("🎯 Decomposing plan for parallel agents...");
		pi.sendMessage(
			{ customType: "plan-parallelize", content: message, display: true },
			{ triggerTurn: true },
		);
	}

	function turnOff(ctx: ExtensionContext): void {
		phase = "off";
		steps = [];
		pi.setActiveTools(EXEC_TOOLS);
		ctx.ui.notify("Plan mode OFF — full access restored");
		refreshUI(ctx);
		persist();
	}

	// ── Event: block dangerous bash in planning phase ─────────────────

	pi.on("tool_call", async (event) => {
		if (phase !== "planning" || event.toolName !== "bash") return;

		const command = event.input.command as string;
		if (!isSafeCommand(command)) {
			return {
				block: true,
				reason: `Plan mode blocks this command. Use /plan to exit plan mode first.\nBlocked: ${command}`,
			};
		}
	});

	// ── Event: filter stale plan context from non-plan turns ──────────

	pi.on("context", async (event) => {
		if (phase !== "off") return;

		return {
			messages: event.messages.filter((m) => {
				const msg = m as AgentMessage & { customType?: string };
				if (msg.customType === "planning-context") return false;
				if (msg.role !== "user") return true;

				const content = msg.content;
				if (typeof content === "string") return !content.includes("[PLANNING MODE]");
				if (Array.isArray(content))
					return !content.some((c) => c.type === "text" && (c as TextContent).text?.includes("[PLANNING MODE]"));
				return true;
			}),
		};
	});

	// ── Event: inject context before agent starts ─────────────────────

	pi.on("before_agent_start", async () => {
		if (phase === "planning") {
			return {
				message: {
					customType: "planning-context",
					content: `[PLANNING MODE]
You are in planning mode — read-only exploration for safe code analysis.

Restrictions:
- Only read-only tools: read, bash, grep, find, ls
- Bash is restricted to read-only commands (cat, ls, grep, git log, etc.)
- You CANNOT use: edit, write

IMPORTANT BEHAVIOR:
- **FIRST**, fully understand the codebase and requirements
- **STOP and ask clarifying questions** if anything is unclear (scope ambiguities, missing context, conflicting requirements, unclear file paths)
- Only create a plan **AFTER** you have all necessary information
- When asking questions, clearly label them as "**Clarifying Questions:**" so the user knows you're waiting for answers
- Wait for user responses to your questions before proceeding

Create a detailed numbered plan under a "Plan:" header:

Plan:
1. First step — concise description
2. Second step — concise description
...

The user will be prompted to execute, refine, or decompose the plan after it's created.`,
					display: false,
				},
			};
		}

		if (phase === "executing" && steps.length > 0) {
			const remaining = steps.filter((s) => !s.completed);
			if (remaining.length === 0) return;
			const list = remaining.map((s) => `${s.step}. ${s.text}`).join("\n");
			return {
				message: {
					customType: "plan-execution-context",
					content: `[EXECUTING PLAN — full tool access]
Remaining steps:
${list}

Execute steps in order. After completing a step, include [DONE:n] in your response.
If you encounter issues, you can run /decompose to break remaining steps into parallel tasks.`,
					display: false,
				},
			};
		}
	});

	// ── Event: track [DONE:n] progress during execution ──────────────

	pi.on("turn_end", async (event, ctx) => {
		if (phase !== "executing" || steps.length === 0) return;
		if (!isAssistant(event.message)) return;

		if (markCompletedSteps(textOf(event.message), steps) > 0) {
			refreshUI(ctx);
		}
		persist();
	});

	// ── Event: detect plan in agent response, prompt next action ──────

	pi.on("agent_end", async (event, ctx) => {
		// ── Check if execution is complete ──
		if (phase === "executing" && steps.length > 0 && steps.every((s) => s.completed)) {
			const summary = steps.map((s) => `~~${s.text}~~`).join("\n");
			pi.sendMessage(
				{ customType: "plan-complete", content: `**Plan complete! ✓**\n\n${summary}`, display: true },
				{ triggerTurn: false },
			);
			turnOff(ctx);
			return;
		}

		// ── In planning phase: detect questions or plan ──
		if (phase !== "planning" || !ctx.hasUI) return;

		const lastAssistant = [...event.messages].reverse().find(isAssistant);
		if (!lastAssistant) return;

		const messageText = textOf(lastAssistant);

		// Detect clarifying questions
		const questions = detectQuestions(messageText);
		if (questions.length > 0) {
			waitingForClarification = true;
			refreshUI(ctx);
			persist();

			// Format questions for display
			const questionsText = questions.map((q) => `• ${q}`).join("\n");
			pi.sendMessage(
				{ customType: "plan-questions", content: `**Waiting for your answers...**\n\n${questionsText}\n\n_Reply with your answers, and I'll build the plan._`, display: true },
				{ triggerTurn: false },
			);

			// Add a hint in the prompt that we're waiting
			pi.sendMessage(
				{ customType: "planning-context", content: `[The user needs to answer your clarifying questions before you create a plan.]`, display: false },
				{ triggerTurn: false },
			);
			return;
		}

		// Check if user already replied to our questions — clear the waiting state
		if (waitingForClarification && !questions.length) {
			waitingForClarification = false;
			refreshUI(ctx);
		}

		// Extract plan steps
		const extracted = extractPlanSteps(messageText);
		if (extracted.length > 0) {
			steps = extracted;
			hasPresentedPlan = false;
		}

		if (steps.length > 0 && !hasPresentedPlan) {
			hasPresentedPlan = true;
			persist();

			const list = steps.map((s, i) => `${i + 1}. ☐ ${s.text}`).join("\n");
			pi.sendMessage(
				{ customType: "plan-created", content: `**Plan (${steps.length} steps):**\n\n${list}`, display: true },
				{ triggerTurn: false },
			);

			const choice = await ctx.ui.select("Approve this plan?", [
				"✅ Execute the plan",
				"🎯 Decompose for parallel agents",
				"📝 Refine the plan",
				"❌ Stay in planning mode",
			]);

			if (choice === "✅ Execute the plan") {
				startExecution(ctx);
			} else if (choice === "🎯 Decompose for parallel agents") {
				startParallelPlan(ctx);
			} else if (choice === "📝 Refine the plan") {
				const refinement = await ctx.ui.editor("Refine the plan:", "");
				if (refinement?.trim()) {
					// Reset presented flag so we show options again after refinement
					hasPresentedPlan = false;
					pi.sendUserMessage(refinement.trim());
				}
			}
			// "❌ Stay in planning mode" — do nothing
		}
	});

	// ── Event: restore state on session start ─────────────────────────

	pi.on("session_start", async (_event, ctx) => {
		if (pi.getFlag("plan") === true) {
			phase = "planning";
		}
		restoreState(ctx);
	});
}
