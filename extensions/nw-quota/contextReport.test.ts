import { describe, expect, it } from "vitest";

import {
  estimateTokens,
  extractPromptSections,
  summarizeTurns,
  formatContextReport,
  type SessionEntryLike,
} from "./contextReport.ts";

/** Minimal stand-in for pi's SessionEntry shapes used by the analyzer. */
const message = (role: string, body: Record<string, unknown>): SessionEntryLike => ({
  type: "message",
  message: { role, ...body },
});

const assistant = (
  model: string,
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number },
  stopReason = "stop",
) => message("assistant", { model, usage: { ...usage, totalTokens: 0 }, stopReason });

const systemEntry = (sections: Record<string, string>) =>
  message("system", { content: "", sections, toolsAdded: [] });

describe("estimateTokens", () => {
  it("approximates one token per four characters", () => {
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("a".repeat(4000))).toBe(1000);
  });

  it("rounds up so short strings never report zero", () => {
    expect(estimateTokens("a")).toBe(1);
    expect(estimateTokens("")).toBe(0);
  });
});

describe("summarizeTurns", () => {
  it("counts context as input + cacheRead + cacheWrite, not input alone", () => {
    // On a warm cache `input` is only the uncached remainder, so it understates reality.
    const [turn] = summarizeTurns([assistant("m", { input: 135, output: 212, cacheRead: 4480, cacheWrite: 0 })]);
    expect(turn?.contextTokens).toBe(4615);
    expect(turn?.outputTokens).toBe(212);
  });

  it("keeps every assistant turn that carries usage, in order", () => {
    const turns = summarizeTurns([
      assistant("m", { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 }),
      message("user", { content: "hi" }),
      assistant("m", { input: 20, output: 2, cacheRead: 0, cacheWrite: 0 }),
    ]);
    expect(turns.map((t) => t.contextTokens)).toEqual([10, 20]);
  });

  it("ignores assistant messages without usage and non-message entries", () => {
    const turns = summarizeTurns([
      { type: "model_change" } as never,
      message("assistant", {}),
      assistant("m", { input: 5, output: 1, cacheRead: 0, cacheWrite: 0 }),
    ]);
    expect(turns).toHaveLength(1);
  });

  it("carries the model and stop reason for each turn", () => {
    const [turn] = summarizeTurns([assistant("deepseek", { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, "length")]);
    expect(turn).toMatchObject({ model: "deepseek", stopReason: "length" });
  });

  it("treats missing usage fields as zero", () => {
    const [turn] = summarizeTurns([
      message("assistant", { model: "m", usage: { input: 7 } as never, stopReason: "stop" }),
    ]);
    expect(turn?.contextTokens).toBe(7);
  });
});

describe("extractPromptSections", () => {
  it("returns the sections of the first system entry", () => {
    const sections = extractPromptSections([
      systemEntry({ preamble: "abcd", tools: "a".repeat(40) }),
      message("user", { content: "hi" }),
    ]);
    // Order is covered by the "sorts sections by size" case; assert content here.
    expect(sections).toHaveLength(2);
    expect(sections).toContainEqual({ name: "preamble", chars: 4, tokens: 1 });
    expect(sections).toContainEqual({ name: "tools", chars: 40, tokens: 10 });
  });

  it("merges later system entries that patch sections, and drops removed ones", () => {
    const sections = extractPromptSections([
      systemEntry({ preamble: "abcd", skills: "x".repeat(8) }),
      { ...systemEntry({ skills: null as never }), message: { role: "system", content: "", sections: { skills: null } } },
    ]);
    expect(sections.map((s) => s.name)).toEqual(["preamble"]);
  });

  it("returns an empty list when the session has no system entry", () => {
    expect(extractPromptSections([message("user", { content: "hi" })])).toEqual([]);
  });

  it("sorts sections by size, largest first", () => {
    const sections = extractPromptSections([systemEntry({ small: "a", big: "a".repeat(400) })]);
    expect(sections.map((s) => s.name)).toEqual(["big", "small"]);
  });
});

describe("formatContextReport", () => {
  const turns = summarizeTurns([
    assistant("a", { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 }),
    assistant("a", { input: 100, output: 10, cacheRead: 900, cacheWrite: 0 }),
    assistant("a", { input: 100, output: 10, cacheRead: 1900, cacheWrite: 0 }),
  ]);
  const sections = [
    { name: "project_context", chars: 6964, tokens: 1741 },
    { name: "skills", chars: 3058, tokens: 764 },
  ];

  it("reports the number of turns and the first/last context size", () => {
    const report = formatContextReport({ turns, sections });
    expect(report).toContain("3 turns");
    expect(report).toContain("100");
    expect(report).toContain("2,000");
  });

  it("shows the per-turn growth so a runaway session is obvious", () => {
    const report = formatContextReport({ turns, sections });
    expect(report).toMatch(/per turn/i);
  });

  it("lists prompt sections with their estimated tokens", () => {
    const report = formatContextReport({ turns, sections });
    expect(report).toContain("project_context");
    expect(report).toContain("1,741");
  });

  it("says so when there is nothing to report", () => {
    expect(formatContextReport({ turns: [], sections: [] })).toMatch(/no assistant turns|no usage/i);
  });

  it("omits the section block when the session has no system entry", () => {
    const report = formatContextReport({ turns, sections: [] });
    expect(report).not.toContain("project_context");
    expect(report).toContain("3 turns");
  });
});
