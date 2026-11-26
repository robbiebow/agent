/**
 * Blocks a bash command that already failed twice in a row with identical output,
 * until something changes (a write/edit, or the command succeeds).
 */
interface Failure {
	error: string;
	count: number;
}

export class RepeatGuard {
	private failures = new Map<string, Failure>();

	recordBash(command: string, isError: boolean, output: string): void {
		const key = command.trim();
		if (!isError) {
			this.failures.delete(key);
			return;
		}
		const previous = this.failures.get(key);
		const count = previous && previous.error === output ? previous.count + 1 : 1;
		this.failures.set(key, { error: output, count });
	}

	recordFileChange(): void {
		this.failures.clear();
	}

	/** Returns a block reason, or undefined when the command may run. */
	check(command: string): string | undefined {
		const failure = this.failures.get(command.trim());
		if (!failure || failure.count < 2) return undefined;
		return "this command failed twice with the same error and nothing has changed since. Diagnose the error and change something (inputs, approach, code) instead of rerunning it unchanged.";
	}
}
