/**
 * Live progress tracking for subagent workers, rendered in the footer status bar.
 */

export interface SubagentProgress {
	running: number;
	total: number;
	done: number;
}

interface RunProgress {
	total: number;
	running: number;
	done: number;
}

/**
 * Formats running-worker progress for the footer, or `undefined` when idle so
 * callers can clear the status entry.
 */
export function formatSubagentStatus(progress: SubagentProgress): string | undefined {
	if (progress.running <= 0) return undefined;
	const noun = progress.running === 1 ? "subagent" : "subagents";
	const done = progress.total > 1 && progress.done > 0 ? ` (${progress.done}/${progress.total} done)` : "";
	return `${progress.running} ${noun} running${done}`;
}

/**
 * Aggregates worker events across concurrent subagent tool invocations.
 * `begin`/`end` bracket one tool call, `workerStarted`/`workerEnded` bracket one
 * spawned `pi` process.
 */
export class SubagentProgressTracker {
	private runs = new Map<string, RunProgress>();

	begin(id: string, total: number): void {
		this.runs.set(id, { total: Math.max(0, total), running: 0, done: 0 });
	}

	workerStarted(id: string): void {
		const run = this.runs.get(id);
		if (!run) return;
		run.running += 1;
	}

	workerEnded(id: string): void {
		const run = this.runs.get(id);
		if (!run) return;
		if (run.running > 0) run.running -= 1;
		run.done = Math.min(run.done + 1, run.total);
	}

	end(id: string): void {
		this.runs.delete(id);
	}

	clear(): void {
		this.runs.clear();
	}

	snapshot(): SubagentProgress {
		const progress: SubagentProgress = { running: 0, total: 0, done: 0 };
		for (const run of this.runs.values()) {
			progress.running += run.running;
			progress.total += run.total;
			progress.done += run.done;
		}
		return progress;
	}
}
