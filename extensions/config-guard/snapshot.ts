/**
 * Timestamped config snapshots, pruned per file. Shared by config-guard and
 * agent-models so every config rewrite can be undone.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export const SNAPSHOT_DIR = join(homedir(), ".pi", "agent", "snapshots");
const DEFAULT_KEEP = 10;

export interface SnapshotOptions {
	dir?: string;
	keep?: number;
	now?: number;
}

/** Copy `file` to `<dir>/<name>.<timestamp>` and keep only the newest `keep` copies of it. */
export function snapshotFile(file: string, options: SnapshotOptions = {}): string | undefined {
	if (!existsSync(file)) return undefined;
	const dir = options.dir ?? SNAPSHOT_DIR;
	const keep = options.keep ?? DEFAULT_KEEP;
	const name = basename(file);
	const stamp = new Date(options.now ?? Date.now()).toISOString().replace(/[:.]/g, "-");

	mkdirSync(dir, { recursive: true });
	let target = join(dir, `${name}.${stamp}`);
	for (let i = 1; existsSync(target); i++) target = join(dir, `${name}.${stamp}-${i}`);
	copyFileSync(file, target);

	const copies = readdirSync(dir)
		.filter((entry) => entry.startsWith(`${name}.`))
		.sort();
	for (const old of copies.slice(0, Math.max(0, copies.length - keep))) rmSync(join(dir, old));
	return target;
}
