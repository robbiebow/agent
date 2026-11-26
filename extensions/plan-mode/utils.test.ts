import { describe, expect, it } from "vitest";

import {
	cleanStepText,
	detectQuestions,
	extractDoneSteps,
	extractMarkdownPlanSteps,
	extractPlanSteps,
	isSafeCommand,
	markCompletedSteps,
	type PlanStep,
} from "./utils.ts";

describe("isSafeCommand", () => {
	it.each(["ls -la", "rg foo src", "git status", "git log --oneline", "cat a.txt | wc -l", "sed -n 1,5p f"])(
		"allows read-only command: %s",
		(command) => {
			expect(isSafeCommand(command)).toBe(true);
		},
	);

	it.each([
		"rm -rf dist",
		"echo hi > file.txt",
		"cat a >> b",
		"git commit -m x",
		"git push",
		"npm install left-pad",
		"sudo ls",
		"ls && rm x",
		"sed -i s/a/b/ f",
		"vim notes.md",
	])("blocks mutating command: %s", (command) => {
		expect(isSafeCommand(command)).toBe(false);
	});

	it("blocks commands that are not on the allowlist", () => {
		expect(isSafeCommand("python script.py")).toBe(false);
	});
});

describe("cleanStepText", () => {
	it("strips markdown and leading action verbs, then capitalizes", () => {
		expect(cleanStepText("**Run the** `tests` for auth")).toBe("Tests for auth");
		expect(cleanStepText("create   config  loader")).toBe("Config loader");
	});

	it("caps long steps at 60 characters", () => {
		const cleaned = cleanStepText(`Refactor ${"x".repeat(80)}`);
		expect(cleaned).toHaveLength(60);
		expect(cleaned.endsWith("...")).toBe(true);
	});
});

describe("extractPlanSteps", () => {
	it("returns nothing without a Plan: header", () => {
		expect(extractPlanSteps("1. Read the module\n2. Fix the bug")).toEqual([]);
	});

	it("extracts numbered steps after the header and skips code-like lines", () => {
		const message = [
			"Some analysis.",
			"",
			"**Plan:**",
			"1. Read the existing auth module",
			"2) Fix token expiry check",
			"3. `npm test`",
			"4. Add regression tests for expiry",
		].join("\n");

		expect(extractPlanSteps(message)).toEqual([
			{ step: 1, text: "Existing auth module", completed: false },
			{ step: 2, text: "Fix token expiry check", completed: false },
			{ step: 3, text: "Regression tests for expiry", completed: false },
		]);
	});
});

describe("extractMarkdownPlanSteps", () => {
	it("reads checked and unchecked tasks from the current-plan checklist", () => {
		const markdown = [
			"# Current plan",
			"",
			"Plan:",
			"- [x] Complete M3 feature slices",
			"- [ ] Run the M3 milestone gate",
			"* [X] Update the status document",
		].join("\n");

		expect(extractMarkdownPlanSteps(markdown)).toEqual([
			{ step: 1, text: "Complete M3 feature slices", completed: true },
			{ step: 2, text: "Run the M3 milestone gate", completed: false },
			{ step: 3, text: "Update the status document", completed: true },
		]);
	});
});

describe("step completion", () => {
	it("finds [DONE:n] markers case-insensitively", () => {
		expect(extractDoneSteps("did it [DONE:1] and [done:3]")).toEqual([1, 3]);
	});

	it("marks matching steps once and counts only new completions", () => {
		const steps: PlanStep[] = [
			{ step: 1, text: "a", completed: false },
			{ step: 2, text: "b", completed: true },
		];
		expect(markCompletedSteps("[DONE:1] [DONE:2] [DONE:9]", steps)).toBe(1);
		expect(steps.map((s) => s.completed)).toEqual([true, true]);
		expect(markCompletedSteps("[DONE:1]", steps)).toBe(0);
	});
});

describe("detectQuestions", () => {
	it("returns nothing for a message without clarifying intent", () => {
		expect(detectQuestions("Plan:\n1. Read the code\n2. Fix the bug")).toEqual([]);
	});

	it("extracts questions from a Clarifying Questions section", () => {
		const message = [
			"**Clarifying Questions:**",
			"1. Should the cache be per-user or global?",
			"2. What TTL do you want for sessions?",
		].join("\n");
		expect(detectQuestions(message)).toEqual([
			"Should the cache be per-user or global?",
			"What TTL do you want for sessions?",
		]);
	});

	it("falls back to question lines when intent is phrased in prose", () => {
		const message = "I need more information first.\n- Which database are you using today?";
		expect(detectQuestions(message)).toEqual(["Which database are you using today?"]);
	});

	it("returns at most five questions", () => {
		const lines = Array.from({ length: 8 }, (_, i) => `${i + 1}. Is option number ${i} acceptable?`);
		expect(detectQuestions(["**Clarifying Questions:**", ...lines].join("\n"))).toHaveLength(5);
	});
});
