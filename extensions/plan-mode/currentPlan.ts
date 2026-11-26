import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { extractMarkdownPlanSteps, type PlanStep } from "./utils.js";

export const CURRENT_PLAN_PATH = join("docs", "plans", "current.md");

/** Read the project's canonical Markdown plan, if one is available. */
export function loadCurrentPlanSteps(cwd: string): PlanStep[] {
	const path = join(cwd, CURRENT_PLAN_PATH);
	if (!existsSync(path)) return [];
	const markdown = readFileSync(path, "utf8");
	return extractMarkdownPlanSteps(markdown);
}

/** Prefer live session state; use the repository plan only as an empty-state fallback. */
export function resolveCurrentPlanSteps(sessionSteps: PlanStep[], cwd: string): PlanStep[] {
	return sessionSteps.length > 0 ? sessionSteps : loadCurrentPlanSteps(cwd);
}
