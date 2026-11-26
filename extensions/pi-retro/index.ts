/**
 * pi-retro: measure recent Pi sessions so the setup can improve over time.
 *
 *   /pi-retro                # last 14 days: report + save a snapshot
 *   /pi-retro 30             # custom window
 *   /pi-retro 14 propose     # also ask the agent to draft backlog items
 *
 * Reads ~/.pi/agent/sessions. Writes only ~/.pi/agent/retro/history.jsonl (one
 * snapshot per run, for trends). `propose` asks the agent to append items to
 * ~/.pi/agent/retro/backlog.md; it never applies changes itself.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export interface SessionFile {
	project: string;
	entries: unknown[];
}

export interface AgentStats {
	runs: number;
	failures: number;
	truncated: number;
	cost: number;
}

export interface Metrics {
	sessions: number;
	userMessages: number;
	toolCalls: number;
	toolErrorTotal: number;
	/** Tool errors excluding benign bash exits and timeouts/aborts. */
	realToolErrors: number;
	toolErrors: Record<string, number>;
	bashErrors: Record<BashErrorKind, number>;
	/** Extra attempts of an identical failing bash command within one session. */
	repeatedFailures: number;
	repeatedFailureExamples: string[];
	totalCost: number;
	costByModel: Record<string, number>;
	badStops: Record<string, number>;
	agents: Record<string, AgentStats>;
	corrections: number;
	correctionExamples: { project: string; text: string }[];
	invocations: Record<string, number>;
}

const BAD_STOPS = new Set(["length", "error", "aborted"]);
const CORRECTION_START = /^(no\b|nope\b|don'?t\b|do not\b|stop\b|wrong\b|actually\b|undo\b|revert\b|that'?s not\b)/i;
const CORRECTION_ANYWHERE = /\b(you said|that'?s wrong|not what i (asked|meant|wanted)|i told you|why did you)\b/i;
const MAX_EXAMPLES = 8;
const ERROR_TEXT = /\b(error|fatal|failed|failure|not found|no such file|cannot|can't|denied|exception|traceback|unknown|invalid|refused)\b/i;

export type BashErrorKind = "benign" | "timeout" | "failure";

/**
 * Benign: exit 1 with no error text (grep/rg/diff finding nothing, `set +e` probes).
 * Timeout: aborted, killed or timed out (exit 124/137/143).
 * Failure: anything else.
 */
export function classifyBashError(text: string): BashErrorKind {
	if (/Command aborted|timed out/i.test(text) || /exited with code (124|137|143)\b/.test(text)) return "timeout";
	const body = text.replace(/Command exited with code \d+\s*$/, "");
	return /exited with code 1\s*$/.test(text) && !ERROR_TEXT.test(body) ? "benign" : "failure";
}

// ---------------------------------------------------------------------------
// Pure analysis
// ---------------------------------------------------------------------------

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null;
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const bump = (map: Record<string, number>, key: string, by = 1) => {
	map[key] = (map[key] ?? 0) + by;
};

function userText(message: Rec): string {
	const content = message.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part): part is Rec => isRec(part) && part.type === "text" && typeof part.text === "string")
		.map((part) => part.text as string)
		.join("\n");
}

function isCorrection(text: string): boolean {
	const stripped = text.trim().replace(/^pi[,:]?\s+/i, "");
	return CORRECTION_START.test(stripped) || CORRECTION_ANYWHERE.test(stripped);
}

function invocation(text: string): string | undefined {
	const skillTag = text.match(/^<skill name="([^"]+)"/);
	if (skillTag) return `skill:${skillTag[1]}`;
	const skillCommand = text.match(/^\/skill:([\w-]+)/);
	if (skillCommand) return `skill:${skillCommand[1]}`;
	const command = text.match(/^\/([\w-]+)/);
	return command ? `/${command[1]}` : undefined;
}

function recordSubagent(metrics: Metrics, details: unknown) {
	if (!isRec(details) || !Array.isArray(details.results)) return;
	for (const result of details.results) {
		if (!isRec(result) || typeof result.agent !== "string" || result.exitCode === -1) continue;
		const stats = (metrics.agents[result.agent] ??= { runs: 0, failures: 0, truncated: 0, cost: 0 });
		const truncated = result.stopReason === "length";
		stats.runs += 1;
		stats.truncated += truncated ? 1 : 0;
		stats.failures += result.exitCode !== 0 || BAD_STOPS.has(String(result.stopReason)) ? 1 : 0;
		stats.cost += isRec(result.usage) ? num(result.usage.cost) : 0;
	}
}

export function analyze(sessions: SessionFile[], sinceMs: number): Metrics {
	const metrics: Metrics = {
		sessions: 0,
		userMessages: 0,
		toolCalls: 0,
		toolErrorTotal: 0,
		realToolErrors: 0,
		toolErrors: {},
		bashErrors: { benign: 0, timeout: 0, failure: 0 },
		repeatedFailures: 0,
		repeatedFailureExamples: [],
		totalCost: 0,
		costByModel: {},
		badStops: {},
		agents: {},
		corrections: 0,
		correctionExamples: [],
		invocations: {},
	};

	for (const session of sessions) {
		let active = false;
		const calls = new Map<string, Rec>();
		const failingCommands = new Map<string, number>();
		for (const entry of session.entries) {
			if (!isRec(entry) || entry.type !== "message" || !isRec(entry.message)) continue;
			const time = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
			if (!(time >= sinceMs)) continue;
			const message = entry.message;

			if (message.role === "user") {
				active = true;
				metrics.userMessages += 1;
				const text = userText(message);
				const name = invocation(text);
				if (name) bump(metrics.invocations, name);
				else if (isCorrection(text)) {
					metrics.corrections += 1;
					if (metrics.correctionExamples.length < MAX_EXAMPLES) {
						metrics.correctionExamples.push({ project: session.project, text: text.trim().slice(0, 160) });
					}
				}
			} else if (message.role === "assistant") {
				active = true;
				const cost = isRec(message.usage) && isRec(message.usage.cost) ? num(message.usage.cost.total) : 0;
				bump(metrics.costByModel, `${message.provider}/${message.model}`, cost);
				metrics.totalCost += cost;
				if (BAD_STOPS.has(String(message.stopReason))) bump(metrics.badStops, String(message.stopReason));
				for (const part of Array.isArray(message.content) ? message.content : []) {
					if (!isRec(part) || part.type !== "toolCall" || typeof part.id !== "string") continue;
					calls.set(part.id, part);
					const path = isRec(part.arguments) ? part.arguments.path : undefined;
					const skill = part.name === "read" && typeof path === "string" ? path.match(/\/([\w.-]+)\/SKILL\.md$/) : null;
					if (skill) bump(metrics.invocations, `skill:${skill[1]}`);
				}
			} else if (message.role === "toolResult") {
				active = true;
				metrics.toolCalls += 1;
				if (message.isError) {
					metrics.toolErrorTotal += 1;
					bump(metrics.toolErrors, String(message.toolName));
					if (message.toolName !== "bash") {
						metrics.realToolErrors += 1;
					} else {
						const kind = classifyBashError(userText(message));
						metrics.bashErrors[kind] += 1;
						if (kind === "failure") {
							metrics.realToolErrors += 1;
							const toolCall = typeof message.toolCallId === "string" ? calls.get(message.toolCallId) : undefined;
							const command = isRec(toolCall?.arguments) ? toolCall.arguments.command : undefined;
							if (typeof command === "string") failingCommands.set(command, (failingCommands.get(command) ?? 0) + 1);
						}
					}
				}
				if (message.toolName === "subagent") recordSubagent(metrics, message.details);
			}
		}
		if (active) metrics.sessions += 1;
		for (const [command, count] of failingCommands) {
			if (count < 2) continue;
			metrics.repeatedFailures += count - 1;
			if (metrics.repeatedFailureExamples.length < MAX_EXAMPLES) {
				metrics.repeatedFailureExamples.push(`${command.replace(/\s+/g, " ").slice(0, 100)} (×${count})`);
			}
		}
	}
	return metrics;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const money = (value: number) => `$${value.toFixed(2)}`;
const top = (map: Record<string, number>, limit: number, fmt: (v: number) => string = String) =>
	Object.entries(map)
		.sort((a, b) => b[1] - a[1])
		.slice(0, limit)
		.map(([key, value]) => `  ${key}: ${fmt(value)}`);

export function formatRetro(metrics: Metrics, days: number, previous?: Metrics): string {
	const lines = [
		`pi-retro · last ${days} days · ${metrics.sessions} sessions · ${metrics.userMessages} user messages · ${money(metrics.totalCost)}`,
	];
	const section = (title: string, body: string[]) => {
		if (body.length > 0) lines.push("", title, ...body);
	};

	if (previous) {
		section("Trend vs previous run", [
			`  cost ${money(previous.totalCost)} → ${money(metrics.totalCost)}`,
			`  corrections ${previous.corrections} → ${metrics.corrections}`,
			`  real tool errors ${previous.realToolErrors ?? previous.toolErrorTotal} → ${metrics.realToolErrors}`,
		]);
	}
	section("Cost by model", top(metrics.costByModel, 8, money));
	section("Failed or truncated responses", top(metrics.badStops, 3));
	section(
		`Tool errors (${metrics.toolErrorTotal} of ${metrics.toolCalls} calls)`,
		[
			...top(metrics.toolErrors, 6),
			`  bash: ${metrics.bashErrors.failure} real · ${metrics.bashErrors.benign} benign · ${metrics.bashErrors.timeout} timeout/aborted`,
		],
	);
	section(
		`Failing commands retried unchanged (${metrics.repeatedFailures} extra attempts)`,
		metrics.repeatedFailureExamples.map((example) => `  ${example}`),
	);
	section(
		"Subagents (runs · failures · truncated · cost)",
		Object.entries(metrics.agents)
			.sort((a, b) => b[1].cost - a[1].cost)
			.map(([name, s]) => `  ${name}: ${s.runs} · ${s.failures} · ${s.truncated} · ${money(s.cost)}`),
	);
	section(
		`User corrections (${metrics.corrections})`,
		metrics.correctionExamples.map((example) => `  "${example.text}" (${example.project})`),
	);
	section("Skill and command use", top(metrics.invocations, 10));
	return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Filesystem
// ---------------------------------------------------------------------------

export function loadSessions(sessionsDir: string): SessionFile[] {
	if (!existsSync(sessionsDir)) return [];
	return readdirSync(sessionsDir, { withFileTypes: true })
		.filter((dir) => dir.isDirectory())
		.flatMap((dir) =>
			readdirSync(join(sessionsDir, dir.name))
				.filter((file) => file.endsWith(".jsonl"))
				.map((file) => {
					const entries = readFileSync(join(sessionsDir, dir.name, file), "utf8")
						.split("\n")
						.flatMap((line) => {
							try {
								return line.trim() ? [JSON.parse(line) as unknown] : [];
							} catch {
								return [];
							}
						});
					const header = entries.find((entry) => isRec(entry) && entry.type === "session");
					const project = isRec(header) && typeof header.cwd === "string" ? header.cwd : dir.name;
					return { project, entries };
				}),
		);
}

export function appendHistory(file: string, metrics: Metrics, now: number) {
	mkdirSync(dirname(file), { recursive: true });
	const { correctionExamples: _examples, repeatedFailureExamples: _repeats, ...snapshot } = metrics;
	appendFileSync(file, `${JSON.stringify({ at: new Date(now).toISOString(), ...snapshot })}\n`);
}

export function readLastSnapshot(file: string): Metrics | undefined {
	if (!existsSync(file)) return undefined;
	const last = readFileSync(file, "utf8").trim().split("\n").pop();
	try {
		return last ? ({ correctionExamples: [], repeatedFailureExamples: [], ...JSON.parse(last) } as Metrics) : undefined;
	} catch {
		return undefined;
	}
}

// ---------------------------------------------------------------------------
// Extension entry point
// ---------------------------------------------------------------------------

const AGENT_DIR = join(homedir(), ".pi", "agent");
const HISTORY_FILE = join(AGENT_DIR, "retro", "history.jsonl");
const BACKLOG_FILE = join(AGENT_DIR, "retro", "backlog.md");

export function proposalPrompt(report: string): string {
	return [
		"Here is a pi-retro report on my recent Pi sessions:",
		"",
		report,
		"",
		`Draft improvement items for my Pi setup and append them to ${BACKLOG_FILE}.`,
		"For each item: the problem, the evidence from this report, and the smallest fix (skill text, agent model, extension, or config).",
		"Rank by impact. Do not apply any change; I will approve items first. Changes to extensions must be test-first.",
		"Read the sessions under ~/.pi/agent/sessions only where you need concrete evidence for an item.",
	].join("\n");
}

export default function piRetroExtension(pi: ExtensionAPI) {
	pi.registerCommand("pi-retro", {
		description: "Measure recent sessions (cost, failures, corrections); `propose` drafts backlog items",
		handler: async (args, ctx) => {
			const tokens = args.trim().split(/\s+/).filter(Boolean);
			const days = Number(tokens.find((token) => /^\d+$/.test(token)) ?? 14);
			const metrics = analyze(loadSessions(join(AGENT_DIR, "sessions")), Date.now() - days * 86_400_000);
			const report = formatRetro(metrics, days, readLastSnapshot(HISTORY_FILE));
			appendHistory(HISTORY_FILE, metrics, Date.now());

			if (tokens.includes("propose")) {
				pi.sendUserMessage(proposalPrompt(report), { deliverAs: "followUp" });
				return;
			}
			pi.sendMessage({ customType: "pi-retro", content: report, display: true }, { triggerTurn: false });
		},
	});
}
