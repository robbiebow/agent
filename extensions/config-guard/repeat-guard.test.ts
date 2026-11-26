import { describe, expect, it } from "vitest";

import { RepeatGuard } from "./repeat-guard.ts";

const CMD = "docker cp seed.pl ref:/tmp/";

function failTwice(guard: RepeatGuard, command = CMD, error = "Error: No such container") {
	guard.recordBash(command, true, error);
	guard.recordBash(command, true, error);
}

describe("RepeatGuard", () => {
	it("allows a command that has not failed", () => {
		expect(new RepeatGuard().check(CMD)).toBeUndefined();
	});

	it("allows a retry after a single failure", () => {
		const guard = new RepeatGuard();
		guard.recordBash(CMD, true, "boom");
		expect(guard.check(CMD)).toBeUndefined();
	});

	it("blocks a third unchanged run after two identical failures", () => {
		const guard = new RepeatGuard();
		failTwice(guard);
		expect(guard.check(CMD)).toMatch(/failed twice with the same error/);
	});

	it("ignores surrounding whitespace when comparing commands", () => {
		const guard = new RepeatGuard();
		failTwice(guard);
		expect(guard.check(`  ${CMD}\n`)).toBeDefined();
	});

	it("allows a different command", () => {
		const guard = new RepeatGuard();
		failTwice(guard);
		expect(guard.check("docker ps")).toBeUndefined();
	});

	it("does not block when the two errors differ", () => {
		const guard = new RepeatGuard();
		guard.recordBash(CMD, true, "error A");
		guard.recordBash(CMD, true, "error B");
		expect(guard.check(CMD)).toBeUndefined();
	});

	it("resets after the command succeeds", () => {
		const guard = new RepeatGuard();
		failTwice(guard);
		guard.recordBash(CMD, false, "ok");
		guard.recordBash(CMD, true, "Error: No such container");
		expect(guard.check(CMD)).toBeUndefined();
	});

	it("resets after a file write or edit, so rerunning tests after a fix is allowed", () => {
		const guard = new RepeatGuard();
		failTwice(guard);
		guard.recordFileChange();
		expect(guard.check(CMD)).toBeUndefined();
	});
});
