/**
 * agent-models Extension
 *
 * Keeps the TDD team's subagent model assignments aligned with each role, and
 * keeps `enabledModels` in `~/.pi/agent/settings.json` in sync with the models
 * those agents actually use.
 *
 * Usage:
 *   /agent-models            # review assignments and config drift (read-only)
 *   /agent-models review     # same as above
 *   /agent-models sync       # only sync enabledModels in settings.json
 *   /agent-models apply      # accept/reject/amend each proposed change
 *   /agent-models apply --yes       # accept every proposed change without asking
 *   /agent-models apply --project   # also include .pi/agents in the cwd
 *
 * Selection policy:
 *   - **Auth-aware**: Only selects models from providers with configured auth.
 *     Check `/auth` status before running. If no providers are authenticated,
 *     assignments are skipped with a warning.
 *   - Provider preference: Neuralwatt, then Anthropic direct, then OpenRouter.
 *   - Quality first for gatekeeping and management (milestone-gate, reviewer):
 *     the frontier Claude model wins, served direct from Anthropic before any
 *     OpenRouter resale.
 *   - Delivery and recon roles (builder, tester, refiner, scout, worker) pin
 *     Neuralwatt tracking aliases `nw-{small,flash,large}-flex`, so a catalogue
 *     refresh never strands them on a retired family name.
 *   - Flex variants are preferred: same model, lower cost, slightly slower.
 *   - Delivery/recon roles fall back to cheaper Neuralwatt tiers.
 *   - Reasoning requirements: gates and planner require reasoning capability,
 *     delivery/recon roles are flexible and adapt to available models.
 *
 * Edit ROLE_POLICIES to tune the team. Preferences are ordered glob patterns
 * (`provider/model`, `*` allowed). The first available match wins; when nothing
 * matches, the best-quality Neuralwatt model is used as a fallback.
 *
 * Install: this directory lives at ~/.pi/agent/extensions/agent-models and is
 * auto-discovered. Run /reload after editing.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { snapshotFile } from "../config-guard/snapshot.ts";
import { homedir } from "node:os";
import { join } from "node:path";

const AGENT_DIR = join(homedir(), ".pi", "agent");
const USER_AGENTS_DIR = join(AGENT_DIR, "agents");
const SETTINGS_PATH = join(AGENT_DIR, "settings.json");

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

const THINKING_LEVELS: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export interface ModelInfo {
  provider: string;
  id: string;
  cost?: { input?: number; output?: number };
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
}

export interface RolePolicy {
  intent: "gatekeeping" | "management" | "delivery" | "recon";
  /** Ordered provider/model glob patterns; first available match wins. */
  preferences: string[];
  thinkingLevel: ThinkingLevel;
  /** Management and gatekeeping must not trade quality for cost. */
  qualityFirst?: boolean;
  requiresReasoning?: boolean;
  minContextWindow?: number;
  rationale: string;
}

export interface AgentFile {
  name: string;
  filePath: string;
  currentModel?: string;
}

export type AssignmentStatus = "ok" | "update" | "missing" | "unavailable" | "unmanaged";

export interface Assignment {
  agent: string;
  role: string;
  filePath: string;
  currentModel?: string;
  recommended: string;
  changed: boolean;
  status: AssignmentStatus;
  intent: RolePolicy["intent"] | "unmanaged";
  rationale: string;
}

export type ChangeAction = "accept" | "reject" | "amend";

/** A user's decision about one proposed assignment change. */
export interface ChangeDecision {
  agent: string;
  action: ChangeAction;
  /** Replacement ref for `amend`; ignored for accept/reject. */
  modelRef?: string;
}

export interface ResolvedChange {
  agent: string;
  filePath: string;
  action: ChangeAction;
  /** Ref to write, or the ref to keep when the change is rejected. */
  modelRef?: string;
  write: boolean;
  error?: string;
}

export interface ModelRef {
  provider: string;
  modelId: string;
  thinkingLevel?: ThinkingLevel;
}

export interface EnabledModelsSync {
  next: string[];
  dropped: string[];
  added: string[];
  keptGlobs: string[];
}

/**
 * Role policy table.
 *
 * Order within `preferences` encodes priority. Delivery and recon roles pin
 * Neuralwatt tracking aliases; the gates keep the frontier models.
 */
export const ROLE_POLICIES: Record<string, RolePolicy> = {
  "milestone-gate": {
    intent: "gatekeeping",
    qualityFirst: true,
    preferences: [
      "anthropic/claude-opus-*",
      "openrouter/anthropic/claude-opus-*",
    ],
    thinkingLevel: "medium",
    requiresReasoning: true,
    rationale: "Final milestone gate: absolute quality, direct from Anthropic before any resale.",
  },
  reviewer: {
    intent: "management",
    qualityFirst: true,
    preferences: [
      "anthropic/claude-sonnet-*",
      "anthropic/claude-opus-*",
      "openrouter/anthropic/claude-sonnet-*",
      "openrouter/anthropic/claude-opus-*",
    ],
    thinkingLevel: "medium",
    requiresReasoning: true,
    rationale: "Management review: Sonnet-quality or better, direct from Anthropic first.",
  },
  planner: {
    intent: "management",
    qualityFirst: true,
    preferences: [
      "neuralwatt/kimi-k3.1-pro-flex",
      "neuralwatt/kimi-k3.1-pro",
      "neuralwatt/nw-large-flex",
      "neuralwatt/nw-large",
      "neuralwatt/glm-5.3-flex",
      "neuralwatt/glm-5.3",
      "anthropic/claude-sonnet-*",
      "openrouter/anthropic/claude-sonnet-*",
    ],
    thinkingLevel: "medium",
    requiresReasoning: true,
    minContextWindow: 200_000,
    rationale: "Management planning: strongest Neuralwatt reasoning with deep context, then Anthropic direct.",
  },
  builder: {
    intent: "delivery",
    preferences: [
      "neuralwatt/nw-small-flex",
      "neuralwatt/nw-large-flex",
      "anthropic/claude-sonnet-*",
      "openrouter/anthropic/claude-sonnet-*",
    ],
    thinkingLevel: "low",
    requiresReasoning: false,
    rationale: "Green-step coding: capable Neuralwatt flex workhorse, then Claude for complex implementations.",
  },
  tester: {
    intent: "delivery",
    preferences: [
      "neuralwatt/nw-large-flex",
      "neuralwatt/nw-small-flex",
      "anthropic/claude-sonnet-*",
      "openrouter/anthropic/claude-sonnet-*",
    ],
    thinkingLevel: "low",
    requiresReasoning: false,
    rationale: "Red-step test design: reasoning-capable Neuralwatt flex for thorough test coverage, fallback to Claude.",
  },
  refiner: {
    intent: "delivery",
    preferences: [
      "neuralwatt/nw-large-flex",
      "neuralwatt/nw-small-flex",
      "anthropic/claude-sonnet-*",
      "openrouter/anthropic/claude-sonnet-*",
    ],
    thinkingLevel: "low",
    requiresReasoning: false,
    rationale: "Refactor under green: reasoning helps identify better abstractions, Neuralwatt flex preferred.",
  },
  scout: {
    intent: "recon",
    preferences: [
      "neuralwatt/nw-flash-flex",
      "neuralwatt/nw-small-flex",
    ],
    thinkingLevel: "off",
    requiresReasoning: false,
    rationale: "Fast read-only recon: cheapest capable Neuralwatt flash flex, long context for large codebases.",
  },
  worker: {
    intent: "delivery",
    preferences: [
      "neuralwatt/nw-flash-flex",
      "neuralwatt/nw-small-flex",
    ],
    thinkingLevel: "low",
    requiresReasoning: false,
    rationale: "General-purpose tasks outside TDD roles: cheap, long-context, handles varied skill work efficiently.",
  },
};

// ---------------------------------------------------------------------------
// Model refs and matching
// ---------------------------------------------------------------------------

/** Parse `provider/model:thinking`; the model id may itself contain slashes. */
export function parseModelRef(ref: string): ModelRef | null {
  if (!ref) return null;
  const slash = ref.indexOf("/");
  if (slash <= 0 || slash === ref.length - 1) return null;
  const provider = ref.slice(0, slash);
  let modelId = ref.slice(slash + 1);
  let thinkingLevel: ThinkingLevel | undefined;
  const colon = modelId.lastIndexOf(":");
  if (colon > 0) {
    const suffix = modelId.slice(colon + 1) as ThinkingLevel;
    if (THINKING_LEVELS.includes(suffix)) {
      thinkingLevel = suffix;
      modelId = modelId.slice(0, colon);
    }
  }
  return { provider, modelId, ...(thinkingLevel ? { thinkingLevel } : {}) };
}

export function formatModelRef(
  provider: string,
  modelId: string,
  thinkingLevel?: ThinkingLevel,
): string {
  return thinkingLevel ? `${provider}/${modelId}:${thinkingLevel}` : `${provider}/${modelId}`;
}

// ---------------------------------------------------------------------------
// Auth provider discovery
// ---------------------------------------------------------------------------

export type GetProviderAuthStatusFn = (provider: string) => { configured: boolean };

/**
 * Return provider IDs whose auth is configured.
 *
 * The `getAuthStatus` function is the ModelRuntime's `getProviderAuthStatus`;
 * when absent (tests), returns empty.
 */
export function authProviderIds(
  providers: readonly string[],
  getAuthStatus?: GetProviderAuthStatusFn,
): string[] {
  if (!getAuthStatus) return [];
  return providers.filter((provider) => getAuthStatus(provider).configured);
}

export interface AuthStatusSource {
  getProviderAuthStatus(provider: string): { configured: boolean };
}

/**
 * Auth-aware provider discovery from a registry object.
 *
 * The registry method must be invoked with the registry as `this`; ModelRegistry
 * keeps its state there, so a detached reference throws.
 */
export function authProviderIdsFromRegistry(
  providers: readonly string[],
  registry: AuthStatusSource | undefined,
): string[] {
  if (!registry) return [];
  return authProviderIds(providers, (provider) => registry.getProviderAuthStatus(provider));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

/** Match a `provider/model` glob against a provider/id pair. */
export function matchModelPattern(pattern: string, provider: string, modelId: string): boolean {
  const source = escapeRegExp(pattern).replaceAll("*", ".*");
  return new RegExp(`^${source}$`).test(`${provider}/${modelId}`);
}

// ---------------------------------------------------------------------------
// Quality, cost, flex preference
// ---------------------------------------------------------------------------

type QualityRule = { pattern: RegExp; score: number };

const FAMILY_QUALITY: readonly QualityRule[] = [
  { pattern: /claude-opus/, score: 10 },
  { pattern: /claude-sonnet/, score: 9 },
  { pattern: /deepseek.*pro/, score: 8.5 },
  { pattern: /kimi-k3\.1-pro/, score: 8.5 },
  { pattern: /kimi-k3-pro/, score: 8.5 },
  { pattern: /nw-large/, score: 8 },
  { pattern: /nw-small/, score: 7 },
  { pattern: /glm-5\.3-flash/, score: 6 },
  { pattern: /glm-5\.3/, score: 8 },
  { pattern: /mimo-v2\.6-pro/, score: 7.5 },
  { pattern: /claude-haiku/, score: 7.5 },
  { pattern: /qwen-3\.8/, score: 7 },
  { pattern: /qwen3\.6/, score: 7 },
  { pattern: /ripple/, score: 7 },
  { pattern: /deepseek.*flash/, score: 6.5 },
  { pattern: /gemma/, score: 6 },
  { pattern: /nw-flash/, score: 6 },
  // Decision-only models can't generate chat completions.
  { pattern: /clef/, score: 0 },
];

const QUALITY_VARIANT_SUFFIX = /-(?:flex|fast|speed)$/;

export function qualityScore(model: ModelInfo): number {
  const normalized = model.id.toLowerCase().replace(QUALITY_VARIANT_SUFFIX, "");
  const rule = FAMILY_QUALITY.find((candidate) => candidate.pattern.test(normalized));
  return rule?.score ?? 5;
}

function flexRank(model: ModelInfo): number {
  if (model.id.endsWith("-flex")) return 2;
  if (model.id.endsWith("-speed") || model.id.endsWith("-fast")) return 1;
  return 0;
}

/** First version number in the id; newer versions win inside a family. */
function primaryVersion(model: ModelInfo): number {
  const match = model.id.match(/(\d+(?:\.\d+)?)/);
  return match ? Number.parseFloat(match[1]) : 0;
}

/** Blend of input and output price, weighted toward output. */
function blendedCost(model: ModelInfo): number {
  const input = model.cost?.input ?? 0;
  const output = model.cost?.output ?? 0;
  return input * 0.3 + output * 0.7;
}

function providerRank(provider: string): number {
  if (provider === "neuralwatt") return 0;
  if (provider === "anthropic") return 1;
  if (provider === "openrouter") return 2;
  return 3;
}

function isEligibleForChat(model: ModelInfo, policy: RolePolicy): boolean {
  // OpenRouter exposes async batch endpoints as `:batch`; they are cheaper but
  // cannot serve an interactive subagent, so they never participate in selection.
  if (/:(?:batch)$/i.test(model.id)) return false;
  if (qualityScore(model) <= 0) return false;
  if (!(typeof model.contextWindow === "number" && model.contextWindow > 0)) return false;
  if (!(typeof model.maxTokens === "number" && model.maxTokens > 0)) return false;
  if (policy.requiresReasoning && model.reasoning !== true) return false;
  if (
    typeof policy.minContextWindow === "number" &&
    (model.contextWindow ?? 0) < policy.minContextWindow
  ) {
    return false;
  }
  return true;
}

function compareForPreference(a: ModelInfo, b: ModelInfo): number {
  return (
    primaryVersion(b) - primaryVersion(a) ||
    flexRank(b) - flexRank(a) ||
    blendedCost(a) - blendedCost(b) ||
    a.id.localeCompare(b.id) ||
    a.provider.localeCompare(b.provider)
  );
}

function compareForFallback(policy: RolePolicy) {
  return (a: ModelInfo, b: ModelInfo): number => {
    const providerOrder = policy.qualityFirst
      ? qualityScore(b) - qualityScore(a)
      : providerRank(a.provider) - providerRank(b.provider);
    return (
      providerOrder ||
      qualityScore(b) - qualityScore(a) ||
      providerRank(a.provider) - providerRank(b.provider) ||
      primaryVersion(b) - primaryVersion(a) ||
      flexRank(b) - flexRank(a) ||
      blendedCost(a) - blendedCost(b) ||
      a.id.localeCompare(b.id) ||
      a.provider.localeCompare(b.provider)
    );
  };
}

/**
 * Pick the first available preference, then fall back to best quality.
 *
 * When `options.authedProviders` is given, only models from those providers are
 * considered. This lets policies adapt to the logged-in set. An empty Set means
 * no providers are authenticated, so no model can be selected.
 */
export function selectModel(
  policy: RolePolicy,
  models: readonly ModelInfo[],
  options?: { authedProviders?: Set<string> },
): ModelInfo | undefined {
  // Empty auth set means no providers are logged in.
  if (options?.authedProviders && options.authedProviders.size === 0) {
    return undefined;
  }
  let eligible = models.filter((model) => isEligibleForChat(model, policy));
  if (options?.authedProviders) {
    eligible = eligible.filter((model) => options.authedProviders!.has(model.provider));
  }
  if (eligible.length === 0) return undefined;

  for (const preference of policy.preferences) {
    const matches = eligible.filter((model) =>
      matchModelPattern(preference, model.provider, model.id),
    );
    if (matches.length > 0) return [...matches].sort(compareForPreference)[0];
  }

  return [...eligible].sort(compareForFallback(policy))[0];
}

// ---------------------------------------------------------------------------
// Agent files
// ---------------------------------------------------------------------------

const FRONTMATTER_RE = /^(---\r?\n)([\s\S]*?)(\r?\n---[^\S\r\n]*(?:\r?\n|$))/;

function yamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseAgentFrontmatter(content: string): { name: string; currentModel?: string } | null {
  const match = content.match(FRONTMATTER_RE);
  if (!match) return null;
  const frontmatter = match[2];

  const nameLine = frontmatter.match(/^name:[^\S\r\n]*(.*)$/m);
  const name = nameLine ? yamlScalar(nameLine[1]) : "";
  if (!name) return null;

  const modelLine = frontmatter.match(/^model:[^\S\r\n]*(.*)$/m);
  const currentModel = modelLine ? yamlScalar(modelLine[1]) : "";
  return { name, ...(currentModel ? { currentModel } : {}) };
}

/** Replace or insert the `model:` frontmatter line, preserving everything else. */
export function setAgentModelInContent(content: string, modelRef: string): string {
  const match = content.match(FRONTMATTER_RE);
  if (!match) return content;

  const opening = match[1];
  const frontmatter = match[2];
  const closing = match[3];

  const nextFrontmatter = /^model:.*$/m.test(frontmatter)
    ? frontmatter.replace(/^model:.*$/m, `model: ${modelRef}`)
    : frontmatter.length > 0
      ? `${frontmatter}\nmodel: ${modelRef}`
      : `model: ${modelRef}`;

  // match[0] stops at the closing delimiter; re-append the markdown body.
  const body = content.slice(match[0].length);
  return `${opening}${nextFrontmatter}${closing}${body}`;
}

function readAgentFile(filePath: string): AgentFile | null {
  try {
    const parsed = parseAgentFrontmatter(readFileSync(filePath, "utf8"));
    return parsed ? { ...parsed, filePath } : null;
  } catch {
    return null;
  }
}

/** Discover agent markdown files in one agents directory. */
export function loadAgents(agentsDir: string): AgentFile[] {
  if (!existsSync(agentsDir)) return [];
  const agents: AgentFile[] = [];
  for (const entry of readdirSync(agentsDir, { withFileTypes: true })) {
    if (!entry.name.endsWith(".md")) continue;
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    const agent = readAgentFile(join(agentsDir, entry.name));
    if (agent) agents.push(agent);
  }
  return agents.sort((a, b) => a.name.localeCompare(b.name));
}

function writeFileAtomic(filePath: string, content: string): void {
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  let mode: number | undefined;
  try {
    mode = statSync(filePath).mode;
  } catch {
    mode = undefined;
  }
  writeFileSync(tmpPath, content, mode === undefined ? undefined : { mode });
  renameSync(tmpPath, filePath);
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

function policyFor(agentName: string): RolePolicy | undefined {
  return ROLE_POLICIES[agentName];
}

function isPresent(
  agentModel: string | undefined,
  models: readonly ModelInfo[],
  availableProviders?: Set<string>,
): boolean {
  if (!agentModel) return false;
  const parsed = parseModelRef(agentModel);
  if (!parsed) return false;
  // If availableProviders is specified, the model must be from an available provider.
  if (availableProviders && availableProviders.size > 0) {
    if (!availableProviders.has(parsed.provider)) return false;
  }
  return models.some(
    (model) => model.provider === parsed.provider && model.id === parsed.modelId,
  );
}

export function planAgentAssignments(
  agents: readonly AgentFile[],
  models: readonly ModelInfo[],
  policies: Record<string, RolePolicy> = ROLE_POLICIES,
  availableProviders?: Set<string>,
): Assignment[] {
  return agents.map((agent) => {
    const policy = policies[agent.name];

    if (!policy) {
      return {
        agent: agent.name,
        role: agent.name,
        filePath: agent.filePath,
        ...(agent.currentModel ? { currentModel: agent.currentModel } : {}),
        recommended: agent.currentModel ?? "(keep current)",
        changed: false,
        status: "unmanaged" as const,
        intent: "unmanaged" as const,
        rationale: "No role policy for this agent; left untouched.",
      };
    }

    const selected = selectModel(
      policy,
      models,
      availableProviders ? { authedProviders: availableProviders } : undefined,
    );
    if (!selected) {
      return {
        agent: agent.name,
        role: agent.name,
        filePath: agent.filePath,
        ...(agent.currentModel ? { currentModel: agent.currentModel } : {}),
        recommended: agent.currentModel ?? "(none available)",
        changed: false,
        status: "unmanaged" as const,
        intent: policy.intent,
        rationale: "No eligible model in the catalogue; left untouched.",
      };
    }

    const recommended = formatModelRef(selected.provider, selected.id, policy.thinkingLevel);

    if (!agent.currentModel) {
      return {
        agent: agent.name,
        role: agent.name,
        filePath: agent.filePath,
        recommended,
        changed: true,
        status: "missing" as const,
        intent: policy.intent,
        rationale: policy.rationale,
      };
    }

    if (!isPresent(agent.currentModel, models, availableProviders)) {
      return {
        agent: agent.name,
        role: agent.name,
        filePath: agent.filePath,
        currentModel: agent.currentModel,
        recommended,
        changed: true,
        status: "unavailable" as const,
        intent: policy.intent,
        rationale: policy.rationale,
      };
    }

    const changed = agent.currentModel !== recommended;
    return {
      agent: agent.name,
      role: agent.name,
      filePath: agent.filePath,
      currentModel: agent.currentModel,
      recommended,
      changed,
      status: changed ? ("update" as const) : ("ok" as const),
      intent: policy.intent,
      rationale: policy.rationale,
    };
  });
}

// ---------------------------------------------------------------------------
// Accept / reject / amend
// ---------------------------------------------------------------------------

/**
 * Resolve per-agent decisions into concrete writes.
 *
 * Only managed assignments that propose a change are returned. A missing
 * decision is a rejection, so a cancelled dialog never writes anything.
 */
export function resolveChanges(
  plan: readonly Assignment[],
  decisions: readonly ChangeDecision[],
  models: readonly ModelInfo[],
): ResolvedChange[] {
  const byAgent = new Map(decisions.map((decision) => [decision.agent, decision]));
  const resolved: ResolvedChange[] = [];

  for (const assignment of plan) {
    if (!assignment.changed || assignment.status === "unmanaged") continue;
    const decision = byAgent.get(assignment.agent);

    if (!decision || decision.action === "reject") {
      resolved.push({
        agent: assignment.agent,
        filePath: assignment.filePath,
        action: "reject",
        ...(assignment.currentModel ? { modelRef: assignment.currentModel } : {}),
        write: false,
      });
      continue;
    }

    if (decision.action === "accept") {
      resolved.push({
        agent: assignment.agent,
        filePath: assignment.filePath,
        action: "accept",
        modelRef: assignment.recommended,
        write: true,
      });
      continue;
    }

    if (!decision.modelRef || !parseModelRef(decision.modelRef)) {
      resolved.push({
        agent: assignment.agent,
        filePath: assignment.filePath,
        action: "amend",
        ...(assignment.currentModel ? { modelRef: assignment.currentModel } : {}),
        write: false,
        error: `invalid model ref for ${assignment.agent}: ${decision.modelRef ?? "(empty)"}`,
      });
      continue;
    }

    if (!isPresent(decision.modelRef, models)) {
      resolved.push({
        agent: assignment.agent,
        filePath: assignment.filePath,
        action: "amend",
        ...(assignment.currentModel ? { modelRef: assignment.currentModel } : {}),
        write: false,
        error: `model ref not available for ${assignment.agent}: ${decision.modelRef}`,
      });
      continue;
    }

    resolved.push({
      agent: assignment.agent,
      filePath: assignment.filePath,
      action: "amend",
      modelRef: decision.modelRef,
      write: true,
    });
  }

  return resolved;
}

/** The refs the team actually uses after applying a set of decisions. */
export function effectiveRefs(
  plan: readonly Assignment[],
  changes: readonly ResolvedChange[],
): string[] {
  const byAgent = new Map(changes.map((change) => [change.agent, change]));
  const refs: string[] = [];
  for (const assignment of plan) {
    const change = byAgent.get(assignment.agent);
    const ref = change?.write
      ? change.modelRef
      : change?.modelRef ?? assignment.currentModel ?? assignment.recommended;
    if (ref) refs.push(ref);
  }
  return refs;
}

// ---------------------------------------------------------------------------
// enabledModels sync
// ---------------------------------------------------------------------------

function hasAvailableExact(entry: string, models: readonly ModelInfo[]): boolean {
  const parsed = parseModelRef(entry);
  if (!parsed) return false;
  return models.some(
    (model) => model.provider === parsed.provider && model.id === parsed.modelId,
  );
}

/** Drop dead exact entries, add models assigned to agents, preserve globs. */
export function syncEnabledModels(
  enabledModels: readonly string[],
  models: readonly ModelInfo[],
  requiredRefs: readonly string[],
): EnabledModelsSync {
  const next: string[] = [];
  const dropped: string[] = [];
  const keptGlobs: string[] = [];

  for (const entry of enabledModels) {
    if (next.includes(entry)) continue;
    if (entry.includes("*")) {
      next.push(entry);
      const matchesAnything = models.some((model) =>
        matchModelPattern(entry, model.provider, model.id),
      );
      if (!matchesAnything) keptGlobs.push(entry);
      continue;
    }
    if (hasAvailableExact(entry, models)) {
      next.push(entry);
    } else {
      dropped.push(entry);
    }
  }

  const added: string[] = [];
  for (const ref of requiredRefs) {
    const parsed = parseModelRef(ref);
    if (!parsed) continue;
    const needed = formatModelRef(parsed.provider, parsed.modelId);
    const covered = next.some((entry) =>
      matchModelPattern(entry, parsed.provider, parsed.modelId),
    );
    if (!covered) {
      next.push(needed);
      added.push(needed);
    }
  }

  return { next, dropped, added, keptGlobs };
}

export interface EnabledModelsPrune {
  next: string[];
  /** Exact entries removed because the same model has a cheaper `-flex` twin. */
  dropped: string[];
}

/**
 * Drop standard (non-flex) Neuralwatt entries whose `-flex` twin is available.
 *
 * The flex twin is the same model at lower cost and slightly higher latency, so
 * an accidental pick of the standard variant is pure waste. Entries for other
 * providers, `-flex` entries, and globs are always kept, as is a standard entry
 * with no flex twin in the catalogue.
 */
export function pruneStandardTwins(
  enabledModels: readonly string[],
  models: readonly ModelInfo[],
): EnabledModelsPrune {
  const available = new Set(models.map((model) => `${model.provider}/${model.id}`));
  const next: string[] = [];
  const dropped: string[] = [];

  for (const entry of enabledModels) {
    if (next.includes(entry)) continue;
    const parsed = entry.includes("*") ? undefined : parseModelRef(entry);
    const isStandardNeuralwatt =
      parsed?.provider === "neuralwatt" && !parsed.modelId.endsWith("-flex");
    if (isStandardNeuralwatt && available.has(`neuralwatt/${parsed.modelId}-flex`)) {
      dropped.push(entry);
      continue;
    }
    next.push(entry);
  }

  return { next, dropped };
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function currentLabel(assignment: Assignment): string {
  return assignment.currentModel ?? "—";
}

function statusLabel(assignment: Assignment): string {
  switch (assignment.status) {
    case "ok":
      return "ok";
    case "update":
      return "update";
    case "missing":
      return "missing → set";
    case "unavailable":
      return "unavailable → fix";
    case "unmanaged":
      return "unmanaged";
  }
}

export function formatReview(
  plan: readonly Assignment[],
  sync: EnabledModelsSync,
  options: {
    applied: boolean;
    appliedChanges?: number;
    rejectedChanges?: number;
    errors?: readonly string[];
    twins?: EnabledModelsPrune;
  },
): string {
  const lines: string[] = [];
  lines.push("## Subagent model review", "");
  lines.push("| Agent | Role | Current | Recommended | Status |");
  lines.push("|---|---|---|---|---|");
  for (const assignment of plan) {
    lines.push(
      `| ${assignment.agent} | ${assignment.intent} | ${currentLabel(assignment)} | ${assignment.recommended} | ${statusLabel(assignment)} |`,
    );
  }

  lines.push("");
  lines.push(
    "Policy: provider preference is Neuralwatt, then OpenRouter; quality first for gatekeeping/management (frontier reasoning), delivery/recon roles pin Neuralwatt tracking aliases (nw-{small,flash,large}-flex); flex variants preferred (same model, lower cost, slightly slower), and a standard Neuralwatt twin is pruned from enabledModels while its flex twin exists.",
  );

  lines.push("");
  lines.push("### enabledModels");
  if (sync.dropped.length > 0) {
    lines.push(`- dropped (unavailable): ${sync.dropped.join(", ")}`);
  }
  if (sync.added.length > 0) {
    lines.push(`- added (assigned but missing): ${sync.added.join(", ")}`);
  }
  if (sync.keptGlobs.length > 0) {
    lines.push(`- unmatched globs (kept): ${sync.keptGlobs.join(", ")}`);
  }
  if (sync.dropped.length === 0 && sync.added.length === 0) {
    lines.push("- in sync");
  }
  if (options.twins && options.twins.dropped.length > 0) {
    lines.push(`- pruned (flex twin is cheaper): ${options.twins.dropped.join(", ")}`);
  }

  if (options.errors && options.errors.length > 0) {
    lines.push("");
    lines.push("### Errors");
    for (const error of options.errors) lines.push(`- ${error}`);
  }

  if (options.applied) {
    const changes = options.appliedChanges ?? plan.filter((assignment) => assignment.changed).length;
    const rejected = options.rejectedChanges ?? 0;
    lines.push("");
    lines.push(
      `Applied ${changes} assignment change${changes === 1 ? "" : "s"} and synced enabledModels${rejected > 0 ? ` (${rejected} rejected)` : ""}. Snapshots: ~/.pi/agent/snapshots.`,
    );
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Extension wiring
// ---------------------------------------------------------------------------

function readSettings(): Record<string, unknown> {
  if (!existsSync(SETTINGS_PATH)) return {};
  return JSON.parse(readFileSync(SETTINGS_PATH, "utf8")) as Record<string, unknown>;
}

function writeSettings(settings: Record<string, unknown>, hadTrailingNewline: boolean): void {
  snapshotFile(SETTINGS_PATH);
  writeFileAtomic(SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}${hadTrailingNewline ? "\n" : ""}`);
}

function catalogueFromContext(ctx: {
  modelRegistry: {
    getAll(): unknown[];
    getProviderAuthStatus?: GetProviderAuthStatusFn;
  };
}): ModelInfo[] {
  const models: ModelInfo[] = [];
  const seen = new Set<string>();
  for (const raw of ctx.modelRegistry.getAll()) {
    const model = raw as {
      provider?: unknown;
      id?: unknown;
      cost?: { input?: number; output?: number };
      contextWindow?: number;
      maxTokens?: number;
      reasoning?: boolean;
      type?: string;
    };
    if (typeof model.provider !== "string" || typeof model.id !== "string") continue;
    if (model.type === "image" || model.type === "classifier") continue;
    const key = `${model.provider}/${model.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    models.push({
      provider: model.provider,
      id: model.id,
      ...(model.cost ? { cost: model.cost } : {}),
      ...(typeof model.contextWindow === "number" ? { contextWindow: model.contextWindow } : {}),
      ...(typeof model.maxTokens === "number" ? { maxTokens: model.maxTokens } : {}),
      ...(typeof model.reasoning === "boolean" ? { reasoning: model.reasoning } : {}),
    });
  }
  return models;
}

function requiredRefs(plan: readonly Assignment[]): string[] {
  return plan
    .filter((assignment) => assignment.status !== "unmanaged" || assignment.currentModel)
    .map((assignment) =>
      assignment.status === "unmanaged" ? assignment.currentModel ?? "" : assignment.recommended,
    )
    .filter(Boolean);
}

export default function agentModelsExtension(pi: ExtensionAPI) {
  pi.registerCommand("agent-models", {
    description: "Review/apply role-based subagent models and sync enabledModels",
    getArgumentCompletions: (prefix) => {
      if (prefix.startsWith("-")) {
        return ["--project", "--yes"]
          .filter((flag) => flag.startsWith(prefix))
          .map((flag) => ({ value: flag, label: flag }));
      }
      const matches = ["review", "apply", "sync"].filter((command) => command.startsWith(prefix));
      return matches.length > 0 ? matches.map((command) => ({ value: command, label: command })) : null;
    },
    handler: async (args, ctx) => {
      const tokens = args.trim().split(/\s+/).filter(Boolean);
      const includeProject = tokens.includes("--project");
      const acceptAll = tokens.includes("--yes");
      const subcommand = tokens.find((token) => !token.startsWith("-")) ?? "review";

      if (!["review", "apply", "sync"].includes(subcommand)) {
        ctx.ui.notify(
          "Usage: /agent-models [review|apply|sync] [--project] [--yes]",
          "warning",
        );
        return;
      }

      const agents: AgentFile[] = [
        ...loadAgents(USER_AGENTS_DIR),
        ...(includeProject ? loadAgents(join(ctx.cwd, ".pi", "agents")) : []),
      ];
      if (agents.length === 0) {
        ctx.ui.notify(
          `No agent files found in ${USER_AGENTS_DIR}${includeProject ? " or .pi/agents" : ""}.`,
          "error",
        );
        return;
      }

      const models = catalogueFromContext(ctx);
      if (models.length === 0) {
        ctx.ui.notify("No models available in the current catalogue.", "error");
        return;
      }

      // Discover which providers have configured auth.
      const allProviders = [...new Set(models.map((model) => model.provider))];
      const availableProvidersArray = authProviderIdsFromRegistry(
        allProviders,
        ctx.modelRegistry,
      );
      if (availableProvidersArray.length === 0) {
        ctx.ui.notify(
          "No providers with configured auth found. Log in to a provider with /auth.",
          "warning",
        );
      }

      const availableProviders = new Set(availableProvidersArray);
      const plan = planAgentAssignments(agents, models, ROLE_POLICIES, availableProviders);
      const proposed = plan.filter(
        (assignment) => assignment.changed && assignment.status !== "unmanaged",
      );

      let decisions: ChangeDecision[] = [];
      if (subcommand === "apply") {
        if (!ctx.hasUI || acceptAll) {
          decisions = proposed.map((assignment) => ({
            agent: assignment.agent,
            action: "accept" as const,
          }));
        } else {
          let bulk: ChangeAction | undefined;
          for (const assignment of proposed) {
            if (bulk === "accept" || bulk === "reject") {
              decisions.push({ agent: assignment.agent, action: bulk });
              continue;
            }

            const current = assignment.currentModel ?? "(none)";
            const choice = await ctx.ui.select(
              `${assignment.agent}: ${current} → ${assignment.recommended}`,
              ["Accept", "Reject", "Amend", "Accept all remaining", "Reject all remaining"],
            );

            if (choice === "Accept all remaining") {
              bulk = "accept";
              decisions.push({ agent: assignment.agent, action: "accept" });
            } else if (choice === "Reject all remaining" || choice === undefined) {
              bulk = "reject";
              decisions.push({ agent: assignment.agent, action: "reject" });
            } else if (choice === "Amend") {
              let amended = await ctx.ui.input(
                `Model ref for ${assignment.agent} (provider/model[:thinking])`,
                assignment.recommended,
              );
              const isKnownRef = (ref: string): boolean => {
                const parsed = parseModelRef(ref.trim());
                return Boolean(
                  parsed &&
                    models.some(
                      (model) => model.provider === parsed.provider && model.id === parsed.modelId,
                    ),
                );
              };
              while (amended !== undefined && !isKnownRef(amended)) {
                ctx.ui.notify(
                  `Unknown model ref "${amended}"; pick a provider/model available in this catalogue.`,
                  "warning",
                );
                amended = await ctx.ui.input(
                  `Model ref for ${assignment.agent} (provider/model[:thinking])`,
                  assignment.recommended,
                );
              }
              decisions.push(
                amended === undefined
                  ? { agent: assignment.agent, action: "reject" }
                  : { agent: assignment.agent, action: "amend", modelRef: amended.trim() },
              );
            } else if (choice === "Reject") {
              decisions.push({ agent: assignment.agent, action: "reject" });
            } else {
              decisions.push({ agent: assignment.agent, action: "accept" });
            }
          }
        }
      }

      const resolved = subcommand === "apply" ? resolveChanges(plan, decisions, models) : [];

      const settings = readSettings();
      const hadTrailingNewline = existsSync(SETTINGS_PATH)
        ? readFileSync(SETTINGS_PATH, "utf8").endsWith("\n")
        : true;
      const enabledModels = Array.isArray(settings.enabledModels)
        ? (settings.enabledModels as unknown[]).filter((v): v is string => typeof v === "string")
        : [];
      const required = subcommand === "apply" ? effectiveRefs(plan, resolved) : requiredRefs(plan);
      const sync = syncEnabledModels(enabledModels, models, required);
      const twins = pruneStandardTwins(sync.next, models);
      sync.next = twins.next;
      sync.dropped = [...sync.dropped, ...twins.dropped];

      const errors: string[] = [];
      let applied = false;
      let appliedChanges = 0;
      let rejectedChanges = 0;

      if (subcommand !== "review") {
        if (subcommand === "apply") {
          for (const change of resolved) {
            if (!change.write) {
              rejectedChanges += 1;
              continue;
            }
            const modelRef = change.modelRef;
            if (!modelRef) continue;
            try {
              const content = readFileSync(change.filePath, "utf8");
              const withModel = setAgentModelInContent(content, modelRef);
              if (withModel === content) {
                errors.push(`${change.agent}: no frontmatter found; skipped`);
                continue;
              }
              snapshotFile(change.filePath);
              writeFileAtomic(change.filePath, withModel);
              appliedChanges += 1;
            } catch (error) {
              errors.push(
                `${change.agent}: ${error instanceof Error ? error.message : String(error)}`,
              );
            }
          }
          for (const change of resolved) {
            if (change.error) errors.push(change.error);
          }
        }

        const settingsChanged =
          !Array.isArray(settings.enabledModels) ||
          JSON.stringify(settings.enabledModels) !== JSON.stringify(sync.next);
        if (settingsChanged && (sync.added.length > 0 || sync.dropped.length > 0 || !Array.isArray(settings.enabledModels))) {
          settings.enabledModels = sync.next;
          try {
            writeSettings(settings, hadTrailingNewline);
          } catch (error) {
            errors.push(`settings.json: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        applied = true;
      }

      const report = formatReview(plan, sync, {
        applied,
        appliedChanges,
        rejectedChanges,
        errors,
        twins,
      });
      pi.sendMessage(
        { customType: "agent-models", content: report, display: true },
        { triggerTurn: false },
      );
    },
  });
}

// Re-exports for tests and external callers.
export type { QualityRule };
