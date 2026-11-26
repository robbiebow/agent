/**
 * timestamps: prefix user and assistant messages with their HH:MM:SS time.
 *
 * Uses a Markdown transformer. Persisted entries carry an ISO timestamp; live
 * messages don't, so the first-seen time is cached per (type, text).
 *
 *   /timestamps on|off   # toggle (default on; takes effect on next render)
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

interface Ctx {
	messageType: string;
	isStreaming: boolean;
	timestamp?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function formatTime(d: Date): string {
	return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function createStamper(now: () => Date = () => new Date()) {
	const seen = new Map<string, string>();
	return (markdown: string, ctx: Ctx): string => {
		if (ctx.isStreaming || (ctx.messageType !== "user" && ctx.messageType !== "assistant")) return markdown;
		const key = `${ctx.messageType}\0${markdown}`;
		let time = seen.get(key);
		if (!time) {
			time = formatTime(ctx.timestamp ? new Date(ctx.timestamp) : now());
			seen.set(key, time);
		}
		return `\`${time}\` ${markdown}`;
	};
}

export default function (pi: ExtensionAPI) {
	let enabled = true;
	const stamp = createStamper();
	pi.registerMarkdownTransformer((md, ctx) => (enabled ? stamp(md, ctx) : md));
	pi.registerCommand("timestamps", {
		description: "Toggle message timestamps: /timestamps on|off",
		handler: async (args, ctx) => {
			enabled = args.trim() !== "off";
			ctx.ui.notify(`timestamps ${enabled ? "on" : "off"}`, "info");
		},
	});
}
