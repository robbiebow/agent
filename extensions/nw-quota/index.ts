/**
 * nw-quota Extension
 *
 * Registers the agent-callable `nw_quota` tool and the `/nw-quota` slash
 * command. Queries Neuralwatt's `/v1/quota` endpoint for the current
 * allowance, reset date, and credit balance.
 *
 * The provider itself is supplied by `pi-neuralwatt-provider`, so this
 * extension only adds the agent-facing quota check. It resolves credentials
 * through pi's model registry (auth.json, environment, or models.json) and
 * honours a `baseUrl` override from `~/.pi/agent/extensions/neuralwatt.json`.
 */

import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import {
  extractPromptSections,
  formatContextReport,
  summarizeTurns,
  type SessionEntryLike,
} from "./contextReport.ts";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_BASE_URL = "https://api.neuralwatt.com/v1";
export const DEFAULT_CONFIG_PATH = join(homedir(), ".pi", "agent", "extensions", "neuralwatt.json");

export interface Quota {
  balance?: { credits_remaining_usd?: number | null } | null;
  subscription?: {
    kwh_included?: number | null;
    kwh_used?: number | null;
    kwh_remaining?: number | null;
    current_period_end?: string | null;
    in_overage?: boolean | null;
  } | null;
}

export interface FetchQuotaOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

/** Resolve the Neuralwatt API root, honouring the provider's proxy config. */
export function resolveBaseUrl(configPath: string = DEFAULT_CONFIG_PATH): string {
  try {
    const raw = JSON.parse(readFileSync(configPath, "utf8")) as { baseUrl?: unknown };
    if (typeof raw.baseUrl === "string" && /^https?:\/\//i.test(raw.baseUrl)) {
      return raw.baseUrl.replace(/\/+$/, "");
    }
  } catch {
    // Missing or invalid config: use the public endpoint.
  }
  return DEFAULT_BASE_URL;
}

/** GET `{baseUrl}/quota` and return the parsed account snapshot. */
export async function fetchQuota(options: FetchQuotaOptions): Promise<Quota> {
  if (!options.apiKey) {
    throw new Error(
      "No Neuralwatt API key. Add one to ~/.pi/agent/auth.json or set NEURALWATT_API_KEY.",
    );
  }
  const baseUrl = (options.baseUrl ?? resolveBaseUrl()).replace(/\/+$/, "");
  const doFetch = options.fetchImpl ?? fetch;
  const res = await doFetch(`${baseUrl}/quota`, {
    headers: { Authorization: `Bearer ${options.apiKey}` },
    signal: options.signal,
  });
  if (!res.ok) throw new Error(`Neuralwatt quota API returned HTTP ${res.status}`);
  return (await res.json()) as Quota;
}

export function formatQuota(quota: Quota): string {
  const lines: string[] = [];
  const sub = quota.subscription;
  if (sub) {
    lines.push(
      `Allowance: ${sub.kwh_remaining ?? "?"} / ${sub.kwh_included ?? "?"} kWh remaining (used ${sub.kwh_used ?? "?"} kWh)`,
      `Resets: ${sub.current_period_end ?? "unknown"} · In overage: ${sub.in_overage ? "yes" : "no"}`,
    );
  } else {
    lines.push("No active subscription; usage draws from the credit balance.");
  }
  const credits = quota.balance?.credits_remaining_usd;
  if (typeof credits === "number") lines.push(`Credit balance: $${credits.toFixed(2)}`);
  return lines.join("\n");
}

export function createNwQuotaTool(fetchQuotaFn: (options: FetchQuotaOptions) => Promise<Quota> = fetchQuota): ToolDefinition {
  return {
    name: "nw_quota",
    label: "Neuralwatt quota",
    description: "Show Neuralwatt allowance remaining, reset date, and credit balance",
    promptSnippet: "Check the current Neuralwatt allowance and credit balance",
    parameters: { type: "object", properties: {}, additionalProperties: false } as ToolDefinition["parameters"],
    async execute(_toolCallId, _params, signal, _onUpdate, ctx) {
      const apiKey = await ctx.modelRegistry.getApiKeyForProvider("neuralwatt");
      if (!apiKey) {
        throw new Error(
          "No Neuralwatt API key. Add one to ~/.pi/agent/auth.json or set NEURALWATT_API_KEY.",
        );
      }
      const quota = await fetchQuotaFn({ apiKey, signal });
      return {
        content: [{ type: "text" as const, text: formatQuota(quota) }],
        details: quota,
      };
    },
  } satisfies ToolDefinition;
}

export default function nwQuotaExtension(pi: ExtensionAPI) {
  pi.registerTool(createNwQuotaTool());

  pi.registerCommand("ctx-report", {
    description: "Show context size per request and the prompt section breakdown for this session",
    handler: async (_args, ctx) => {
      // buildContextEntries honors compaction, so the sections and turns are the ones the
      // model actually saw rather than the raw file history.
      const entries = ctx.sessionManager.buildContextEntries() as unknown as SessionEntryLike[];
      const report = formatContextReport({
        turns: summarizeTurns(entries),
        sections: extractPromptSections(entries),
      });
      pi.sendMessage(
        { customType: "ctx-report", content: report, display: true },
        { triggerTurn: false },
      );
    },
  });

  pi.registerCommand("nw-quota", {
    description: "Show Neuralwatt allowance remaining, reset date, and credit balance",
    handler: async (_args, ctx) => {
      try {
        const apiKey = await ctx.modelRegistry.getApiKeyForProvider("neuralwatt");
        if (!apiKey) {
          throw new Error(
            "No Neuralwatt API key. Add one to ~/.pi/agent/auth.json or set NEURALWATT_API_KEY.",
          );
        }
        ctx.ui.notify(formatQuota(await fetchQuota({ apiKey, signal: ctx.signal })), "info");
      } catch (error) {
        ctx.ui.notify(`Could not fetch Neuralwatt quota: ${(error as Error).message}`, "error");
      }
    },
  });
}
