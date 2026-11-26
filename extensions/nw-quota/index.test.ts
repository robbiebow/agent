import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";

import nwQuotaExtension, {
  DEFAULT_BASE_URL,
  createNwQuotaTool,
  fetchQuota,
  formatQuota,
  resolveBaseUrl,
  type Quota,
} from "./index.ts";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempConfig(contents: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "nw-quota-"));
  tempDirs.push(dir);
  const path = join(dir, "neuralwatt.json");
  writeFileSync(path, JSON.stringify(contents));
  return path;
}

const quota: Quota = {
  subscription: {
    kwh_included: 10,
    kwh_used: 4,
    kwh_remaining: 6,
    current_period_end: "2026-12-01",
    in_overage: false,
  },
  balance: { credits_remaining_usd: 2.5 },
};

describe("resolveBaseUrl", () => {
  it("uses the provider baseUrl from neuralwatt.json", () => {
    expect(resolveBaseUrl(tempConfig({ baseUrl: "https://proxy.example/v1/" }))).toBe("https://proxy.example/v1");
  });

  it("falls back to the default when the config is missing or has no usable baseUrl", () => {
    expect(resolveBaseUrl("/does/not/exist.json")).toBe(DEFAULT_BASE_URL);
    expect(resolveBaseUrl(tempConfig({ baseUrl: "ftp://nope" }))).toBe(DEFAULT_BASE_URL);
  });
});

describe("fetchQuota", () => {
  it("GETs {baseUrl}/quota with the supplied key", async () => {
    let seen: { url: string; auth?: string } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, auth: (init.headers as Record<string, string>).Authorization };
      return { ok: true, status: 200, statusText: "OK", json: async () => quota };
    }) as unknown as typeof fetch;

    expect(await fetchQuota({ apiKey: "literal", baseUrl: "https://fake/v1/", fetchImpl })).toEqual(quota);
    expect(seen).toEqual({ url: "https://fake/v1/quota", auth: "Bearer literal" });
  });

  it("throws on HTTP errors", async () => {
    const fetchImpl = (async () => ({ ok: false, status: 401, statusText: "Unauthorized" })) as unknown as typeof fetch;
    await expect(fetchQuota({ apiKey: "k", baseUrl: "https://f/v1", fetchImpl })).rejects.toThrow("HTTP 401");
  });

  it("throws when no API key is available", async () => {
    await expect(fetchQuota({ apiKey: "" })).rejects.toThrow("No Neuralwatt API key");
  });
});

describe("formatQuota", () => {
  it("shows the allowance, reset date and credit balance", () => {
    expect(formatQuota(quota)).toBe(
      "Allowance: 6 / 10 kWh remaining (used 4 kWh)\nResets: 2026-12-01 · In overage: no\nCredit balance: $2.50",
    );
  });

  it("explains credit-only accounts", () => {
    expect(formatQuota({})).toBe("No active subscription; usage draws from the credit balance.");
  });
});

describe("nw_quota tool", () => {
  it("is registered by the extension", () => {
    let registeredTool: ToolDefinition | undefined;
    let command: string | undefined;
    const pi = {
      registerCommand(name: string) {
        command = name;
      },
      registerTool(tool: ToolDefinition) {
        registeredTool = tool;
      },
    };

    nwQuotaExtension(pi as unknown as ExtensionAPI);

    expect(registeredTool?.name).toBe("nw_quota");
    expect(command).toBe("nw-quota");
  });

  it("also registers the ctx-report command", () => {
    const commands: string[] = [];
    const pi = { registerCommand(name: string) { commands.push(name); }, registerTool() {} };

    nwQuotaExtension(pi as unknown as ExtensionAPI);

    expect(commands).toContain("nw-quota");
    expect(commands).toContain("ctx-report");
  });

  it("resolves the key from the model registry and returns formatted quota", async () => {
    let seen: { apiKey: string; signal?: AbortSignal } | undefined;
    const fetchQuotaFn = async (options: { apiKey: string; signal?: AbortSignal }) => {
      seen = options;
      return quota;
    };
    const tool = createNwQuotaTool(fetchQuotaFn);
    const controller = new AbortController();
    const ctx = {
      modelRegistry: { getApiKeyForProvider: async (provider: string) => (provider === "neuralwatt" ? "stored-key" : undefined) },
    };

    const result = await tool.execute("call-1", {}, controller.signal, undefined, ctx as never);

    expect(seen).toEqual({ apiKey: "stored-key", signal: controller.signal });
    expect(result.content).toEqual([{
      type: "text",
      text: "Allowance: 6 / 10 kWh remaining (used 4 kWh)\nResets: 2026-12-01 · In overage: no\nCredit balance: $2.50",
    }]);
    expect(result.details).toEqual(quota);
  });

  it("fails clearly when no Neuralwatt key is configured", async () => {
    const tool = createNwQuotaTool(async () => quota);
    const ctx = { modelRegistry: { getApiKeyForProvider: async () => undefined } };

    await expect(tool.execute("call-1", {}, undefined, undefined, ctx as never)).rejects.toThrow(
      "No Neuralwatt API key",
    );
  });

  it("propagates quota request failures", async () => {
    const fetchQuotaFn = async () => {
      throw new Error("Neuralwatt quota API returned HTTP 401");
    };
    const tool = createNwQuotaTool(fetchQuotaFn);
    const ctx = { modelRegistry: { getApiKeyForProvider: async () => "k" } };

    await expect(tool.execute("call-1", {}, undefined, undefined, ctx as never)).rejects.toThrow(
      "Neuralwatt quota API returned HTTP 401",
    );
  });
});
