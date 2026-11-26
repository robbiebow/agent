import { describe, expect, it } from "vitest";

import {
	PER_TASK_OUTPUT_CAP,
	getFinalOutput,
	getResultOutput,
	isFailedResult,
	mapWithConcurrencyLimit,
	truncateParallelOutput,
	type ResultLike,
} from "./results.ts";

const assistant = (...texts: string[]) => ({
	role: "assistant" as const,
	content: texts.map((text) => ({ type: "text" as const, text })),
});

function result(overrides: Partial<ResultLike> = {}): ResultLike {
	return { exitCode: 0, stderr: "", messages: [], ...overrides } as ResultLike;
}

describe("getFinalOutput", () => {
	it("returns the first text part of the last assistant message", () => {
		const messages = [assistant("old"), { role: "user", content: "hi" }, assistant("new", "later")];
		expect(getFinalOutput(messages as never)).toBe("new");
	});

	it("returns an empty string when there is no assistant text", () => {
		expect(getFinalOutput([{ role: "user", content: "hi" }] as never)).toBe("");
	});
});

describe("isFailedResult", () => {
	it("treats a clean exit as success", () => {
		expect(isFailedResult(result())).toBe(false);
	});

	it.each([
		["non-zero exit", { exitCode: 1 }],
		["error stop", { stopReason: "error" }],
		["aborted stop", { stopReason: "aborted" }],
		["truncated output", { stopReason: "length" }],
	])("treats %s as failure", (_label, overrides) => {
		expect(isFailedResult(result(overrides))).toBe(true);
	});
});

describe("getResultOutput", () => {
	it("returns the final output on success, or a placeholder", () => {
		expect(getResultOutput(result({ messages: [assistant("done")] as never }))).toBe("done");
		expect(getResultOutput(result())).toBe("(no output)");
	});

	it("flags truncation so callers never mistake it for a complete answer", () => {
		const output = getResultOutput(result({ stopReason: "length", messages: [assistant("partial")] as never }));
		expect(output).toBe("[Output truncated: the model reached its maximum output tokens]\npartial");
	});

	it("prefers the error message, then stderr, on failure", () => {
		expect(getResultOutput(result({ exitCode: 1, errorMessage: "boom", stderr: "err" }))).toBe("boom");
		expect(getResultOutput(result({ exitCode: 1, stderr: "err" }))).toBe("err");
	});
});

describe("truncateParallelOutput", () => {
	it("leaves output within the cap untouched", () => {
		expect(truncateParallelOutput("short")).toBe("short");
	});

	it("caps output by bytes, not characters, and reports what was omitted", () => {
		const output = "é".repeat(PER_TASK_OUTPUT_CAP); // 2 bytes each
		const truncated = truncateParallelOutput(output);
		const [kept] = truncated.split("\n\n[Output truncated:");
		expect(Buffer.byteLength(kept, "utf8")).toBeLessThanOrEqual(PER_TASK_OUTPUT_CAP);
		expect(truncated).toContain(`${PER_TASK_OUTPUT_CAP} bytes omitted`);
	});
});

describe("mapWithConcurrencyLimit", () => {
	it("preserves input order and never exceeds the limit", async () => {
		let active = 0;
		let peak = 0;
		const output = await mapWithConcurrencyLimit([30, 10, 20, 5, 15], 2, async (delay, index) => {
			active++;
			peak = Math.max(peak, active);
			await new Promise((resolve) => setTimeout(resolve, delay));
			active--;
			return index;
		});
		expect(output).toEqual([0, 1, 2, 3, 4]);
		expect(peak).toBe(2);
	});

	it("returns an empty list for no items", async () => {
		expect(await mapWithConcurrencyLimit([], 4, async () => 1)).toEqual([]);
	});
});
