import { describe, expect, it } from "vitest";

import { createGate, isCodeChange, isTestRun, VERIFY_MESSAGE } from "./index.ts";

describe("isCodeChange", () => {
	it.each(["src/a.ts", "app/page.tsx", "lib/x.py", "main.go", "schema.prisma", "styles.css"])("counts %s", (path) => {
		expect(isCodeChange("edit", { path })).toBe(true);
		expect(isCodeChange("write", { path })).toBe(true);
	});

	it.each(["README.md", "docs/plan.md", "notes.txt", "CHANGELOG.rst"])("ignores docs: %s", (path) => {
		expect(isCodeChange("edit", { path })).toBe(false);
	});

	it("ignores tools that don't change files", () => {
		expect(isCodeChange("read", { path: "src/a.ts" })).toBe(false);
		expect(isCodeChange("bash", { command: "ls" })).toBe(false);
	});
});

describe("isTestRun", () => {
	it.each([
		"npx vitest --run",
		"corepack pnpm test",
		"pnpm run test:integration",
		"npm test",
		"cd apps/server && ../../node_modules/.bin/vitest run test/a.test.ts",
		"pytest -q",
		"go test ./...",
		"cargo test",
		"pnpm --filter web exec playwright test e2e/x.spec.ts",
		"yarn jest",
	])("recognises: %s", (command) => {
		expect(isTestRun("bash", { command })).toBe(true);
	});

	it.each(["ls test", "cat vitest.config.ts", "git log", "npm install"])("ignores: %s", (command) => {
		expect(isTestRun("bash", { command })).toBe(false);
	});
});

describe("gate", () => {
	it("asks for verification when code changed after the last test run", () => {
		const gate = createGate();
		gate.userPrompt();
		gate.toolCall("bash", { command: "pnpm test" });
		gate.toolCall("edit", { path: "src/a.ts" });
		expect(gate.beforeSettle()).toBe(VERIFY_MESSAGE);
	});

	it("stays quiet when tests ran after the last change", () => {
		const gate = createGate();
		gate.userPrompt();
		gate.toolCall("edit", { path: "src/a.ts" });
		gate.toolCall("bash", { command: "npx vitest --run" });
		expect(gate.beforeSettle()).toBeUndefined();
	});

	it("stays quiet for doc-only or read-only turns", () => {
		const gate = createGate();
		gate.userPrompt();
		gate.toolCall("edit", { path: "README.md" });
		gate.toolCall("read", { path: "src/a.ts" });
		expect(gate.beforeSettle()).toBeUndefined();
	});

	it("nudges at most once per user prompt, so it can never loop", () => {
		const gate = createGate();
		gate.userPrompt();
		gate.toolCall("write", { path: "src/a.ts" });
		expect(gate.beforeSettle()).toBe(VERIFY_MESSAGE);
		expect(gate.beforeSettle()).toBeUndefined();

		gate.userPrompt();
		gate.toolCall("write", { path: "src/b.ts" });
		expect(gate.beforeSettle()).toBe(VERIFY_MESSAGE);
	});

	it("forgets changes from earlier prompts", () => {
		const gate = createGate();
		gate.userPrompt();
		gate.toolCall("edit", { path: "src/a.ts" });
		gate.userPrompt();
		expect(gate.beforeSettle()).toBeUndefined();
	});

	it("can be disabled", () => {
		const gate = createGate();
		gate.userPrompt();
		gate.toolCall("edit", { path: "src/a.ts" });
		gate.setEnabled(false);
		expect(gate.beforeSettle()).toBeUndefined();
	});
});
