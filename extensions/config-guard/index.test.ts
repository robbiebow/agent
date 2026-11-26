import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import configGuardExtension, { classifyToolCall, type Guard } from "./index.ts";
import { snapshotFile } from "./snapshot.ts";

const AGENT = "/home/u/.pi/agent";
const guard = (toolName: string, input: Record<string, unknown>, cwd = "/home/u/proj"): Guard | undefined =>
	classifyToolCall(toolName, input, { agentDir: AGENT, cwd, home: "/home/u" });

describe("destructive bash commands", () => {
	it.each([
		"rm -rf dist",
		"rm -r build",
		"rm -fr node_modules",
		"git push --force origin main",
		"git push -f",
		"git reset --hard HEAD~1",
		"git clean -fdx",
		"git branch -D feature",
		"git checkout -- .",
		"sudo apt remove x",
		"chmod -R 777 .",
		"dd if=/dev/zero of=/dev/sda",
		"mkfs.ext4 /dev/sdb1",
		'psql -c "DROP TABLE bugs"',
		"pnpm prisma migrate reset --force",
		"docker volume rm data",
		"docker system prune -a",
	])("asks before: %s", (command) => {
		expect(guard("bash", { command })?.kind).toBe("destructive");
	});

	it.each(["rm file.txt", "git push", "git status", "ls -la", "pnpm test", "grep -r rm src", "echo 'rm -rf' > notes.md"])(
		"allows: %s",
		(command) => {
			expect(guard("bash", { command })?.kind).not.toBe("destructive");
		},
	);
});

describe("protected config files", () => {
	it.each(["auth.json", "models.json", "settings.json", "mcp.json"])("guards write/edit of %s", (name) => {
		expect(guard("write", { path: `${AGENT}/${name}` })).toEqual({
			kind: "protected",
			reason: expect.stringContaining(name),
			files: [`${AGENT}/${name}`],
		});
		expect(guard("edit", { path: `${AGENT}/${name}` })?.kind).toBe("protected");
	});

	it("resolves relative and ~ paths", () => {
		expect(guard("write", { path: "settings.json" }, AGENT)?.files).toEqual([`${AGENT}/settings.json`]);
		expect(guard("edit", { path: "~/.pi/agent/models.json" })?.files).toEqual([`${AGENT}/models.json`]);
	});

	it("ignores same-named files elsewhere", () => {
		expect(guard("write", { path: "/home/u/proj/settings.json" })).toBeUndefined();
		expect(guard("write", { path: "/home/u/proj/package.json" })).toBeUndefined();
	});

	it("guards bash commands that write a protected file", () => {
		expect(guard("bash", { command: "sed -i 's/a/b/' ~/.pi/agent/settings.json" })?.files).toEqual([
			`${AGENT}/settings.json`,
		]);
		expect(guard("bash", { command: "echo '{}' > models.json" }, AGENT)?.kind).toBe("protected");
		expect(
			guard("bash", { command: `node -e 'fs.writeFileSync("settings.json", x)'` }, AGENT)?.kind,
		).toBe("protected");
	});

	it("lets bash read protected files", () => {
		expect(guard("bash", { command: "cat ~/.pi/agent/settings.json | jq ." })).toBeUndefined();
		expect(guard("bash", { command: "rg model settings.json" }, AGENT)).toBeUndefined();
	});

	it("ignores read and other tools", () => {
		expect(guard("read", { path: `${AGENT}/auth.json` })).toBeUndefined();
		expect(guard("grep", { pattern: "x" })).toBeUndefined();
	});
});

describe("snapshotFile", () => {
	const setup = () => {
		const root = mkdtempSync(join(tmpdir(), "config-guard-"));
		const file = join(root, "settings.json");
		writeFileSync(file, '{"v":1}');
		return { root, file, dir: join(root, "snapshots") };
	};

	it("copies the file into a timestamped snapshot", () => {
		const { file, dir } = setup();
		const snapshot = snapshotFile(file, { dir, now: Date.parse("2026-11-18T12:00:00.000Z") });

		expect(snapshot).toBe(join(dir, "settings.json.2026-11-18T12-00-00-000Z"));
		expect(readFileSync(snapshot!, "utf8")).toBe('{"v":1}');
	});

	it("keeps only the newest N snapshots per file", () => {
		const { root, file, dir } = setup();
		const other = join(root, "models.json");
		writeFileSync(other, "{}");
		snapshotFile(other, { dir, now: 0 });
		for (let i = 1; i <= 5; i++) snapshotFile(file, { dir, now: i * 1000, keep: 3 });

		const names = readdirSync(dir).sort();
		expect(names.filter((n) => n.startsWith("settings.json."))).toEqual([
			"settings.json.1970-01-01T00-00-03-000Z",
			"settings.json.1970-01-01T00-00-04-000Z",
			"settings.json.1970-01-01T00-00-05-000Z",
		]);
		expect(names.filter((n) => n.startsWith("models.json."))).toHaveLength(1);
	});

	it("returns undefined and writes nothing when the file is missing", () => {
		const { root, dir } = setup();
		expect(snapshotFile(join(root, "absent.json"), { dir })).toBeUndefined();
		expect(existsSync(dir)).toBe(false);
	});

	it("keeps snapshots taken in the same millisecond distinct", () => {
		const { file, dir } = setup();
		mkdirSync(dir);
		const a = snapshotFile(file, { dir, now: 1 });
		const b = snapshotFile(file, { dir, now: 1 });
		expect(a).not.toBe(b);
		expect(readdirSync(dir)).toHaveLength(2);
	});
});

describe("repeat-failure block (extension wiring)", () => {
	type Handler = (event: Record<string, unknown>, ctx: Record<string, unknown>) => Promise<unknown>;
	function load() {
		const handlers: Record<string, Handler> = {};
		const pi = { on: (name: string, handler: Handler) => (handlers[name] = handler) };
		configGuardExtension(pi as unknown as ExtensionAPI);
		return handlers;
	}
	const ctx = { cwd: "/home/u/proj", hasUI: false };
	const bash = (command: string) => ({ toolName: "bash", input: { command } });
	const failed = (command: string, text: string) => ({ ...bash(command), isError: true, content: [{ type: "text", text }] });

	it("blocks the third unchanged run of a command that failed twice the same way", async () => {
		const h = load();
		for (let i = 0; i < 2; i++) {
			expect(await h.tool_call(bash("pnpm e2e"), ctx)).toBeUndefined();
			await h.tool_result(failed("pnpm e2e", "1 failed"), ctx);
		}
		expect(await h.tool_call(bash("pnpm e2e"), ctx)).toEqual({ block: true, reason: expect.stringMatching(/failed twice/) });
	});

	it("allows the rerun after an edit", async () => {
		const h = load();
		for (let i = 0; i < 2; i++) await h.tool_result(failed("pnpm e2e", "1 failed"), ctx);
		await h.tool_result({ toolName: "edit", input: { path: "src/a.ts" }, isError: false, content: [] }, ctx);
		expect(await h.tool_call(bash("pnpm e2e"), ctx)).toBeUndefined();
	});
});
