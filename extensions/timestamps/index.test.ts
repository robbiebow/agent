import { describe, expect, it } from "vitest";

import { createStamper, formatTime } from "./index.ts";

const at = (iso: string) => () => new Date(iso);

describe("formatTime", () => {
	it("formats HH:MM:SS in local time", () => {
		expect(formatTime(new Date(2025, 0, 2, 3, 4, 5))).toBe("03:04:05");
	});
});

describe("createStamper", () => {
	it("prefixes user and assistant text with a dim time", () => {
		const stamp = createStamper(at("2025-01-02T03:04:05"));
		const out = stamp("hello", { messageType: "user", isStreaming: false });
		expect(out).toBe("`03:04:05` hello");
	});

	it("uses the persisted ISO timestamp when present", () => {
		const stamp = createStamper(at("2030-01-01T00:00:00"));
		const out = stamp("hi", { messageType: "assistant", isStreaming: false, timestamp: new Date(2025, 0, 2, 9, 8, 7).toISOString() });
		expect(out).toBe("`09:08:07` hi");
	});

	it("leaves streaming, thinking and other surfaces untouched", () => {
		const stamp = createStamper(at("2025-01-02T03:04:05"));
		expect(stamp("x", { messageType: "assistant", isStreaming: true })).toBe("x");
		expect(stamp("x", { messageType: "assistant-thinking", isStreaming: false })).toBe("x");
		expect(stamp("x", { messageType: "changelog", isStreaming: false })).toBe("x");
	});

	it("keeps the first-seen time stable across re-renders", () => {
		let t = new Date("2025-01-02T03:04:05");
		const stamp = createStamper(() => t);
		const first = stamp("same", { messageType: "user", isStreaming: false });
		t = new Date("2025-01-02T04:00:00");
		expect(stamp("same", { messageType: "user", isStreaming: false })).toBe(first);
	});
});
