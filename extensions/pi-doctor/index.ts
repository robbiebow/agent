/**
 * pi-doctor: read-only health check for ~/.pi/agent.
 *
 *   /pi-doctor   # report PASS / WARN / FAIL findings with suggested fixes
 *
 * Never writes files. `collectSnapshot` reads the filesystem; `diagnose` is pure.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type Level = "PASS" | "WARN" | "FAIL";
export type Check = "config" | "agents" | "enabledModels" | "context" | "skills" | "extensions" | "clutter";

export interface Finding {
  level: Level;
  check: Check;
  message: string;
  fix?: string;
}

export interface Snapshot {
  configFiles: { name: string; content?: string }[];
  agents: { file: string; content: string }[];
  skills: { dir: string; content?: string }[];
  extensions: { name: string; hasTests: boolean }[];
  strayFiles: string[];
  sessionsBytes: number;
  models: string[];
  /** Absolute paths that extension test configs pin (Pi install paths go stale on upgrade). */
  pinnedPaths?: { extension: string; file: string; path: string; exists: boolean }[];
  /** Context window per `provider/id`, when known. */
  contextWindows?: Record<string, number>;
}

const CONFIG_FILES = ["settings.json", "models.json", "mcp.json"];
const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const SESSIONS_WARN_BYTES = 500 * 1024 * 1024;
// Pi's system prompt plus tool declarations alone can exceed 8K tokens.
const MIN_CONTEXT_WINDOW = 32_768;
const STRAY_PATTERN = /(\.bak(-.*)?|\.backup|~)$/;

// ---------------------------------------------------------------------------
// Pure checks
// ---------------------------------------------------------------------------

function frontmatter(content: string): Record<string, string> | undefined {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return undefined;
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([\w-]+):\s*(.*)$/);
    if (field) fields[field[1]] = field[2].trim().replace(/^["']|["']$/g, "");
  }
  return fields;
}

function stripThinking(ref: string): string {
  const colon = ref.lastIndexOf(":");
  return colon > 0 && THINKING_LEVELS.has(ref.slice(colon + 1)) ? ref.slice(0, colon) : ref;
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

function parseJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

function checkConfig(snapshot: Snapshot): Finding[] {
  return snapshot.configFiles.map(({ name, content }): Finding => {
    if (content === undefined) {
      return { level: "WARN", check: "config", message: `${name} is missing` };
    }
    return parseJson(content) === undefined
      ? { level: "FAIL", check: "config", message: `${name} is not valid JSON`, fix: `fix the syntax in ${name}` }
      : { level: "PASS", check: "config", message: `${name} parses` };
  });
}

function checkAgents(snapshot: Snapshot, catalogue: Set<string>): Finding[] {
  return snapshot.agents.map(({ file, content }): Finding => {
    const model = frontmatter(content)?.model;
    if (!model) {
      return { level: "WARN", check: "agents", message: `${file} has no model; it inherits the parent model` };
    }
    const id = stripThinking(model);
    return catalogue.has(id)
      ? { level: "PASS", check: "agents", message: `${file} → ${id}` }
      : {
          level: "FAIL",
          check: "agents",
          message: `${file} uses ${id}, which is not in the model catalogue`,
          fix: "refresh the provider catalogue, then run /agent-models apply",
        };
  });
}

function checkEnabledModels(snapshot: Snapshot, models: string[]): Finding[] {
  const settings = snapshot.configFiles.find((file) => file.name === "settings.json");
  const parsed = settings?.content === undefined ? undefined : parseJson(settings.content);
  const enabled = (parsed as { enabledModels?: unknown } | undefined)?.enabledModels;
  if (!Array.isArray(enabled)) return [];

  const missing = enabled
    .filter((entry): entry is string => typeof entry === "string")
    .filter((entry) => {
      const pattern = globToRegExp(stripThinking(entry));
      return !models.some((model) => pattern.test(model));
    });
  return missing.length === 0
    ? [{ level: "PASS", check: "enabledModels", message: `${enabled.length} enabled models resolve` }]
    : [
        {
          level: "FAIL",
          check: "enabledModels",
          message: `enabledModels not in catalogue: ${missing.join(", ")}`,
          fix: "run /agent-models sync",
        },
      ];
}

function checkContextWindows(snapshot: Snapshot): Finding[] {
  const windows = snapshot.contextWindows;
  if (!windows) return [];
  const settings = snapshot.configFiles.find((file) => file.name === "settings.json");
  const parsed = settings?.content === undefined ? undefined : parseJson(settings.content);
  const enabled = (parsed as { enabledModels?: unknown } | undefined)?.enabledModels;
  const patterns = (Array.isArray(enabled) ? enabled : [])
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => globToRegExp(stripThinking(entry)));
  const agentModels = new Set(
    snapshot.agents.map(({ content }) => frontmatter(content)?.model).filter(Boolean).map((m) => stripThinking(m!)),
  );

  const small = snapshot.models.filter(
    (model) =>
      (windows[model] ?? Infinity) < MIN_CONTEXT_WINDOW &&
      (agentModels.has(model) || patterns.some((pattern) => pattern.test(model))),
  );
  return small.length === 0
    ? [{ level: "PASS", check: "context", message: "enabled and agent models have enough context" }]
    : [
        {
          level: "WARN",
          check: "context",
          message: `context window too small for agent work: ${small.map((m) => `${m} (${Math.round(windows[m] / 1024)}K)`).join(", ")}`,
          fix: "remove it from enabledModels and agent files, or use it only outside Pi",
        },
      ];
}

function checkSkills(snapshot: Snapshot): Finding[] {
  return snapshot.skills.map(({ dir, content }): Finding => {
    const fail = (message: string): Finding => ({ level: "FAIL", check: "skills", message });
    if (content === undefined) return fail(`${dir}/SKILL.md is missing`);
    const fields = frontmatter(content);
    if (!fields?.name || !fields.description) return fail(`${dir}/SKILL.md lacks name or description frontmatter`);
    if (fields.name !== dir) return fail(`${dir}/SKILL.md is named "${fields.name}"; it must match its folder`);
    return { level: "PASS", check: "skills", message: `${dir} is valid` };
  });
}

function checkExtensions(snapshot: Snapshot): Finding[] {
  return snapshot.extensions.map(({ name, hasTests }): Finding =>
    hasTests
      ? { level: "PASS", check: "extensions", message: `${name} has tests` }
      : { level: "WARN", check: "extensions", message: `${name} has no tests`, fix: "add *.test.ts coverage" },
  );
}

function checkPinnedPaths(snapshot: Snapshot): Finding[] {
  const pinned = snapshot.pinnedPaths ?? [];
  const missing = pinned.filter((entry) => !entry.exists);
  if (pinned.length === 0) return [];
  return missing.length === 0
    ? [{ level: "PASS", check: "extensions", message: `${pinned.length} pinned test-config paths exist` }]
    : [
        {
          level: "WARN",
          check: "extensions",
          message: `test configs point at missing paths: ${missing.map((m) => `${m.extension}/${m.file} → ${m.path}`).join(", ")}`,
          fix: "update the paths to the current Pi release under ~/.pi/agent/install/releases/",
        },
      ];
}

function checkClutter(snapshot: Snapshot): Finding[] {
  const findings: Finding[] = [];
  if (snapshot.strayFiles.length > 0) {
    findings.push({
      level: "WARN",
      check: "clutter",
      message: `backup files: ${snapshot.strayFiles.join(", ")}`,
      fix: "delete them once the live files are confirmed good",
    });
  }
  const megabytes = Math.round(snapshot.sessionsBytes / 1024 / 1024);
  findings.push(
    snapshot.sessionsBytes > SESSIONS_WARN_BYTES
      ? { level: "WARN", check: "clutter", message: `sessions use ${megabytes} MB`, fix: "archive old sessions" }
      : { level: "PASS", check: "clutter", message: `sessions use ${megabytes} MB` },
  );
  return findings;
}

export function diagnose(snapshot: Snapshot): Finding[] {
  const catalogue = new Set(snapshot.models);
  return [
    ...checkConfig(snapshot),
    ...checkAgents(snapshot, catalogue),
    ...checkEnabledModels(snapshot, snapshot.models),
    ...checkContextWindows(snapshot),
    ...checkSkills(snapshot),
    ...checkExtensions(snapshot),
    ...checkPinnedPaths(snapshot),
    ...checkClutter(snapshot),
  ];
}

export function formatReport(findings: Finding[]): string {
  const count = (level: Level) => findings.filter((finding) => finding.level === level).length;
  const order: Level[] = ["FAIL", "WARN", "PASS"];
  const lines = [...findings]
    .sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level))
    .flatMap((finding) => [
      `${finding.level} ${finding.check}: ${finding.message}`,
      ...(finding.fix ? [`  fix: ${finding.fix}`] : []),
    ]);
  return [`pi-doctor: ${count("PASS")} PASS · ${count("WARN")} WARN · ${count("FAIL")} FAIL`, "", ...lines].join("\n");
}

// ---------------------------------------------------------------------------
// Filesystem snapshot (read-only)
// ---------------------------------------------------------------------------

function readOptional(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

function entries(dir: string) {
  return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) : [];
}

function directorySize(dir: string): number {
  return entries(dir).reduce((total, entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return total + directorySize(path);
    return entry.isFile() ? total + statSync(path).size : total;
  }, 0);
}

function findStrayFiles(root: string, dir: string, depth: number): string[] {
  return entries(dir).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const skip = ["node_modules", "sessions", "install", "npm"].includes(entry.name);
      return depth > 0 && !skip ? findStrayFiles(root, path, depth - 1) : [];
    }
    return STRAY_PATTERN.test(entry.name) ? [relative(root, path)] : [];
  });
}

function pinnedPathsIn(extensionsDir: string, extension: string) {
  const found: { extension: string; file: string; path: string; exists: boolean }[] = [];
  const add = (file: string, path: string) => {
    const target = path.replace(/\/\*$/, "");
    found.push({ extension, file, path, exists: existsSync(resolve(extensionsDir, extension, target)) });
  };
  const tsconfig = readOptional(join(extensionsDir, extension, "tsconfig.json"));
  const paths = (parseJson(tsconfig ?? "") as { compilerOptions?: { paths?: Record<string, unknown> } } | undefined)
    ?.compilerOptions?.paths;
  for (const targets of Object.values(paths ?? {})) {
    for (const target of Array.isArray(targets) ? targets : []) {
      if (typeof target === "string" && /^\.{0,2}\//.test(target)) add("tsconfig.json", target);
    }
  }
  const vitest = readOptional(join(extensionsDir, extension, "vitest.config.ts"));
  for (const match of vitest?.matchAll(/["'](\.{0,2}\/[^"']+)["']/g) ?? []) add("vitest.config.ts", match[1]);
  return found;
}

export function collectSnapshot(root: string, models: string[], contextWindows?: Record<string, number>): Snapshot {
  const extensionsDir = join(root, "extensions");
  return {
    configFiles: CONFIG_FILES.map((name) => {
      const content = readOptional(join(root, name));
      return content === undefined ? { name } : { name, content };
    }),
    agents: entries(join(root, "agents"))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => ({ file: entry.name, content: readFileSync(join(root, "agents", entry.name), "utf8") })),
    skills: entries(join(root, "skills"))
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const content = readOptional(join(root, "skills", entry.name, "SKILL.md"));
        return content === undefined ? { dir: entry.name } : { dir: entry.name, content };
      }),
    extensions: entries(extensionsDir)
      .filter((entry) => entry.isDirectory() || (entry.isFile() && entry.name.endsWith(".ts")))
      .map((entry) => ({
        name: entry.name,
        hasTests:
          entry.isDirectory() &&
          entries(join(extensionsDir, entry.name)).some((file) => /\.test\.ts$/.test(file.name)),
      })),
    pinnedPaths: entries(extensionsDir)
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => pinnedPathsIn(extensionsDir, entry.name)),
    strayFiles: findStrayFiles(root, root, 2),
    sessionsBytes: directorySize(join(root, "sessions")),
    models,
    ...(contextWindows ? { contextWindows } : {}),
  };
}

// ---------------------------------------------------------------------------
// Extension entry point
// ---------------------------------------------------------------------------

export default function piDoctorExtension(pi: ExtensionAPI) {
  pi.registerCommand("pi-doctor", {
    description: "Read-only health check of ~/.pi/agent (config, models, skills, extensions, clutter)",
    handler: async (_args, ctx) => {
      const all = ctx.modelRegistry.getAll();
      const models = all.map((model) => `${model.provider}/${model.id}`);
      const contextWindows = Object.fromEntries(all.map((model) => [`${model.provider}/${model.id}`, model.contextWindow]));
      const report = formatReport(diagnose(collectSnapshot(join(homedir(), ".pi", "agent"), models, contextWindows)));
      pi.sendMessage({ customType: "pi-doctor", content: report, display: true }, { triggerTurn: false });
    },
  });
}
