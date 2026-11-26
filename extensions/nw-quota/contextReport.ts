/**
 * Context-size analysis for a pi session.
 *
 * Answers "how big was the context on each request?" from what pi already records, so
 * nothing is guessed:
 *
 *   context sent = usage.input + usage.cacheRead + usage.cacheWrite
 *
 * `usage.input` alone is the *uncached* remainder, so on a warm prompt cache it looks
 * tiny (135 tokens in a real session) while the true request was 4,615 tokens.
 *
 * Pure functions over session entries; the command in index.ts feeds them
 * `ctx.sessionManager.buildContextEntries()`, which already applies compaction.
 */

/** Tokens are estimated from characters at the usual 4:1 ratio, rounding up. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** The subset of a pi SessionEntry this module reads. */
export interface SessionEntryLike {
  type: string;
  message?: {
    role?: string;
    content?: unknown;
    sections?: Record<string, string | null | undefined>;
    toolsAdded?: unknown;
    model?: string;
    stopReason?: string;
    usage?: {
      input?: number;
      output?: number;
      cacheRead?: number;
      cacheWrite?: number;
    } | null;
  } | null;
}

export interface TurnSummary {
  model: string;
  contextTokens: number;
  outputTokens: number;
  stopReason: string;
}

export interface PromptSection {
  name: string;
  chars: number;
  tokens: number;
}

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** One summary per assistant message that carries provider usage, in session order. */
export function summarizeTurns(entries: readonly SessionEntryLike[]): TurnSummary[] {
  const turns: TurnSummary[] = [];
  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (!message || message.role !== "assistant" || !message.usage) continue;
    const usage = message.usage;
    turns.push({
      model: message.model ?? "unknown",
      contextTokens: num(usage.input) + num(usage.cacheRead) + num(usage.cacheWrite),
      outputTokens: num(usage.output),
      stopReason: message.stopReason ?? "unknown",
    });
  }
  return turns;
}

/**
 * The prompt's named sections, largest first.
 *
 * The first system entry declares them; later system entries patch by name (`null`
 * removes one), matching how pi replays the prompt across a session.
 */
export function extractPromptSections(entries: readonly SessionEntryLike[]): PromptSection[] {
  const merged = new Map<string, string>();
  for (const entry of entries) {
    if (entry.type !== "message" || entry.message?.role !== "system") continue;
    for (const [name, value] of Object.entries(entry.message.sections ?? {})) {
      if (value === null || value === undefined) merged.delete(name);
      else merged.set(name, value);
    }
  }
  return [...merged]
    .map(([name, text]) => ({ name, chars: text.length, tokens: estimateTokens(text) }))
    .filter((section) => section.chars > 0)
    .sort((a, b) => b.chars - a.chars || a.name.localeCompare(b.name));
}

const fmt = (n: number): string => n.toLocaleString("en-US");

export interface ContextReportInput {
  turns: readonly TurnSummary[];
  sections: readonly PromptSection[];
}

/** Human-readable report; the command sends this to the transcript. */
export function formatContextReport({ turns, sections }: ContextReportInput): string {
  const lines: string[] = [];
  if (turns.length === 0) {
    return "Context report: no assistant turns with usage in this session yet.";
  }

  const first = turns[0]!;
  const last = turns[turns.length - 1]!;
  const growth = last.contextTokens - first.contextTokens;
  const perTurn = turns.length > 1 ? Math.round(growth / (turns.length - 1)) : 0;
  const peak = turns.reduce((max, turn) => Math.max(max, turn.contextTokens), 0);

  lines.push(`## Context report`, "");
  lines.push(`${fmt(turns.length)} turns · context per request:`);
  lines.push(`- first: ${fmt(first.contextTokens)} tok`);
  lines.push(`- last:  ${fmt(last.contextTokens)} tok`);
  lines.push(`- peak:  ${fmt(peak)} tok`);
  lines.push(`- growth: ${fmt(growth)} tok over the session (~${fmt(perTurn)} per turn)`);

  const stops = new Map<string, number>();
  for (const turn of turns) stops.set(turn.stopReason, (stops.get(turn.stopReason) ?? 0) + 1);
  const unusual = [...stops].filter(([reason]) => reason !== "stop");
  if (unusual.length > 0) {
    lines.push("", `Stop reasons: ${[...stops].map(([reason, count]) => `${reason} ${count}`).join(" · ")}`);
  }

  if (sections.length > 0) {
    const total = sections.reduce((sum, section) => sum + section.tokens, 0);
    lines.push("", `### Prompt sections (~${fmt(total)} tok on every request)`, "");
    lines.push("| section | chars | ~tok |", "|---|---|---|");
    for (const section of sections) {
      lines.push(`| ${section.name} | ${fmt(section.chars)} | ${fmt(section.tokens)} |`);
    }
  }

  lines.push("", "Context = input + cacheRead + cacheWrite from provider usage.");
  return lines.join("\n");
}
