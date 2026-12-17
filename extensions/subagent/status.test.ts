import { describe, expect, it } from "vitest";

import { SubagentProgressTracker, formatSubagentStatus } from "./status.ts";
import { formatDuration } from "./duration.ts";

describe("formatSubagentStatus", () => {
	it("returns undefined when nothing is running", () => {
		expect(formatSubagentStatus({ running: 0, total: 0, done: 0, workers: [] })).toBeUndefined();
	});

	it("uses the singular noun for one running worker", () => {
		expect(formatSubagentStatus({ running: 1, total: 1, done: 0, workers: [] })).toBe("1 subagent running");
	});

	it("uses the plural noun for several running workers", () => {
		expect(formatSubagentStatus({ running: 3, total: 3, done: 0, workers: [] })).toBe(
			"3 subagents running",
		);
	});

	it("shows progress when a batch has more than one worker", () => {
		expect(formatSubagentStatus({ running: 2, total: 4, done: 1, workers: [] })).toBe(
			"2 subagents running (1/4 done)",
		);
	});

	it("hides progress for a single-worker run", () => {
		expect(formatSubagentStatus({ running: 1, total: 1, done: 0, workers: [] })).not.toContain("done");
	});

	it("appends agent, model, turns, and elapsed time for a running worker", () => {
		expect(
			formatSubagentStatus({
				running: 1,
				total: 1,
				done: 0,
				workers: [{ agent: "scout", model: "glm-5.3", turns: 3, elapsedMs: 45_000 }],
			}),
		).toBe("1 subagent running: scout (glm-5.3) 3t 45s");
	});

	it("omits the model when it is not yet known", () => {
		expect(
			formatSubagentStatus({
				running: 1,
				total: 1,
				done: 0,
				workers: [{ agent: "scout", model: undefined, turns: 0, elapsedMs: 2_000 }],
			}),
		).toBe("1 subagent running: scout 0t 2s");
	});

	it("shortens provider-prefixed model ids", () => {
		expect(
			formatSubagentStatus({
				running: 1,
				total: 1,
				done: 0,
				workers: [{ agent: "worker", model: "neuralwatt/glm-5.3", turns: 1, elapsedMs: 1_000 }],
			}),
		).toBe("1 subagent running: worker (glm-5.3) 1t 1s");
	});

	it("joins details of multiple running workers with a comma", () => {
		expect(
			formatSubagentStatus({
				running: 2,
				total: 4,
				done: 1,
				workers: [
					{ agent: "scout", model: "glm-5.3", turns: 2, elapsedMs: 45_000 },
					{ agent: "worker", model: "glm-5.3", turns: 5, elapsedMs: 72_000 },
				],
			}),
		).toBe(
			"2 subagents running (1/4 done): scout (glm-5.3) 2t 45s, worker (glm-5.3) 5t 1m12s",
		);
	});
});

describe("formatDuration", () => {
	it("formats seconds below one minute", () => {
		expect(formatDuration(0)).toBe("0s");
		expect(formatDuration(45_000)).toBe("45s");
		expect(formatDuration(59_999)).toBe("59s");
	});

	it("formats minutes with zero-padded seconds", () => {
		expect(formatDuration(60_000)).toBe("1m00s");
		expect(formatDuration(72_000)).toBe("1m12s");
	});

	it("formats hours with zero-padded minutes", () => {
		expect(formatDuration(3_660_000)).toBe("1h01m");
		expect(formatDuration(7_200_000)).toBe("2h00m");
	});
});

describe("SubagentProgressTracker", () => {
	it("starts empty", () => {
		expect(new SubagentProgressTracker().snapshot()).toEqual({
			running: 0,
			total: 0,
			done: 0,
			workers: [],
		});
	});

	it("counts a started worker as running and snapshots its details", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 4);
		tracker.workerStarted("run-1", { agent: "scout", model: "glm-5.3" }, 1_000);
		expect(tracker.snapshot(4_000)).toEqual({
			running: 1,
			total: 4,
			done: 0,
			workers: [{ agent: "scout", model: "glm-5.3", turns: 0, elapsedMs: 3_000 }],
		});
	});

	it("updates turns and model for a running worker", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 1);
		const token = tracker.workerStarted("run-1", { agent: "scout" });
		tracker.workerUpdate("run-1", token, { model: "glm-5.3", turns: 2 });
		const snapshot = tracker.snapshot();
		expect(snapshot.workers[0]).toEqual({
			agent: "scout",
			model: "glm-5.3",
			turns: 2,
			elapsedMs: snapshot.workers[0].elapsedMs,
		});
	});

	it("moves a worker from running to done when it ends", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		const token = tracker.workerStarted("run-1", { agent: "scout" });
		tracker.workerStarted("run-1", { agent: "worker" });
		tracker.workerEnded("run-1", token);
		const snapshot = tracker.snapshot();
		expect(snapshot).toEqual({
			running: 1,
			total: 2,
			done: 1,
			workers: [snapshot.workers[0]],
		});
		expect(snapshot.workers[0].agent).toBe("worker");
	});

	it("does not double-count done when the same worker ends twice", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		const token = tracker.workerStarted("run-1", { agent: "scout" });
		tracker.workerEnded("run-1", token);
		tracker.workerEnded("run-1", token);
		expect(tracker.snapshot().done).toBe(1);
	});

	it("aggregates concurrent runs", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		tracker.workerStarted("run-1", { agent: "scout" });
		tracker.begin("run-2", 3);
		tracker.workerStarted("run-2", { agent: "worker" });
		tracker.workerStarted("run-2", { agent: "builder" });
		const snapshot = tracker.snapshot();
		expect(snapshot.running).toBe(3);
		expect(snapshot.total).toBe(5);
		expect(snapshot.workers.map((w) => w.agent).sort()).toEqual(["builder", "scout", "worker"]);
	});

	it("forgets a run once it ends", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 1);
		const token = tracker.workerStarted("run-1", { agent: "scout" });
		tracker.workerEnded("run-1", token);
		tracker.end("run-1");
		expect(tracker.snapshot()).toEqual({ running: 0, total: 0, done: 0, workers: [] });
	});

	it("ignores worker events for unknown runs", () => {
		const tracker = new SubagentProgressTracker();
		expect(tracker.workerStarted("missing", { agent: "scout" })).toBe("");
		tracker.workerEnded("missing", "1");
		tracker.workerUpdate("missing", "1", { turns: 1 });
		expect(tracker.snapshot()).toEqual({ running: 0, total: 0, done: 0, workers: [] });
	});

	it("ignores events for unknown worker tokens", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 1);
		tracker.workerStarted("run-1", { agent: "scout" });
		tracker.workerEnded("run-1", "bogus");
		tracker.workerUpdate("run-1", "bogus", { turns: 9 });
		const snapshot = tracker.snapshot();
		expect(snapshot.running).toBe(1);
		expect(snapshot.done).toBe(0);
		expect(snapshot.workers[0].turns).toBe(0);
	});

	it("ignores ending a run twice", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		tracker.workerStarted("run-1", { agent: "scout" });
		tracker.end("run-1");
		tracker.end("run-1");
		expect(tracker.snapshot()).toEqual({ running: 0, total: 0, done: 0, workers: [] });
	});

	it("clears everything", () => {
		const tracker = new SubagentProgressTracker();
		tracker.begin("run-1", 2);
		tracker.workerStarted("run-1", { agent: "scout" });
		tracker.begin("run-2", 2);
		tracker.workerStarted("run-2", { agent: "worker" });
		tracker.clear();
		expect(tracker.snapshot()).toEqual({ running: 0, total: 0, done: 0, workers: [] });
	});
});
