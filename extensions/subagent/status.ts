/**
 * Live progress tracking for subagent workers, rendered in the footer status bar.
 */

import { formatDuration } from "./duration.ts";

export interface SubagentWorkerInfo {
	agent: string;
	model?: string;
}

export interface WorkerSnapshot {
	agent: string;
	model?: string;
	turns: number;
	elapsedMs: number;
}

export interface SubagentProgress {
	running: number;
	total: number;
	done: number;
	workers: WorkerSnapshot[];
}

interface RunProgress {
	total: number;
	done: number;
	workers: Map<string, SubagentWorkerInfo & { turns: number; startedAt: number }>;
	nextWorkerId: number;
}

function shortModel(model: string): string {
	const slash = model.lastIndexOf("/");
	return slash >= 0 ? model.slice(slash + 1) : model;
}

function formatWorker(worker: WorkerSnapshot): string {
	const label = worker.model ? `${worker.agent} (${shortModel(worker.model)})` : worker.agent;
	return `${label} ${worker.turns}t ${formatDuration(worker.elapsedMs)}`;
}

/**
 * Formats running-worker progress for the footer, or `undefined` when idle so
 * callers can clear the status entry.
 */
export function formatSubagentStatus(progress: SubagentProgress): string | undefined {
	if (progress.running <= 0) return undefined;
	const noun = progress.running === 1 ? "subagent" : "subagents";
	const done = progress.total > 1 && progress.done > 0 ? ` (${progress.done}/${progress.total} done)` : "";
	const details = progress.workers.map(formatWorker).join(", ");
	const suffix = details ? `: ${details}` : "";
	return `${progress.running} ${noun} running${done}${suffix}`;
}

/**
 * Aggregates worker events across concurrent subagent tool invocations.
 * `begin`/`end` bracket one tool call, `workerStarted`/`workerEnded` bracket one
 * spawned `pi` process. `workerStarted` returns a token used to update or end
 * that specific worker.
 */
export class SubagentProgressTracker {
	private runs = new Map<string, RunProgress>();

	begin(id: string, total: number): void {
		this.runs.set(id, { total: Math.max(0, total), done: 0, workers: new Map(), nextWorkerId: 1 });
	}

	workerStarted(id: string, worker: SubagentWorkerInfo, now: number = Date.now()): string {
		const run = this.runs.get(id);
		if (!run) return "";
		const token = String(run.nextWorkerId++);
		run.workers.set(token, { ...worker, turns: 0, startedAt: now });
		return token;
	}

	workerUpdate(
		id: string,
		token: string,
		info: { model?: string; turns?: number },
	): void {
		const worker = this.runs.get(id)?.workers.get(token);
		if (!worker) return;
		if (info.model !== undefined) worker.model = info.model;
		if (info.turns !== undefined) worker.turns = info.turns;
	}

	workerEnded(id: string, token: string): void {
		const run = this.runs.get(id);
		if (!run) return;
		if (run.workers.delete(token)) run.done = Math.min(run.done + 1, run.total);
	}

	end(id: string): void {
		this.runs.delete(id);
	}

	clear(): void {
		this.runs.clear();
	}

	snapshot(now: number = Date.now()): SubagentProgress {
		const progress: SubagentProgress = { running: 0, total: 0, done: 0, workers: [] };
		for (const run of this.runs.values()) {
			progress.total += run.total;
			progress.done += run.done;
			for (const worker of run.workers.values()) {
				progress.workers.push({
					agent: worker.agent,
					model: worker.model,
					turns: worker.turns,
					elapsedMs: Math.max(0, now - worker.startedAt),
				});
			}
		}
		progress.running = progress.workers.length;
		return progress;
	}
}
