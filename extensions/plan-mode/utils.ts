/**
 * Pure utility functions for the plan-mode extension.
 * Extracted for testability and separation of concerns.
 */

// ---------------------------------------------------------------------------
// Bash safety — plan mode only allows read-only commands
// ---------------------------------------------------------------------------

const DESTRUCTIVE_PATTERNS = [
	/\brm\b/i,
	/\brmdir\b/i,
	/\bmv\b/i,
	/\bcp\b/i,
	/\bmkdir\b/i,
	/\btouch\b/i,
	/\bchmod\b/i,
	/\bchown\b/i,
	/\bchgrp\b/i,
	/\bln\b/i,
	/\btee\b/i,
	/\btruncate\b/i,
	/\bdd\b/i,
	/\bshred\b/i,
	/(^|[^<])>(?!>)/,
	/>>/,
	/\bnpm\s+(install|uninstall|update|ci|link|publish)/i,
	/\byarn\s+(add|remove|install|publish)/i,
	/\bpnpm\s+(add|remove|install|publish)/i,
	/\bpip\s+(install|uninstall)/i,
	/\bapt(-get)?\s+(install|remove|purge|update|upgrade)/i,
	/\bbrew\s+(install|uninstall|upgrade)/i,
	/\bgit\s+(add|commit|push|pull|merge|rebase|reset|checkout|branch\s+-[dD]|stash|cherry-pick|revert|tag|init|clone)/i,
	/\bsudo\b/i,
	/\bsu\b/i,
	/\bkill\b/i,
	/\bpkill\b/i,
	/\bkillall\b/i,
	/\breboot\b/i,
	/\bshutdown\b/i,
	/\bsystemctl\s+(start|stop|restart|enable|disable)/i,
	/\bservice\s+\S+\s+(start|stop|restart)/i,
	/\b(vim?|nano|emacs|code|subl)\b/i,
];

const SAFE_PATTERNS = [
	/^\s*cat\b/,
	/^\s*head\b/,
	/^\s*tail\b/,
	/^\s*less\b/,
	/^\s*more\b/,
	/^\s*grep\b/,
	/^\s*find\b/,
	/^\s*ls\b/,
	/^\s*pwd\b/,
	/^\s*echo\b/,
	/^\s*printf\b/,
	/^\s*wc\b/,
	/^\s*sort\b/,
	/^\s*uniq\b/,
	/^\s*diff\b/,
	/^\s*file\b/,
	/^\s*stat\b/,
	/^\s*du\b/,
	/^\s*df\b/,
	/^\s*tree\b/,
	/^\s*which\b/,
	/^\s*whereis\b/,
	/^\s*type\b/,
	/^\s*env\b/,
	/^\s*printenv\b/,
	/^\s*uname\b/,
	/^\s*whoami\b/,
	/^\s*id\b/,
	/^\s*date\b/,
	/^\s*cal\b/,
	/^\s*uptime\b/,
	/^\s*ps\b/,
	/^\s*top\b/,
	/^\s*htop\b/,
	/^\s*free\b/,
	/^\s*git\s+(status|log|diff|show|branch|remote|config\s+--get)/i,
	/^\s*git\s+ls-/i,
	/^\s*npm\s+(list|ls|view|info|search|outdated|audit)/i,
	/^\s*yarn\s+(list|info|why|audit)/i,
	/^\s*node\s+--version/i,
	/^\s*python\s+--version/i,
	/^\s*curl\s/i,
	/^\s*wget\s+-O\s*-/i,
	/^\s*jq\b/,
	/^\s*sed\s+-n/i,
	/^\s*awk\b/,
	/^\s*rg\b/,
	/^\s*fd\b/,
	/^\s*bat\b/,
	/^\s*eza\b/,
];

/** Returns true if the command is safe to run in plan (read-only) mode. */
export function isSafeCommand(command: string): boolean {
	const isDestructive = DESTRUCTIVE_PATTERNS.some((p) => p.test(command));
	const isSafe = SAFE_PATTERNS.some((p) => p.test(command));
	return !isDestructive && isSafe;
}

// ---------------------------------------------------------------------------
// Plan step extraction
// ---------------------------------------------------------------------------

export interface PlanStep {
	step: number;
	text: string;
	completed: boolean;
}

/** Strip Markdown formatting and action verbs from a step description. */
export function cleanStepText(text: string): string {
	let cleaned = text
		.replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(
			/^(Use|Run|Execute|Create|Write|Read|Check|Verify|Update|Modify|Add|Remove|Delete|Install)\s+(the\s+)?/i,
			"",
		)
		.replace(/\s+/g, " ")
		.trim();

	if (cleaned.length > 0) {
		cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
	}
	if (cleaned.length > 60) {
		cleaned = `${cleaned.slice(0, 57)}...`;
	}
	return cleaned;
}

/**
 * Extract numbered plan steps from the portion of an LLM response that
 * follows a "Plan:" header.
 */
export function extractPlanSteps(message: string): PlanStep[] {
	const items: PlanStep[] = [];
	const headerMatch = message.match(/\*{0,2}Plan:\*{0,2}\s*\n/i);
	if (!headerMatch) return items;

	const planSection = message.slice(message.indexOf(headerMatch[0]) + headerMatch[0].length);
	const numberedPattern = /^\s*(\d+)[.)]\s+\*{0,2}([^*\n]+)/gm;

	for (const match of planSection.matchAll(numberedPattern)) {
		const raw = match[2].trim().replace(/\*{1,2}$/, "").trim();
		if (raw.length > 5 && !raw.startsWith("`") && !raw.startsWith("/") && !raw.startsWith("-")) {
			const text = cleanStepText(raw);
			if (text.length > 3) {
				items.push({ step: items.length + 1, text, completed: false });
			}
		}
	}
	return items;
}

/** Extract completed and pending tasks from a repository Markdown checklist. */
export function extractMarkdownPlanSteps(markdown: string): PlanStep[] {
	const items: PlanStep[] = [];
	const checklistPattern = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/gm;

	for (const match of markdown.matchAll(checklistPattern)) {
		items.push({
			step: items.length + 1,
			text: match[2].trim(),
			completed: match[1].toLowerCase() === "x",
		});
	}
	return items;
}

// ---------------------------------------------------------------------------
// Step completion detection via [DONE:n] markers
// ---------------------------------------------------------------------------

/** Return step numbers that appear as `[DONE:n]` in the text. */
export function extractDoneSteps(message: string): number[] {
	const steps: number[] = [];
	for (const match of message.matchAll(/\[DONE:(\d+)\]/gi)) {
		const step = Number(match[1]);
		if (Number.isFinite(step)) steps.push(step);
	}
	return steps;
}

/** Mark steps as completed based on [DONE:n] markers. Returns count of newly completed. */
export function markCompletedSteps(text: string, items: PlanStep[]): number {
	const doneSteps = extractDoneSteps(text);
	let count = 0;
	for (const step of doneSteps) {
		const item = items.find((t) => t.step === step);
		if (item && !item.completed) {
			item.completed = true;
			count++;
		}
	}
	return count;
}

// ---------------------------------------------------------------------------
// Question detection — planning phase should wait for user answers
// ---------------------------------------------------------------------------

/**
 * Common patterns that indicate the agent is asking clarifying questions.
 * These are used to detect when the agent needs more information before
 * creating a plan.
 */
const QUESTION_PATTERNS = [
	/^\s*\*\*Clarifying Questions:?\*\*/im,
	/^\s*I have (some )?(questions?|clarifications?)/im,
	/^\s*Before (I|we) (create|write|make|proceed)/im,
	/^\s*To (create|write|make|build) a plan,?/im,
	/^\s*Let me (first )?understand/im,
	/before (I )?(can )?(create|write|make|proceed)/i,
	/need more (info|information|context|details)/i,
	/waiting for your (response|input|answer)/i,
	/please (confirm|clarify|let me know)/i,
	/what (exactly|specifically)( do you want| should| would)/i,
	/(can you|could you) (clarify|elaborate|explain)/i,
	/(is this correct|does that sound right|is that accurate)/i,
];

const EXPLICIT_QUESTION_MARKERS = [
	/\*\*Clarifying Questions:?\*\*/i,
	/\?\s*$/m, // Question marks at end of lines
];

/**
 * Detect if the message contains clarifying questions.
 * Returns an array of question lines, or empty array if no questions detected.
 */
export function detectQuestions(message: string): string[] {
	// Check for explicit clarifying questions section
	const hasQuestionsSection = QUESTION_PATTERNS.some((p) => p.test(message));

	if (!hasQuestionsSection) {
		return [];
	}

	const questions: string[] = [];

	// Find the Clarifying Questions section
	const sections = message.split(/\n\s*\n/);
	let inQuestionsSection = false;

	for (const section of sections) {
		const trimmed = section.trim();
		if (!trimmed) continue;

		// Check if this section starts with clarifying questions header
		if (/^\s*\*\*Clarifying Questions:?\*\*/i.test(trimmed)) {
			inQuestionsSection = true;
			// Extract questions from this section (after the header)
			const lines = trimmed.split('\n').slice(1);
			for (const line of lines) {
				const cleanLine = line.replace(/^\s*[-*•\d.)]+\s*/, '').trim();
				if (cleanLine.length > 10 && cleanLine.length < 300) {
					questions.push(cleanLine);
				}
			}
			continue;
		}

		// If we're in a questions section, collect lines ending with ?
		if (inQuestionsSection) {
			const lines = trimmed.split('\n');
			for (const line of lines) {
				const cleanLine = line.replace(/^\s*[-*•\d.)]+\s*/, '').trim();
				if (cleanLine.endsWith('?') && cleanLine.length > 10 && cleanLine.length < 300) {
					questions.push(cleanLine);
				}
			}
			// Stop if we hit a non-question line that's substantial
			if (trimmed.length > 50 && !trimmed.includes('?')) {
				break;
			}
		}
	}

	// Fallback: collect lines ending with ? from the whole message
	if (questions.length === 0) {
		const lines = message.split('\n');
		for (const line of lines) {
			const cleanLine = line.replace(/^\s*[-*•\d.)]+\s*/, '').trim();
			if (cleanLine.endsWith('?') && cleanLine.length > 10 && cleanLine.length < 300) {
				// Avoid adding duplicates
				if (!questions.includes(cleanLine)) {
					questions.push(cleanLine);
				}
			}
		}
	}

	return questions.slice(0, 5); // Limit to top 5 questions
}

// ---------------------------------------------------------------------------
// Phase type
// ---------------------------------------------------------------------------

export type Phase = "off" | "planning" | "executing";
