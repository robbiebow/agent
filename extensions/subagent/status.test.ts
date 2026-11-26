import { describe, expect, it } from "vitest";

import { SubagentProgressTracker, formatSubagentStatus } from "./status.ts";

describe("formatSubagentStatus", () => {
	it("returns undefined when nothing is running", () => {
		expect(formatSubagentStatus({ running: 0, total: 0, done: 0 })).toBeUndefined();
	});

	it("uses the singular noun for one running worker", () => {
		expect(formatSubagentStatus({ running: 1, total: 1, done: 0 })).toBe("1 subagent running");
	});

	it("uses the plural noun for several running workers", () => {
		expect(formatSubagentStatus({ running: 3, total: 3, done: 0 })).toBe("3 subagents running");
	});

	it("shows progress when a batch has more than one worker", () => {
		expect(formatSubagentStatus({ running: 2, total: 4, done: 1 })).toBe("2 subagents running (1/4 done)");
	});

	it("hides progress for a single-worker run", () => {
		expect(formatSubagentStatus({ running: 1, total: 1, done: 0 })).not.toContain("done");
	});
});

describe("SubagentProgressTracker", () => {
	it("starts empty", () => {
		expect(new SubagentProgressTracker().snapshot()).toEqual({ running: 0, total: 0, done: 0 });
	});

	it("counts a started worker as running", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 4);
		tracker.workerStarted("run-1");
		expect(tracker.snapshot()).toEqual({ running: 1, total: 4, done: 0 });
	});

	it("moves a worker from running to done when it ends", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		tracker.workerStarted("run-1");
		tracker.workerStarted("run-1");
		tracker.workerEnded("run-1");
		expect(tracker.snapshot()).toEqual({ running: 1, total: 2, done: 1 });
	});

	it("aggregates concurrent runs", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		tracker.workerStarted("run-1");
		tracker.begin("run-2", 3);
		tracker.workerStarted("run-2");
		tracker.workerStarted("run-2");
		expect(tracker.snapshot()).toEqual({ running: 3, total: 5, done: 0 });
	});

	it("forgets a run once it ends", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 1);
		tracker.workerStarted("run-1");
		tracker.workerEnded("run-1");
		tracker.end("run-1");
		expect(tracker.snapshot()).toEqual({ running: 0, total: 0, done: 0 });
	});

	it("ignores worker events for unknown runs", () => {
		const tracker = new SubagentProgressTracker();
		tracker.workerStarted("missing");
		tracker.workerEnded("missing");
		expect(tracker.snapshot()).toEqual({ running: 0, total: 0, done: 0 });
	});

	it("never reports negative running counts", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 1);
		tracker.workerEnded("run-1");
		tracker.workerEnded("run-1");
		expect(tracker.snapshot().running).toBe(0);
	});

	it("ignores ending a run twice", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		tracker.workerStarted("run-1");
		tracker.end("run-1");
		tracker.end("run-1");
		expect(tracker.snapshot()).toEqual({ running: 0, total: 0, done: 0 });
	});

	it("clears everything", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		tracker.workerStarted("run-1");
		tracker.begin("run-2", 2);
		tracker.workerStarted("run-2");
		tracker.clear();
		expect(tracker.snapshot()).toEqual({ running: 0, total: 0, done: 0 });
	});
});
