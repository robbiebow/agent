import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { loadCurrentPlanSteps, resolveCurrentPlanSteps } from "./currentPlan.ts";

const tempDirs: string[] = [];

function projectWithCurrentPlan(markdown: string): string {
	const cwd = mkdtempSync(join(tmpdir(), "plan-mode-"));
	tempDirs.push(cwd);
	mkdirSync(join(cwd, "docs", "plans"), { recursive: true });
	writeFileSync(join(cwd, "docs", "plans", "current.md"), markdown);
	return cwd;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("loadCurrentPlanSteps", () => {
	it("returns no steps when the project has no canonical current-plan file", () => {
		const cwd = mkdtempSync(join(tmpdir(), "plan-mode-"));
		tempDirs.push(cwd);

		expect(loadCurrentPlanSteps(cwd)).toEqual([]);
	});

	it("loads the canonical current-plan file relative to the project cwd", () => {
		const cwd = projectWithCurrentPlan("Plan:\n- [x] Finished work\n- [ ] Remaining work\n");

		expect(loadCurrentPlanSteps(cwd)).toEqual([
			{ step: 1, text: "Finished work", completed: true },
			{ step: 2, text: "Remaining work", completed: false },
		]);
	});
});

describe("resolveCurrentPlanSteps", () => {
	it("prefers session steps and falls back to the repository plan only when empty", () => {
		const cwd = projectWithCurrentPlan("Plan:\n- [ ] Repository step\n");
		const sessionSteps = [{ step: 1, text: "Session step", completed: false }];

		expect(resolveCurrentPlanSteps(sessionSteps, cwd)).toBe(sessionSteps);
		expect(resolveCurrentPlanSteps([], cwd)).toEqual([
			{ step: 1, text: "Repository step", completed: false },
		]);
	});
});
