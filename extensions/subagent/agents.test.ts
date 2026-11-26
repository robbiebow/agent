import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { discoverAgents, formatAgentList } from "./agents.ts";

let userDir: string;
let projectRoot: string;

function agentFile(dir: string, file: string, frontmatter: string, body = "Prompt body") {
	writeFileSync(join(dir, file), `---\n${frontmatter}\n---\n${body}\n`);
}

beforeEach(() => {
	const agentHome = mkdtempSync(join(tmpdir(), "subagent-home-"));
	process.env.PI_CODING_AGENT_DIR = agentHome;
	userDir = join(agentHome, "agents");
	mkdirSync(userDir);
	projectRoot = mkdtempSync(join(tmpdir(), "subagent-project-"));
	mkdirSync(join(projectRoot, ".pi", "agents"), { recursive: true });

	agentFile(userDir, "scout.md", "name: scout\ndescription: user scout\ntools: read, bash\nmodel: p/m:low");
	agentFile(userDir, "builder.md", "name: builder\ndescription: user builder\ntools: [read, edit]");
	agentFile(userDir, "broken.md", "name: broken");
	writeFileSync(join(userDir, "notes.txt"), "ignored");
	agentFile(join(projectRoot, ".pi", "agents"), "scout.md", "name: scout\ndescription: project scout");
});

describe("discoverAgents", () => {
	it("loads valid user agents, parsing string and array tool lists", () => {
		const { agents } = discoverAgents(projectRoot, "user");
		const byName = Object.fromEntries(agents.map((agent) => [agent.name, agent]));

		expect(Object.keys(byName).sort()).toEqual(["builder", "scout"]);
		expect(byName.scout).toMatchObject({
			tools: ["read", "bash"],
			model: "p/m:low",
			source: "user",
			systemPrompt: expect.stringContaining("Prompt body"),
		});
		expect(byName.builder.tools).toEqual(["read", "edit"]);
		expect(byName.builder.model).toBeUndefined();
	});

	it("finds project agents from a nested working directory", () => {
		const nested = join(projectRoot, "src", "deep");
		mkdirSync(nested, { recursive: true });
		const result = discoverAgents(nested, "project");

		expect(result.projectAgentsDir).toBe(join(projectRoot, ".pi", "agents"));
		expect(result.agents.map((agent) => agent.description)).toEqual(["project scout"]);
	});

	it("lets project agents override user agents of the same name in both scope", () => {
		const { agents } = discoverAgents(projectRoot, "both");
		const scout = agents.find((agent) => agent.name === "scout");

		expect(scout).toMatchObject({ source: "project", description: "project scout" });
		expect(agents.map((agent) => agent.name).sort()).toEqual(["builder", "scout"]);
	});
});

describe("formatAgentList", () => {
	it("lists up to the limit and counts the rest", () => {
		const { agents } = discoverAgents(projectRoot, "user");
		const sorted = [...agents].sort((a, b) => a.name.localeCompare(b.name));

		expect(formatAgentList(sorted, 1)).toEqual({ text: "builder (user): user builder", remaining: 1 });
		expect(formatAgentList([], 3)).toEqual({ text: "none", remaining: 0 });
	});
});
