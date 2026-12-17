import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { collectSnapshot, diagnose, formatReport, type Snapshot } from "./index.ts";

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    configFiles: [
      { name: "settings.json", content: '{"enabledModels":["neuralwatt/glm-5.3"]}' },
      { name: "models.json", content: "{}" },
      { name: "mcp.json", content: "{}" },
    ],
    agents: [{ file: "scout.md", content: "---\nname: scout\nmodel: neuralwatt/glm-5.3:off\n---\nBody" }],
    skills: [{ dir: "build", content: "---\nname: build\ndescription: Build things\n---\n" }],
    extensions: [{ name: "pi-doctor", hasTests: true }],
    strayFiles: [],
    sessionsBytes: 0,
    models: ["neuralwatt/glm-5.3"],
    ...overrides,
  };
}

const levels = (s: Snapshot) => diagnose(s).map((f) => f.level);
const failures = (s: Snapshot) => diagnose(s).filter((f) => f.level !== "PASS");

describe("diagnose", () => {
  it("reports only passes for a healthy setup", () => {
    expect(levels(snapshot()).every((level) => level === "PASS")).toBe(true);
  });

  it("fails a config file with invalid JSON", () => {
    const result = failures(
      snapshot({ configFiles: [{ name: "mcp.json", content: "{ nope" }] }),
    );
    expect(result).toEqual([expect.objectContaining({ level: "FAIL", check: "config" })]);
    expect(result[0].message).toContain("mcp.json");
  });

  it("warns about a missing config file", () => {
    const result = failures(snapshot({ configFiles: [{ name: "mcp.json" }] }));
    expect(result).toEqual([expect.objectContaining({ level: "WARN", check: "config" })]);
  });

  it("fails an agent whose model is not in the catalogue, ignoring the thinking suffix", () => {
    const result = failures(
      snapshot({
        agents: [{ file: "x.md", content: "---\nname: x\nmodel: neuralwatt/gone:low\n---\n" }],
      }),
    );
    expect(result).toEqual([expect.objectContaining({ level: "FAIL", check: "agents" })]);
    expect(result[0].message).toContain("neuralwatt/gone");
  });

  it("keeps non-thinking colon suffixes such as :batch in the model id", () => {
    const result = failures(
      snapshot({
        agents: [{ file: "x.md", content: "---\nname: x\nmodel: openrouter/a/b:batch\n---\n" }],
        models: ["neuralwatt/glm-5.3", "openrouter/a/b:batch"],
      }),
    );
    expect(result).toEqual([]);
  });

  it("warns about an agent with no model", () => {
    const result = failures(snapshot({ agents: [{ file: "x.md", content: "---\nname: x\n---\n" }] }));
    expect(result).toEqual([expect.objectContaining({ level: "WARN", check: "agents" })]);
  });

  it("fails enabled models missing from the catalogue and accepts matching globs", () => {
    const result = failures(
      snapshot({
        configFiles: [
          { name: "settings.json", content: '{"enabledModels":["neuralwatt/*","old/model"]}' },
        ],
      }),
    );
    expect(result).toEqual([expect.objectContaining({ level: "FAIL", check: "enabledModels" })]);
    expect(result[0].message).toContain("old/model");
    expect(result[0].message).not.toContain("neuralwatt/*");
  });

  it("fails skills with missing frontmatter or a name that differs from the folder", () => {
    const result = failures(
      snapshot({
        skills: [
          { dir: "a", content: "no frontmatter" },
          { dir: "b", content: "---\nname: c\ndescription: d\n---\n" },
          { dir: "e" },
        ],
      }),
    );
    expect(result.map((f) => [f.level, f.check])).toEqual([
      ["FAIL", "skills"],
      ["FAIL", "skills"],
      ["FAIL", "skills"],
    ]);
  });

  it("warns about extensions without tests", () => {
    const result = failures(snapshot({ extensions: [{ name: "plan-mode", hasTests: false }] }));
    expect(result).toEqual([expect.objectContaining({ level: "WARN", check: "extensions" })]);
    expect(result[0].message).toContain("plan-mode");
  });

  it("warns about stray files and large session storage", () => {
    const result = failures(
      snapshot({ strayFiles: ["models.json.backup"], sessionsBytes: 600 * 1024 * 1024 }),
    );
    expect(result.map((f) => f.check)).toEqual(["clutter", "clutter"]);
  });
});

describe("context window check", () => {
  const withTinyModel = (overrides: Partial<Snapshot> = {}) =>
    snapshot({
      configFiles: [
        { name: "settings.json", content: '{"enabledModels":["neuralwatt/glm-5.3","local/tiny"]}' },
        { name: "models.json", content: "{}" },
        { name: "mcp.json", content: "{}" },
      ],
      models: ["neuralwatt/glm-5.3", "local/tiny"],
      contextWindows: { "neuralwatt/glm-5.3": 1_000_000, "local/tiny": 8192 },
      ...overrides,
    });

  it("warns about enabled models too small for Pi's prompt and tools", () => {
    const result = failures(withTinyModel());
    expect(result).toEqual([expect.objectContaining({ level: "WARN", check: "context" })]);
    expect(result[0].message).toContain("local/tiny (8K)");
  });

  it("warns about agents assigned a small-context model", () => {
    const result = failures(
      withTinyModel({
        configFiles: [{ name: "settings.json", content: "{}" }],
        agents: [{ file: "x.md", content: "---\nname: x\nmodel: local/tiny:low\n---\n" }],
      }),
    );
    expect(result.map((f) => f.check)).toEqual(["context"]);
  });

  it("stays quiet when context sizes are unknown", () => {
    const result = failures(withTinyModel({ contextWindows: undefined }));
    expect(result).toEqual([]);
  });
});

describe("pinned Pi paths", () => {
  it("warns when an extension's test config points at a missing Pi install", () => {
    const result = failures(
      snapshot({
        pinnedPaths: [
          { extension: "subagent", file: "vitest.config.ts", path: "/old/pi/1.5.2/dist/index.js", exists: false },
          { extension: "subagent", file: "tsconfig.json", path: "/live/pi", exists: true },
        ],
      }),
    );
    expect(result).toEqual([expect.objectContaining({ level: "WARN", check: "extensions" })]);
    expect(result[0].message).toContain("subagent/vitest.config.ts");
    expect(result[0].message).toContain("/old/pi/1.5.2/dist/index.js");
  });
});

describe("formatReport", () => {
  it("summarises counts and lists findings with fixes", () => {
    const report = formatReport([
      { level: "PASS", check: "config", message: "ok" },
      { level: "WARN", check: "clutter", message: "stray x", fix: "delete x" },
    ]);
    expect(report).toContain("1 PASS · 1 WARN · 0 FAIL");
    expect(report).toContain("WARN clutter: stray x");
    expect(report).toContain("fix: delete x");
  });
});

describe("collectSnapshot", () => {
  it("reads the agent directory without modifying it", () => {
    const root = mkdtempSync(join(tmpdir(), "pi-doctor-"));
    mkdirSync(join(root, "agents"));
    mkdirSync(join(root, "skills", "build"), { recursive: true });
    mkdirSync(join(root, "extensions", "tested"), { recursive: true });
    mkdirSync(join(root, "extensions", "untested"), { recursive: true });
    mkdirSync(join(root, "sessions"));
    writeFileSync(join(root, "settings.json"), "{}");
    writeFileSync(join(root, "settings.json.bak-1"), "{}");
    writeFileSync(join(root, "agents", "scout.md"), "a");
    writeFileSync(join(root, "agents", "scout.md.bak"), "a");
    writeFileSync(join(root, "skills", "build", "SKILL.md"), "s");
    writeFileSync(join(root, "extensions", "tested", "index.test.ts"), "");
    writeFileSync(join(root, "extensions", "single.ts"), "");
    writeFileSync(
      join(root, "extensions", "tested", "tsconfig.json"),
      JSON.stringify({ compilerOptions: { paths: { a: ["/nope/pi-coding-agent/dist/index.d.ts"], b: [root] } } }),
    );
    writeFileSync(join(root, "sessions", "s.jsonl"), "12345");

    const result = collectSnapshot(root, ["p/m"]);

    expect(result.configFiles).toEqual([
      { name: "settings.json", content: "{}" },
      { name: "models.json" },
      { name: "mcp.json" },
    ]);
    expect(result.agents).toEqual([{ file: "scout.md", content: "a" }]);
    expect(result.skills).toEqual([{ dir: "build", content: "s" }]);
    expect(result.extensions).toEqual([
      { name: "single.ts", hasTests: false },
      { name: "tested", hasTests: true },
      { name: "untested", hasTests: false },
    ]);
    expect(result.strayFiles.sort()).toEqual(["agents/scout.md.bak", "settings.json.bak-1"]);
    expect(result.sessionsBytes).toBe(5);
    expect(result.models).toEqual(["p/m"]);
    expect(result.pinnedPaths).toEqual([
      { extension: "tested", file: "tsconfig.json", path: "/nope/pi-coding-agent/dist/index.d.ts", exists: false },
      { extension: "tested", file: "tsconfig.json", path: root, exists: true },
    ]);
  });

  it("resolves relative pinned paths against the extension directory", () => {
    const root = mkdtempSync(join(tmpdir(), "pi-doctor-"));
    const extension = join(root, "extensions", "tested");
    mkdirSync(extension, { recursive: true });
    mkdirSync(join(root, "install"));
    writeFileSync(
      join(extension, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { paths: { a: ["../../install/*"], b: ["../../gone/*"] } } }),
    );
    writeFileSync(join(extension, "vitest.config.ts"), 'new URL("../../gone/index.js", import.meta.url)');

    expect(collectSnapshot(root, []).pinnedPaths).toEqual([
      { extension: "tested", file: "tsconfig.json", path: "../../install/*", exists: true },
      { extension: "tested", file: "tsconfig.json", path: "../../gone/*", exists: false },
      { extension: "tested", file: "vitest.config.ts", path: "../../gone/index.js", exists: false },
    ]);
  });
});
