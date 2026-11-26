import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
	analyze,
	appendHistory,
	formatRetro,
	loadSessions,
	proposalPrompt,
	readLastSnapshot,
	type SessionFile,
} from "./index.ts";

const NOW = Date.parse("2026-11-18T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const user = (text: string, ts = NOW - DAY) => ({
	type: "message",
	timestamp: new Date(ts).toISOString(),
	message: { role: "user", content: [{ type: "text", text }] },
});
const assistant = (model: string, cost: number, stopReason = "stop", ts = NOW - DAY) => ({
	type: "message",
	timestamp: new Date(ts).toISOString(),
	message: { role: "assistant", provider: "p", model, stopReason, usage: { cost: { total: cost } }, content: [] },
});
const toolResult = (toolName: string, isError: boolean, details?: unknown) => ({
	type: "message",
	timestamp: new Date(NOW - DAY).toISOString(),
	message: { role: "toolResult", toolName, isError, content: [], details },
});
const subagentResult = (results: unknown[]) => toolResult("subagent", false, { mode: "chain", results });
const session = (project: string, entries: unknown[]): SessionFile => ({ project, entries });

let callId = 0;
/** An assistant tool call followed by its result. */
function call(toolName: string, args: Record<string, unknown>, result: { isError?: boolean; text?: string } = {}) {
	const id = `c${++callId}`;
	const ts = new Date(NOW - DAY).toISOString();
	return [
		{
			type: "message",
			timestamp: ts,
			message: { role: "assistant", provider: "p", model: "m", stopReason: "toolUse", usage: { cost: { total: 0 } }, content: [{ type: "toolCall", id, name: toolName, arguments: args }] },
		},
		{
			type: "message",
			timestamp: ts,
			message: { role: "toolResult", toolCallId: id, toolName, isError: result.isError ?? false, content: [{ type: "text", text: result.text ?? "" }] },
		},
	];
}

describe("analyze", () => {
	it("counts only sessions with activity inside the window", () => {
		const metrics = analyze(
			[session("a", [assistant("m", 1)]), session("b", [assistant("m", 1, "stop", NOW - 30 * DAY)])],
			NOW - 14 * DAY,
		);
		expect(metrics.sessions).toBe(1);
		expect(metrics.costByModel).toEqual({ "p/m": 1 });
	});

	it("sums cost per model and counts bad stop reasons", () => {
		const metrics = analyze(
			[
				session("a", [
					assistant("big", 0.5),
					assistant("big", 0.25, "length"),
					assistant("small", 0.01, "error"),
					assistant("small", 0.01, "aborted"),
					assistant("small", 0.01, "toolUse"),
				]),
			],
			0,
		);
		expect(metrics.costByModel).toEqual({ "p/big": 0.75, "p/small": 0.03 });
		expect(metrics.totalCost).toBeCloseTo(0.78);
		expect(metrics.badStops).toEqual({ length: 1, error: 1, aborted: 1 });
	});

	it("counts tool errors per tool", () => {
		const metrics = analyze(
			[session("a", [toolResult("bash", true), toolResult("bash", true), toolResult("edit", true), toolResult("read", false)])],
			0,
		);
		expect(metrics.toolErrors).toEqual({ bash: 2, edit: 1 });
		expect(metrics.toolCalls).toBe(4);
	});

	it("aggregates subagent runs, failures and cost per agent", () => {
		const metrics = analyze(
			[
				session("a", [
					subagentResult([
						{ agent: "scout", exitCode: 0, stopReason: "stop", usage: { cost: 0.1 } },
						{ agent: "builder", exitCode: 0, stopReason: "length", usage: { cost: 0.4 } },
						{ agent: "builder", exitCode: 1, usage: { cost: 0.2 } },
						{ agent: "builder", exitCode: -1, usage: { cost: 0 } },
					]),
				]),
			],
			0,
		);
		expect(metrics.agents).toEqual({
			scout: { runs: 1, failures: 0, truncated: 0, cost: 0.1 },
			builder: { runs: 2, failures: 2, truncated: 1, cost: 0.6000000000000001 },
		});
	});

	it("detects user corrections and keeps short examples", () => {
		const metrics = analyze(
			[
				session("a", [
					user("No, that's wrong. Use the other file."),
					user("Pi, you said there were no models but there are"),
					user("Actually revert that"),
					user("Thanks, looks great"),
					user("Don't touch the lockfile"),
				]),
			],
			0,
		);
		expect(metrics.corrections).toBe(4);
		expect(metrics.correctionExamples[0]).toEqual({ project: "a", text: "No, that's wrong. Use the other file." });
		expect(metrics.userMessages).toBe(5);
	});

	it("counts explicit skill and prompt-template invocations", () => {
		const metrics = analyze(
			[
				session("a", [
					user('<skill name="build" location="/x/SKILL.md">body</skill>'),
					user("/skill:review the diff"),
					user("/tdd add a parser"),
					user("/tdd another"),
					user("plain text"),
				]),
			],
			0,
		);
		expect(metrics.invocations).toEqual({ "skill:build": 1, "skill:review": 1, "/tdd": 2 });
	});

	it("tolerates malformed entries", () => {
		const metrics = analyze([session("a", [null, 3, { type: "message" }, { type: "message", message: {} }])], 0);
		expect(metrics.sessions).toBe(0);
	});
});

describe("formatRetro", () => {
	const base = analyze([session("a", [assistant("m", 1, "length"), toolResult("bash", true), user("No, wrong")])], 0);

	it("summarises cost, failures and corrections", () => {
		const report = formatRetro(base, 14);
		expect(report).toContain("pi-retro · last 14 days · 1 sessions");
		expect(report).toContain("$1.00");
		expect(report).toContain("length: 1");
		expect(report).toContain("bash: 1");
		expect(report).toContain('"No, wrong"');
	});

	it("shows trends against the previous snapshot", () => {
		const report = formatRetro(base, 14, { ...base, totalCost: 2, corrections: 0, realToolErrors: 3 });
		expect(report).toContain("Trend vs previous run");
		expect(report).toContain("cost $2.00 → $1.00");
		expect(report).toContain("corrections 0 → 1");
		expect(report).toContain("real tool errors 3 → 1");
	});
});

describe("filesystem", () => {
	it("loads sessions from per-project folders, skipping unreadable lines", () => {
		const root = mkdtempSync(join(tmpdir(), "pi-retro-"));
		mkdirSync(join(root, "--home-x-proj--"));
		writeFileSync(
			join(root, "--home-x-proj--", "s.jsonl"),
			`${JSON.stringify({ type: "session", cwd: "/home/x/proj" })}\nnot json\n${JSON.stringify(user("hi"))}\n`,
		);
		writeFileSync(join(root, "--home-x-proj--", "notes.txt"), "ignored");

		const sessions = loadSessions(root);
		expect(sessions).toHaveLength(1);
		expect(sessions[0].project).toBe("/home/x/proj");
		expect(sessions[0].entries).toHaveLength(2);
	});

	it("appends snapshots and reads back the latest one", () => {
		const file = join(mkdtempSync(join(tmpdir(), "pi-retro-")), "retro", "history.jsonl");
		expect(readLastSnapshot(file)).toBeUndefined();

		const metrics = analyze([session("a", [assistant("m", 1)])], 0);
		appendHistory(file, metrics, NOW);
		appendHistory(file, { ...metrics, totalCost: 5 }, NOW + 1);

		expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(2);
		expect(readLastSnapshot(file)?.totalCost).toBe(5);
	});
});

describe("proposalPrompt", () => {
	it("includes the report and forbids applying changes before approval", () => {
		const prompt = proposalPrompt("REPORT-BODY");
		expect(prompt).toContain("REPORT-BODY");
		expect(prompt).toContain("retro/backlog.md");
		expect(prompt).toContain("Do not apply any change");
	});
});

describe("bash error classification", () => {
	const bash = (command: string, text: string) => call("bash", { command }, { isError: true, text });

	it("separates benign exits, timeouts and real failures", () => {
		const metrics = analyze(
			[
				session("a", [
					...bash("rg foo", "(no output)\n\nCommand exited with code 1"),
					...bash("ls; grep x y", "a\nb\n\nCommand exited with code 1"),
					...bash("npm run dev", "ready\n\nCommand exited with code 143"),
					...bash("curl big", "50%\nCommand aborted"),
					...bash("cd /nope", "bash: cd: /nope: No such file or directory\n\nCommand exited with code 1"),
					...bash("git commit -m x", "fatal: unable to auto-detect email address\n\nCommand exited with code 128"),
				]),
			],
			0,
		);
		expect(metrics.bashErrors).toEqual({ benign: 2, timeout: 2, failure: 2 });
		expect(metrics.realToolErrors).toBe(2);
	});

	it("counts identical failing commands retried within a session", () => {
		const failing = () => bash("pnpm e2e", "Error: browser missing\n\nCommand exited with code 1");
		const metrics = analyze([session("a", [...failing(), ...failing(), ...failing()]), session("b", [...failing()])], 0);
		expect(metrics.repeatedFailures).toBe(2);
		expect(metrics.repeatedFailureExamples).toEqual(["pnpm e2e (×3)"]);
	});

	it("counts non-bash tool errors as real", () => {
		const metrics = analyze([session("a", [...call("edit", { path: "x" }, { isError: true, text: "no match" })])], 0);
		expect(metrics.realToolErrors).toBe(1);
	});

	it("uses real errors in the trend and shows the bash breakdown", () => {
		const metrics = analyze([session("a", [...bash("rg x", "(no output)\nCommand exited with code 1")])], 0);
		const report = formatRetro(metrics, 14, { ...metrics, realToolErrors: 4 });
		expect(report).toContain("real tool errors 4 → 0");
		expect(report).toContain("bash: 0 real · 1 benign · 0 timeout/aborted");
	});
});

describe("automatic skill loads", () => {
	it("counts reads of SKILL.md files as skill use", () => {
		const metrics = analyze(
			[
				session("a", [
					...call("read", { path: "/home/u/.pi/agent/skills/build/SKILL.md" }),
					...call("read", { path: "/home/u/.pi/agent/skills/build/SKILL.md" }),
					...call("read", { path: "/home/u/.pi/agent/skills/graphify/references/x.md" }),
					...call("read", { path: "/home/u/src/SKILL.mdx" }),
				]),
			],
			0,
		);
		expect(metrics.invocations).toEqual({ "skill:build": 2 });
	});
});
