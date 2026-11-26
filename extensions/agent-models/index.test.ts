import { describe, it, expect } from "vitest";

import {
  ROLE_POLICIES,
  formatModelRef,
  matchModelPattern,
  parseAgentFrontmatter,
  parseModelRef,
  planAgentAssignments,
  pruneStandardTwins,
  resolveChanges,
  effectiveRefs,
  selectModel,
  setAgentModelInContent,
  syncEnabledModels,
  formatReview,
  authProviderIds,
  authProviderIdsFromRegistry,
  type AgentFile,
  type ModelInfo,
} from "./index.ts";

// ---------------------------------------------------------------------------
// Model refs
// ---------------------------------------------------------------------------

describe("parseModelRef", () => {
  it("parses a simple provider/model ref", () => {
    expect(parseModelRef("neuralwatt/glm-5.3")).toEqual({
      provider: "neuralwatt",
      modelId: "glm-5.3",
    });
  });

  it("parses a thinking level suffix", () => {
    expect(parseModelRef("neuralwatt/mimo-v2.6-pro-flex:low")).toEqual({
      provider: "neuralwatt",
      modelId: "mimo-v2.6-pro-flex",
      thinkingLevel: "low",
    });
  });

  it("keeps slashes in the model id (openrouter)", () => {
    expect(parseModelRef("openrouter/anthropic/claude-opus-5.5:medium")).toEqual({
      provider: "openrouter",
      modelId: "anthropic/claude-opus-5.5",
      thinkingLevel: "medium",
    });
  });

  it("treats an unknown colon suffix as part of the model id", () => {
    expect(parseModelRef("openrouter/vendor/model:beta")).toEqual({
      provider: "openrouter",
      modelId: "vendor/model:beta",
    });
  });

  it("returns null for refs without a provider", () => {
    expect(parseModelRef("glm-5.3")).toBeNull();
    expect(parseModelRef("")).toBeNull();
  });
});

describe("formatModelRef", () => {
  it("omits the thinking level when absent", () => {
    expect(formatModelRef("neuralwatt", "glm-5.3")).toBe("neuralwatt/glm-5.3");
  });

  it("appends the thinking level when present", () => {
    expect(formatModelRef("neuralwatt", "glm-5.3-flex", "low")).toBe(
      "neuralwatt/glm-5.3-flex:low",
    );
  });
});

describe("matchModelPattern", () => {
  it("matches exact provider/model pairs", () => {
    expect(matchModelPattern("neuralwatt/glm-5.3", "neuralwatt", "glm-5.3")).toBe(true);
    expect(matchModelPattern("neuralwatt/glm-5.3", "neuralwatt", "glm-5.3-flex")).toBe(false);
  });

  it("supports * wildcards in the model id", () => {
    expect(
      matchModelPattern("openrouter/anthropic/claude-opus-*", "openrouter", "anthropic/claude-opus-5.5"),
    ).toBe(true);
    expect(
      matchModelPattern("neuralwatt/kimi-k3.1-pro*", "neuralwatt", "kimi-k3.1-pro-flex"),
    ).toBe(true);
  });

  it("supports * across the whole ref", () => {
    expect(matchModelPattern("neuralwatt/*", "neuralwatt", "any-model")).toBe(true);
    expect(matchModelPattern("*", "openrouter", "anthropic/claude-opus-5.5")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Auth providers
// ---------------------------------------------------------------------------

describe("authProviderIds", () => {
  it("lists only providers whose auth status is configured", () => {
    const status = (id: string, configured: boolean) => (p: string) =>
      p === id ? { configured } : { configured: false };
    const providers = ["neuralwatt", "anthropic", "openrouter", "groq"];
    const registry = {
      getProviderAuthStatus: (provider: string) => ({
        neuralwatt: { configured: true },
        anthropic: { configured: false },
        openrouter: { configured: true },
        groq: { configured: false },
      })[provider] ?? { configured: false },
    };
    expect(authProviderIds(providers, registry.getProviderAuthStatus)).toEqual([
      "neuralwatt",
      "openrouter",
    ]);
    expect(authProviderIds(["neuralwatt"], status("neuralwatt", true))).toEqual(["neuralwatt"]);
  });

  it("treats a missing registry as no providers", () => {
    expect(authProviderIds(["neuralwatt", "anthropic"], undefined)).toEqual([]);
  });
});

describe("authProviderIdsFromRegistry", () => {
  it("calls getProviderAuthStatus with the registry as receiver", () => {
    // Real registries keep state on `this`, so a detached method throws.
    const registry = {
      configured: new Set(["neuralwatt"]),
      getProviderAuthStatus(provider: string) {
        return { configured: this.configured.has(provider) };
      },
    };
    expect(authProviderIdsFromRegistry(["neuralwatt", "anthropic"], registry)).toEqual([
      "neuralwatt",
    ]);
  });

  it("treats a missing registry as no providers", () => {
    expect(authProviderIdsFromRegistry(["neuralwatt"], undefined)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Catalogue fixtures
// ---------------------------------------------------------------------------

const MODELS: ModelInfo[] = [
  // Tracking aliases: the stable pins the role policies use.
  { provider: "neuralwatt", id: "nw-large-flex", reasoning: true, contextWindow: 1_048_560, maxTokens: 131_072, cost: { input: 1.3, output: 6.5 } },
  { provider: "neuralwatt", id: "nw-small-flex", reasoning: true, contextWindow: 262_128, maxTokens: 131_072, cost: { input: 0.2925, output: 2.08 } },
  { provider: "neuralwatt", id: "nw-flash-flex", reasoning: true, contextWindow: 1_048_560, maxTokens: 393_216, cost: { input: 0.0975, output: 0.39 } },
  // Named families stay in the catalogue; policies must not pin them.
  { provider: "neuralwatt", id: "mimo-v2.6-pro-flex", reasoning: true, contextWindow: 1_048_560, maxTokens: 393_216, cost: { input: 0.28275, output: 0.5655 } },
  { provider: "neuralwatt", id: "glm-5.3-flex", reasoning: true, contextWindow: 1_048_560, maxTokens: 32_000, cost: { input: 0.9425, output: 2.925 } },
  { provider: "neuralwatt", id: "glm-5.3", reasoning: true, contextWindow: 1_048_560, maxTokens: 32_000, cost: { input: 1.45, output: 4.5 } },
  { provider: "neuralwatt", id: "kimi-k3.1-pro-flex", reasoning: true, contextWindow: 1_048_560, maxTokens: 32_000, cost: { input: 1.3, output: 6.5 } },
  { provider: "neuralwatt", id: "deepseek-v4.1-flash-flex", reasoning: true, contextWindow: 1_048_560, maxTokens: 393_216, cost: { input: 0.0975, output: 0.39 } },
  { provider: "neuralwatt", id: "clef-flash", reasoning: false, contextWindow: 262_128, maxTokens: 32_000, cost: { input: 0.18, output: 0 } },
  // Anthropic direct is preferred over the OpenRouter resale of the same model.
  { provider: "anthropic", id: "claude-opus-5.5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000, cost: { input: 4, output: 20 } },
  { provider: "anthropic", id: "claude-sonnet-5.5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000, cost: { input: 2, output: 10 } },
  { provider: "openrouter", id: "anthropic/claude-opus-5.5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000, cost: { input: 4, output: 20 } },
  { provider: "openrouter", id: "anthropic/claude-sonnet-5.5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000, cost: { input: 2, output: 10 } },
  { provider: "openrouter", id: "anthropic/claude-sonnet-5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000, cost: { input: 1.5, output: 7.5 } },
  // Batch-only endpoints are cheaper but not interactive; they must never win.
  { provider: "openrouter", id: "anthropic/claude-opus-5.5:batch", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000, cost: { input: 2, output: 10 } },
  { provider: "openrouter", id: "anthropic/claude-sonnet-5.5:batch", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000, cost: { input: 1, output: 5 } },
];

// ---------------------------------------------------------------------------
// Policy shape
// ---------------------------------------------------------------------------

describe("role policies", () => {
  const roles = ["scout", "planner", "tester", "builder", "refiner", "reviewer", "milestone-gate", "worker"];

  it("defines a policy for every team role", () => {
    for (const role of roles) {
      expect(ROLE_POLICIES[role], `missing policy for ${role}`).toBeDefined();
    }
  });

  it("puts quality first for gatekeeping and management", () => {
    expect(ROLE_POLICIES["milestone-gate"].intent).toBe("gatekeeping");
    expect(ROLE_POLICIES["milestone-gate"].qualityFirst).toBe(true);
    expect(ROLE_POLICIES.reviewer.intent).toBe("management");
    expect(ROLE_POLICIES.reviewer.qualityFirst).toBe(true);
    expect(ROLE_POLICIES.planner.intent).toBe("management");
    expect(ROLE_POLICIES.planner.qualityFirst).toBe(true);
  });

  it("prefers flex variants before standard variants when both are listed", () => {
    for (const role of roles) {
      const prefs = ROLE_POLICIES[role].preferences;
      for (const pref of prefs) {
        const flex = pref.endsWith("-flex") ? pref : `${pref.replace(/\*$/, "")}-flex`;
        const baseIndex = prefs.indexOf(pref);
        const flexIndex = prefs.indexOf(flex);
        if (!pref.endsWith("-flex") && !pref.includes("*") && flexIndex !== -1) {
          expect(flexIndex, `${role}: flex should precede ${pref}`).toBeLessThan(baseIndex);
        }
      }
    }
  });

  it("puts neuralwatt ahead of openrouter for delivery roles", () => {
    expect(ROLE_POLICIES.builder.preferences[0].startsWith("neuralwatt/")).toBe(true);
    expect(ROLE_POLICIES.tester.preferences[0].startsWith("neuralwatt/")).toBe(true);
    expect(ROLE_POLICIES.refiner.preferences[0].startsWith("neuralwatt/")).toBe(true);
    expect(ROLE_POLICIES.scout.preferences[0].startsWith("neuralwatt/")).toBe(true);
    expect(ROLE_POLICIES.worker.preferences[0].startsWith("neuralwatt/")).toBe(true);
  });

  it("leads milestone-gate and reviewer with the frontier model (quality over provider preference)", () => {
    expect(ROLE_POLICIES["milestone-gate"].preferences[0]).toMatch(/claude-opus/);
    expect(ROLE_POLICIES.reviewer.preferences[0]).toMatch(/claude-sonnet/);
  });

  it("asks Anthropic direct before OpenRouter in every policy", () => {
    for (const role of roles) {
      const prefs = ROLE_POLICIES[role].preferences;
      const anthropic = prefs.findIndex((pref) => pref.startsWith("anthropic/"));
      const openrouter = prefs.findIndex((pref) => pref.startsWith("openrouter/"));
      if (anthropic !== -1 && openrouter !== -1) {
        expect(anthropic, `${role}: anthropic should precede openrouter`).toBeLessThan(openrouter);
      }
    }
  });

  it("leads the gates with Anthropic direct rather than the OpenRouter resale", () => {
    expect(ROLE_POLICIES["milestone-gate"].preferences[0]).toMatch(/^anthropic\/claude-opus/);
    expect(ROLE_POLICIES.reviewer.preferences[0]).toMatch(/^anthropic\/claude-sonnet/);
  });

  it("puts neuralwatt ahead of anthropic wherever it lists both", () => {
    for (const role of roles) {
      const prefs = ROLE_POLICIES[role].preferences;
      const neuralwatt = prefs.findIndex((pref) => pref.startsWith("neuralwatt/"));
      const anthropic = prefs.findIndex((pref) => pref.startsWith("anthropic/"));
      if (neuralwatt !== -1 && anthropic !== -1) {
        expect(neuralwatt, `${role}: neuralwatt should precede anthropic`).toBeLessThan(anthropic);
      }
    }
  });

  it("pins Neuralwatt tracking aliases for delivery and recon roles", () => {
    const alias = /^neuralwatt\/nw-(?:small|flash|large)-flex$/;
    for (const role of ["builder", "tester", "refiner", "scout", "worker"]) {
      expect(ROLE_POLICIES[role].preferences[0], `${role} should lead with an alias`).toMatch(alias);
    }
  });
});

// ---------------------------------------------------------------------------
// Model selection
// ---------------------------------------------------------------------------

describe("selectModel", () => {
  it("picks the first available preferred model", () => {
    const model = selectModel(ROLE_POLICIES["milestone-gate"], MODELS);
    expect(model?.provider).toBe("anthropic");
    expect(model?.id).toBe("claude-opus-5.5");
  });

  it("keeps the reviewer on Sonnet for management quality", () => {
    const model = selectModel(ROLE_POLICIES.reviewer, MODELS);
    expect(model?.provider).toBe("anthropic");
    expect(model?.id).toBe("claude-sonnet-5.5");
  });

  it("prefers Anthropic direct over OpenRouter when both resell the same model", () => {
    const policy = {
      ...ROLE_POLICIES.builder,
      preferences: ["anthropic/claude-sonnet-*", "openrouter/anthropic/claude-sonnet-*"],
    };
    const model = selectModel(policy, MODELS);
    expect(model?.provider).toBe("anthropic");
    expect(model?.id).toBe("claude-sonnet-5.5");
  });

  it("prefers Neuralwatt over Anthropic and OpenRouter when quality ties", () => {
    const tie: ModelInfo[] = [
      { provider: "openrouter", id: "tie-model", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 },
      { provider: "anthropic", id: "tie-model", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 },
      { provider: "neuralwatt", id: "tie-model", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 },
    ];
    const policy = { ...ROLE_POLICIES.builder, preferences: ["doesnotexist/*"] };
    expect(selectModel(policy, tie)?.provider).toBe("neuralwatt");
    expect(selectModel(policy, tie.filter((m) => m.provider !== "neuralwatt"))?.provider).toBe(
      "anthropic",
    );
    expect(selectModel(policy, tie.filter((m) => m.provider === "openrouter"))?.provider).toBe(
      "openrouter",
    );
  });

  it("breaks a quality-first provider tie in favour of Anthropic over OpenRouter", () => {
    const tie: ModelInfo[] = [
      { provider: "openrouter", id: "anthropic/claude-opus-5.5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 },
      { provider: "anthropic", id: "claude-opus-5.5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 },
    ];
    const policy = { ...ROLE_POLICIES["milestone-gate"], preferences: ["doesnotexist/*"] };
    expect(selectModel(policy, tie)?.provider).toBe("anthropic");
  });

  it("upgrades the planner to a neuralwatt quality model", () => {
    const model = selectModel(ROLE_POLICIES.planner, MODELS);
    expect(model?.provider).toBe("neuralwatt");
    expect(model?.id).toBe("kimi-k3.1-pro-flex");
  });

  it("uses flex variants for delivery roles", () => {
    expect(selectModel(ROLE_POLICIES.builder, MODELS)?.id).toBe("nw-small-flex");
    expect(selectModel(ROLE_POLICIES.tester, MODELS)?.id).toBe("nw-large-flex");
    expect(selectModel(ROLE_POLICIES.refiner, MODELS)?.id).toBe("nw-large-flex");
    expect(selectModel(ROLE_POLICIES.scout, MODELS)?.id).toBe("nw-flash-flex");
    expect(selectModel(ROLE_POLICIES.worker, MODELS)?.id).toBe("nw-flash-flex");
  });

  it("ranks nw-small above nw-flash when no preference matches", () => {
    const policy = { ...ROLE_POLICIES.scout, preferences: ["doesnotexist/*"] };
    const flashAndSmall = MODELS.filter((m) => m.id === "nw-flash-flex" || m.id === "nw-small-flex");
    expect(selectModel(policy, flashAndSmall)?.id).toBe("nw-small-flex");
  });

  it("skips unavailable preferences and falls through to the next pattern", () => {
    const withoutKimi = MODELS.filter((m) => m.id !== "kimi-k3.1-pro-flex");
    const planner = { ...ROLE_POLICIES.planner, preferences: ["neuralwatt/kimi-k3.1-pro-flex", "neuralwatt/glm-5.3-flex"] };
    expect(selectModel(planner, withoutKimi)?.id).toBe("glm-5.3-flex");
  });

  it("falls back to the best-quality neuralwatt model when no preference matches", () => {
    const noPrefs = { ...ROLE_POLICIES.builder, preferences: ["doesnotexist/*"] };
    expect(selectModel(noPrefs, MODELS)?.provider).toBe("neuralwatt");
  });

  it("never selects the decision-only clef model", () => {
    const onlyClef = MODELS.filter((m) => m.id === "clef-flash");
    expect(selectModel(ROLE_POLICIES.builder, onlyClef)).toBeUndefined();
  });

  it("respects minContextWindow requirements", () => {
    const small = { ...ROLE_POLICIES.builder, preferences: ["neuralwatt/glm-5.3-flex"], minContextWindow: 2_000_000 };
    expect(selectModel(small, MODELS)).toBeUndefined();
  });

  it("prefers flex over the standard variant when a wildcard matches both", () => {
    const policy = {
      ...ROLE_POLICIES.builder,
      preferences: ["neuralwatt/glm-5.3*"],
    };
    expect(selectModel(policy, MODELS)?.id).toBe("glm-5.3-flex");
  });

  it("ignores batch-only variants even when they are cheaper", () => {
    expect(selectModel(ROLE_POLICIES["milestone-gate"], MODELS)?.id).toBe("claude-opus-5.5");
    expect(selectModel(ROLE_POLICIES.reviewer, MODELS)?.id).toBe("claude-sonnet-5.5");
  });

  it("prefers the newer model version within the same family", () => {
    // claude-sonnet-5 is cheaper than 5.5, so version must beat price here.
    expect(selectModel(ROLE_POLICIES.reviewer, MODELS)?.id).toBe("claude-sonnet-5.5");
  });

  it("is deterministic when cost and quality tie", () => {
    const a: ModelInfo = { provider: "neuralwatt", id: "aaa-flex", reasoning: true, contextWindow: 200_000, maxTokens: 32_000, cost: { input: 1, output: 1 } };
    const b: ModelInfo = { provider: "neuralwatt", id: "bbb-flex", reasoning: true, contextWindow: 200_000, maxTokens: 32_000, cost: { input: 1, output: 1 } };
    const noPrefs = { ...ROLE_POLICIES.builder, preferences: ["nope/*"] };
    expect(selectModel(noPrefs, [b, a])?.id).toBe("aaa-flex");
  });

  it("only considers models from authed providers", () => {
    // With Anthropic logged out, the gate must not pick Anthropic direct.
    const model = selectModel(ROLE_POLICIES["milestone-gate"], MODELS, {
      authedProviders: new Set(["neuralwatt", "openrouter"]),
    });
    expect(model?.provider).toBe("openrouter");
    expect(model?.id).toBe("anthropic/claude-opus-5.5");

    // With OpenRouter logged out, the gate picks Anthropic direct.
    const model2 = selectModel(ROLE_POLICIES["milestone-gate"], MODELS, {
      authedProviders: new Set(["neuralwatt", "anthropic"]),
    });
    expect(model2?.provider).toBe("anthropic");

    // No authed providers: nothing to select.
    expect(selectModel(ROLE_POLICIES["milestone-gate"], MODELS, { authedProviders: new Set() })).toBeUndefined();
  });

  it("falls back to the best-quality model within authed providers only", () => {
    const policy = { ...ROLE_POLICIES.planner, preferences: ["doesnotexist/*"] };
    const model = selectModel(policy, MODELS, {
      authedProviders: new Set(["anthropic"]),
    });
    expect(model?.provider).toBe("anthropic");
    expect(model?.id).toBe("claude-opus-5.5");
  });

  it("selects Anthropic direct when all three providers are authed", () => {
    const model = selectModel(ROLE_POLICIES["milestone-gate"], MODELS, {
      authedProviders: new Set(["neuralwatt", "anthropic", "openrouter"]),
    });
    expect(model?.provider).toBe("anthropic");
  });
});

// ---------------------------------------------------------------------------
// Agent frontmatter
// ---------------------------------------------------------------------------

const AGENT_FILE = `---
name: builder
description: Implements things.
model: neuralwatt/mimo-v2.6-pro-flex:low
---

Body line one.
Body line two.
`;

describe("parseAgentFrontmatter", () => {
  it("extracts name and model", () => {
    expect(parseAgentFrontmatter(AGENT_FILE)).toEqual({
      name: "builder",
      currentModel: "neuralwatt/mimo-v2.6-pro-flex:low",
    });
  });

  it("handles quoted model values", () => {
    const parsed = parseAgentFrontmatter(`---\nname: scout\nmodel: "neuralwatt/glm-5.3-flex:off"\n---\n`);
    expect(parsed?.currentModel).toBe("neuralwatt/glm-5.3-flex:off");
  });

  it("returns an undefined model when the field is absent", () => {
    expect(parseAgentFrontmatter(`---\nname: planner\n---\n`)?.currentModel).toBeUndefined();
  });

  it("returns null when there is no frontmatter or name", () => {
    expect(parseAgentFrontmatter("just body")).toBeNull();
    expect(parseAgentFrontmatter("---\ndescription: x\n---\n")).toBeNull();
  });
});

describe("setAgentModelInContent", () => {
  it("replaces an existing model line and preserves the body", () => {
    const next = setAgentModelInContent(AGENT_FILE, "neuralwatt/kimi-k3.1-pro-flex:medium");
    expect(next).toContain("model: neuralwatt/kimi-k3.1-pro-flex:medium");
    expect(next).not.toContain("mimo-v2.6-pro-flex");
    expect(next).toContain("Body line one.\nBody line two.");
    expect(next).toContain("description: Implements things.");
  });

  it("inserts a model line when missing, before the closing delimiter", () => {
    const next = setAgentModelInContent(`---\nname: planner\ndescription: Plans.\n---\n\nBody.\n`, "neuralwatt/glm-5.3-flex:low");
    expect(next).toBe(`---\nname: planner\ndescription: Plans.\nmodel: neuralwatt/glm-5.3-flex:low\n---\n\nBody.\n`);
  });

  it("does not alter content without frontmatter", () => {
    const raw = "no frontmatter here";
    expect(setAgentModelInContent(raw, "neuralwatt/glm-5.3-flex:low")).toBe(raw);
  });
});

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

const AGENTS: AgentFile[] = [
  { name: "builder", filePath: "/agents/builder.md", currentModel: "neuralwatt/nw-small-flex:low" },
  { name: "planner", filePath: "/agents/planner.md", currentModel: "neuralwatt/mimo-v2.6-pro-flex:medium" },
  { name: "milestone-gate", filePath: "/agents/milestone-gate.md", currentModel: "anthropic/claude-opus-5.5:medium" },
  { name: "scout", filePath: "/agents/scout.md", currentModel: "neuralwatt/nw-flash-flex:off" },
  { name: "unknown-agent", filePath: "/agents/unknown.md", currentModel: "neuralwatt/glm-5.3-flex:low" },
];

describe("planAgentAssignments", () => {
  it("marks already-correct assignments as unchanged", () => {
    const plan = planAgentAssignments(AGENTS, MODELS);
    const builder = plan.find((p) => p.agent === "builder")!;
    expect(builder.recommended).toBe("neuralwatt/nw-small-flex:low");
    expect(builder.changed).toBe(false);
    expect(builder.status).toBe("ok");
  });

  it("recommends an upgrade for the planner", () => {
    const plan = planAgentAssignments(AGENTS, MODELS);
    const planner = plan.find((p) => p.agent === "planner")!;
    expect(planner.recommended).toBe("neuralwatt/kimi-k3.1-pro-flex:medium");
    expect(planner.changed).toBe(true);
    expect(planner.status).toBe("update");
  });

  it("keeps the milestone gate on the frontier model", () => {
    const plan = planAgentAssignments(AGENTS, MODELS);
    const gate = plan.find((p) => p.agent === "milestone-gate")!;
    expect(gate.currentModel).toBe("anthropic/claude-opus-5.5:medium");
    expect(gate.changed).toBe(false);
  });

  it("moves the gate off the OpenRouter resale onto Anthropic direct", () => {
    const agents = [{ name: "milestone-gate", filePath: "/agents/milestone-gate.md", currentModel: "openrouter/anthropic/claude-opus-5.5:medium" }];
    const plan = planAgentAssignments(agents, MODELS);
    expect(plan[0].recommended).toBe("anthropic/claude-opus-5.5:medium");
    expect(plan[0].status).toBe("update");
  });

  it("flags a current model that is not in the catalogue", () => {
    const agents = [{ name: "reviewer", filePath: "/agents/reviewer.md", currentModel: "openrouter/anthropic/claude-sonnet-4" }];
    const plan = planAgentAssignments(agents, MODELS);
    expect(plan[0].status).toBe("unavailable");
    expect(plan[0].recommended).toBe("anthropic/claude-sonnet-5.5:medium");
    expect(plan[0].changed).toBe(true);
  });

  it("recommends a model when the agent has none", () => {
    const agents = [{ name: "tester", filePath: "/agents/tester.md" }];
    const plan = planAgentAssignments(agents, MODELS);
    expect(plan[0].status).toBe("missing");
    expect(plan[0].recommended).toBe("neuralwatt/nw-large-flex:low");
    expect(plan[0].changed).toBe(true);
  });

  it("skips agents without a role policy", () => {
    const plan = planAgentAssignments(AGENTS, MODELS);
    const unknown = plan.find((p) => p.agent === "unknown-agent")!;
    expect(unknown.status).toBe("unmanaged");
    expect(unknown.changed).toBe(false);
    expect(unknown.recommended).toBeDefined();
  });

  it("recommends from authed providers only when authed providers are given", () => {
    const agents = [{ name: "milestone-gate", filePath: "/agents/milestone-gate.md", currentModel: "openrouter/anthropic/claude-opus-5.5:medium" }];
    const plan = planAgentAssignments(agents, MODELS, undefined, new Set(["neuralwatt", "openrouter"]));
    const gate = plan[0];
    expect(gate.recommended).toBe("openrouter/anthropic/claude-opus-5.5:medium");
    expect(gate.status).toBe("ok");
  });

  it("flags managed agents as unavailable when their provider is not logged in", () => {
    const agents = [{ name: "milestone-gate", filePath: "/agents/milestone-gate.md", currentModel: "anthropic/claude-opus-5.5:medium" }];
    const plan = planAgentAssignments(agents, MODELS, undefined, new Set(["neuralwatt", "openrouter"]));
    expect(plan[0].status).toBe("unavailable");
    expect(plan[0].recommended).toBe("openrouter/anthropic/claude-opus-5.5:medium");
    expect(plan[0].changed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Accept / reject / amend decisions
// ---------------------------------------------------------------------------

describe("resolveChanges", () => {
  const plan = planAgentAssignments(AGENTS, MODELS);
  const planner = plan.find((p) => p.agent === "planner")!;

  it("accepts the recommended ref and writes it", () => {
    const [change] = resolveChanges(plan, [{ agent: "planner", action: "accept" }], MODELS);
    expect(change.agent).toBe("planner");
    expect(change.action).toBe("accept");
    expect(change.write).toBe(true);
    expect(change.modelRef).toBe(planner.recommended);
    expect(change.error).toBeUndefined();
  });

  it("rejects a change and keeps the current model", () => {
    const [change] = resolveChanges(plan, [{ agent: "planner", action: "reject" }], MODELS);
    expect(change.write).toBe(false);
    expect(change.modelRef).toBe(planner.currentModel);
  });

  it("amends a change with a caller-supplied ref", () => {
    const [change] = resolveChanges(plan, [
      { agent: "planner", action: "amend", modelRef: "anthropic/claude-opus-5.5:high" },
    ], MODELS);
    expect(change.write).toBe(true);
    expect(change.modelRef).toBe("anthropic/claude-opus-5.5:high");
  });

  it("refuses an amendment that is not a provider/model ref", () => {
    const [change] = resolveChanges(plan, [
      { agent: "planner", action: "amend", modelRef: "not-a-model-ref" },
    ], MODELS);
    expect(change.write).toBe(false);
    expect(change.modelRef).toBe(planner.currentModel);
    expect(change.error).toMatch(/invalid/i);
  });

  it("refuses an amendment that is not in the catalogue", () => {
    const [change] = resolveChanges(plan, [
      { agent: "planner", action: "amend", modelRef: "anthropic/claude-opus-9" },
    ], MODELS);
    expect(change.write).toBe(false);
    expect(change.modelRef).toBe(planner.currentModel);
    expect(change.error).toMatch(/not available/i);
  });

  it("treats a missing decision as a rejection", () => {
    const [change] = resolveChanges(plan, [], MODELS);
    expect(change.action).toBe("reject");
    expect(change.write).toBe(false);
  });

  it("only returns managed assignments that propose a change", () => {
    const agents = resolveChanges(plan, plan.map((p) => ({ agent: p.agent, action: "accept" as const })), MODELS);
    expect(agents.map((change) => change.agent)).toEqual(["planner"]);
  });
});

describe("effectiveRefs", () => {
  it("uses the recommended ref for accepted changes and the current ref otherwise", () => {
    const agents: AgentFile[] = [
      { name: "builder", filePath: "/agents/builder.md", currentModel: "neuralwatt/nw-flash-flex:low" },
      { name: "planner", filePath: "/agents/planner.md", currentModel: "neuralwatt/mimo-v2.6-pro-flex:medium" },
      { name: "unknown-agent", filePath: "/agents/unknown.md", currentModel: "openrouter/anthropic/claude-sonnet-5.5" },
    ];
    const plan = planAgentAssignments(agents, MODELS);
    const changes = resolveChanges(plan, [
      { agent: "builder", action: "accept" },
      { agent: "planner", action: "reject" },
    ], MODELS);
    expect(effectiveRefs(plan, changes)).toEqual([
      "neuralwatt/nw-small-flex:low",
      "neuralwatt/mimo-v2.6-pro-flex:medium",
      "openrouter/anthropic/claude-sonnet-5.5",
    ]);
  });

  it("falls back to the recommendation when a rejected agent had no model", () => {
    const agents: AgentFile[] = [{ name: "tester", filePath: "/agents/tester.md" }];
    const plan = planAgentAssignments(agents, MODELS);
    const changes = resolveChanges(plan, [{ agent: "tester", action: "reject" }], MODELS);
    expect(effectiveRefs(plan, changes)).toEqual(["neuralwatt/nw-large-flex:low"]);
  });
});

// ---------------------------------------------------------------------------
// enabledModels sync
// ---------------------------------------------------------------------------

describe("syncEnabledModels", () => {
  const available: ModelInfo[] = [
    { provider: "neuralwatt", id: "glm-5.3-flex", reasoning: true, contextWindow: 1_000_000, maxTokens: 32_000 },
    { provider: "neuralwatt", id: "mimo-v2.6-pro-flex", reasoning: true, contextWindow: 1_000_000, maxTokens: 32_000 },
    { provider: "openrouter", id: "anthropic/claude-opus-5.5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 },
  ];

  it("drops exact entries that no longer exist", () => {
    const result = syncEnabledModels(
      ["neuralwatt/glm-5.3-flex", "neuralwatt/kimi-k3-flex"],
      available,
      [],
    );
    expect(result.dropped).toEqual(["neuralwatt/kimi-k3-flex"]);
    expect(result.next).toEqual(["neuralwatt/glm-5.3-flex"]);
  });

  it("adds required models that are not covered by an existing entry", () => {
    const result = syncEnabledModels(
      ["neuralwatt/glm-5.3-flex"],
      available,
      ["neuralwatt/mimo-v2.6-pro-flex:low", "neuralwatt/glm-5.3-flex:low"],
    );
    expect(result.added).toEqual(["neuralwatt/mimo-v2.6-pro-flex"]);
    expect(result.next).toEqual(["neuralwatt/glm-5.3-flex", "neuralwatt/mimo-v2.6-pro-flex"]);
  });

  it("keeps glob entries that match, and preserves unmatched globs as warnings", () => {
    const result = syncEnabledModels(
      ["openrouter/anthropic/*", "neuralwatt/future-*"],
      available,
      [],
    );
    expect(result.next).toEqual(["openrouter/anthropic/*", "neuralwatt/future-*"]);
    expect(result.keptGlobs).toEqual(["neuralwatt/future-*"]);
    expect(result.dropped).toEqual([]);
  });

  it("dedupes entries and does not add a covered model twice", () => {
    const result = syncEnabledModels(
      ["neuralwatt/glm-5.3-flex", "neuralwatt/glm-5.3-flex", "neuralwatt/*"],
      available,
      ["neuralwatt/glm-5.3-flex:low"],
    );
    expect(result.next).toEqual(["neuralwatt/glm-5.3-flex", "neuralwatt/*"]);
    expect(result.added).toEqual([]);
  });

  it("ignores thinking suffixes on required refs", () => {
    const result = syncEnabledModels([], available, ["openrouter/anthropic/claude-opus-5.5:high"]);
    expect(result.added).toEqual(["openrouter/anthropic/claude-opus-5.5"]);
  });
});

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

describe("formatReview", () => {
  it("states the alias rule for delivery and recon roles", () => {
    const plan = planAgentAssignments(AGENTS, MODELS);
    const sync = syncEnabledModels([], MODELS, plan.map((p) => p.recommended));
    const report = formatReview(plan, sync, { applied: false });
    expect(report).toContain("delivery/recon roles pin Neuralwatt tracking aliases");
  });

  it("includes a row per agent and the config fixes", () => {
    const plan = planAgentAssignments(AGENTS, MODELS);
    const sync = syncEnabledModels([], MODELS, plan.map((p) => p.recommended));
    const report = formatReview(plan, sync, { applied: false });
    expect(report).toContain("| builder |");
    expect(report).toContain("| planner |");
    expect(report).toContain("neuralwatt/kimi-k3.1-pro-flex:medium");
    expect(report).toContain("enabledModels");
    expect(report).toContain("unmanaged");
  });

  it("summarises applied changes", () => {
    const plan = planAgentAssignments(AGENTS, MODELS);
    const sync = syncEnabledModels([], MODELS, plan.map((p) => p.recommended));
    const report = formatReview(plan, sync, { applied: true });
    expect(report).toContain("Snapshots: ~/.pi/agent/snapshots");
    expect(report).not.toContain(".bak");
    expect(report).toMatch(/Applied 1 assignment change/);
    expect(report).toMatch(/Neuralwatt/);
  });

  it("reports the number of changes actually written", () => {
    const plan = planAgentAssignments(AGENTS, MODELS);
    const sync = syncEnabledModels([], MODELS, plan.map((p) => p.recommended));
    const report = formatReview(plan, sync, { applied: true, appliedChanges: 0 });
    expect(report).toMatch(/Applied 0 assignment changes/);
  });

  it("reports rejected changes during an interactive apply", () => {
    const agents: AgentFile[] = [
      { name: "builder", filePath: "/agents/builder.md", currentModel: "neuralwatt/nw-flash-flex:low" },
      { name: "planner", filePath: "/agents/planner.md", currentModel: "neuralwatt/mimo-v2.6-pro-flex:medium" },
    ];
    const plan = planAgentAssignments(agents, MODELS);
    const sync = syncEnabledModels([], MODELS, plan.map((p) => p.recommended));
    const report = formatReview(plan, sync, {
      applied: true,
      appliedChanges: 1,
      rejectedChanges: 1,
    });
    expect(report).toMatch(/Applied 1 assignment change/);
    expect(report).toMatch(/1 rejected/);
  });
});
// ---------------------------------------------------------------------------
// Pruning standard (non-flex) twins
// ---------------------------------------------------------------------------

describe("pruneStandardTwins", () => {
  const catalogue: ModelInfo[] = [
    { provider: "neuralwatt", id: "kimi-k3.1-pro", reasoning: true, contextWindow: 1_000_000, maxTokens: 131_072 },
    { provider: "neuralwatt", id: "kimi-k3.1-pro-flex", reasoning: true, contextWindow: 1_000_000, maxTokens: 131_072 },
    { provider: "neuralwatt", id: "nw-large-flex", reasoning: true, contextWindow: 1_000_000, maxTokens: 131_072 },
    { provider: "openrouter", id: "anthropic/claude-opus-5.5", reasoning: true, contextWindow: 1_000_000, maxTokens: 128_000 },
  ];

  it("drops a standard entry when its flex twin is available", () => {
    const result = pruneStandardTwins(
      ["neuralwatt/kimi-k3.1-pro", "neuralwatt/kimi-k3.1-pro-flex", "openrouter/anthropic/claude-opus-5.5"],
      catalogue,
    );
    expect(result.dropped).toEqual(["neuralwatt/kimi-k3.1-pro"]);
    expect(result.next).toEqual(["neuralwatt/kimi-k3.1-pro-flex", "openrouter/anthropic/claude-opus-5.5"]);
  });

  it("keeps a standard entry when no flex twin exists in the catalogue", () => {
    const result = pruneStandardTwins(["neuralwatt/glm-5.3"], catalogue);
    expect(result.dropped).toEqual([]);
    expect(result.next).toEqual(["neuralwatt/glm-5.3"]);
  });

  it("never prunes non-Neuralwatt providers or -flex entries", () => {
    const result = pruneStandardTwins(
      ["openrouter/anthropic/claude-opus-5.5", "neuralwatt/nw-large-flex"],
      catalogue,
    );
    expect(result.dropped).toEqual([]);
  });

  it("leaves globs alone", () => {
    const result = pruneStandardTwins(["neuralwatt/kimi-*"], catalogue);
    expect(result.dropped).toEqual([]);
    expect(result.next).toEqual(["neuralwatt/kimi-*"]);
  });

  it("does not duplicate or reorder surviving entries", () => {
    const result = pruneStandardTwins(
      ["neuralwatt/nw-large-flex", "neuralwatt/kimi-k3.1-pro-flex"],
      catalogue,
    );
    expect(result.next).toEqual(["neuralwatt/nw-large-flex", "neuralwatt/kimi-k3.1-pro-flex"]);
  });
});

describe("formatReview (twins)", () => {
  const plan = planAgentAssignments(AGENTS, MODELS);
  const sync = syncEnabledModels([], MODELS, plan.map((p) => p.recommended));
  const twins = pruneStandardTwins(["neuralwatt/kimi-k3.1-pro"], MODELS);

  it("reports standard twins pruned in favour of flex", () => {
    const report = formatReview(plan, sync, { applied: false, twins });
    expect(report).toContain("pruned (flex twin is cheaper): neuralwatt/kimi-k3.1-pro");
  });

  it("prints nothing about twins when none were pruned", () => {
    const report = formatReview(plan, sync, { applied: false, twins: { next: [], dropped: [] } });
    expect(report).not.toContain("pruned (flex twin");
  });
});
