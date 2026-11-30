import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { adapterChain, gateQuietMinutes, loadConfig } from "../src/config.ts";

let root: string;
let home: string;

function put(base: string, rel: string, text: string): void {
	const file = join(base, rel);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
}
const projectFile = (text: string) => put(root, ".pi/livespec/config.yaml", text);
const userFile = (text: string) => put(home, ".pi/agent/livespec/config.yaml", text);

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "ls-cfg-root-"));
	home = mkdtempSync(join(tmpdir(), "ls-cfg-home-"));
});
afterEach(() => {
	rmSync(root, { recursive: true, force: true });
	rmSync(home, { recursive: true, force: true });
});

describe("loadConfig", () => {
	test("Unknown key", async () => {
		projectFile("forge: github\nintegrationBrnach: main\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.forge).toBe("github");
		expect(warnings.some((w) => w.includes("integrationBrnach"))).toBe(true);
	});

	test("missing project file means not initialized", async () => {
		const { project } = await loadConfig(root, home);
		expect(project).toBeNull();
	});

	test("empty project file is initialized with defaults", async () => {
		projectFile("");
		const { project, warnings } = await loadConfig(root, home);
		expect(project).toEqual({ githubHosts: [], agentSkillsChannelSet: false, ledger: { retain: true }, ship: { reviewers: [] } });
		expect(warnings).toEqual([]);
	});

	test("reads all project keys", async () => {
		projectFile(
			"forge: gitea\nhost: g.example\ngithubHosts: [a.example]\ngiteaUrl: https://g.example\nintegrationBranch: dev\n",
		);
		const { project } = await loadConfig(root, home);
		expect(project).toEqual({
			forge: "gitea",
			host: "g.example",
			githubHosts: ["a.example"],
			giteaUrl: "https://g.example",
			integrationBranch: "dev",
			agentSkillsChannelSet: false,
			ledger: { retain: true }, ship: { reviewers: [] },
		});
	});

	test("Default channel", async () => {
		const { user } = await loadConfig(root, home);
		expect(user.agentSkills.channel).toBe("auto");
	});

	test("user channel is read", async () => {
		userFile("agentSkills:\n  channel: pinned\n");
		const { user, warnings } = await loadConfig(root, home);
		expect(user.agentSkills.channel).toBe("pinned");
		expect(warnings).toEqual([]);
	});

	test("invalid channel value is a warning and falls back to auto", async () => {
		userFile("agentSkills:\n  channel: sometimes\n");
		const { user, warnings } = await loadConfig(root, home);
		expect(user.agentSkills.channel).toBe("auto");
		expect(warnings.some((w) => w.includes("sometimes"))).toBe(true);
	});

	test("channel value with an own toString key is a warning, not a throw", async () => {
		userFile("agentSkills: { channel: { toString: invalid } }\n");
		const { user, warnings } = await loadConfig(root, home);
		expect(user.agentSkills.channel).toBe("auto");
		expect(warnings.some((w) => w.includes("agentSkills.channel"))).toBe(true);
	});

	test("forge value with an own toString key is a warning, not a throw", async () => {
		projectFile("forge: { toString: invalid }\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.forge).toBeUndefined();
		expect(warnings.some((w) => w.includes("forge"))).toBe(true);
	});

	test("project agentSkills.channel is flagged", async () => {
		projectFile("agentSkills:\n  channel: notify\n");
		const { project, user } = await loadConfig(root, home);
		expect(project?.agentSkillsChannelSet).toBe(true);
		expect(user.agentSkills.channel).toBe("auto");
	});

	test("invalid YAML warns with the file and uses defaults", async () => {
		projectFile("forge: [unclosed\n");
		userFile("agentSkills: {channel\n");
		const { project, user, warnings } = await loadConfig(root, home);
		expect(project).toEqual({ githubHosts: [], agentSkillsChannelSet: false, ledger: { retain: true }, ship: { reviewers: [] } });
		expect(user.agentSkills.channel).toBe("auto");
		expect(warnings.some((w) => w.includes(join(root, ".pi/livespec/config.yaml")))).toBe(true);
		expect(warnings.some((w) => w.includes(join(home, ".pi/agent/livespec/config.yaml")))).toBe(true);
	});

	test("unknown user key warns", async () => {
		userFile("bogus: 1\n");
		const { warnings } = await loadConfig(root, home);
		expect(warnings.some((w) => w.includes("bogus"))).toBe(true);
	});

	test("Interaction adapter list", async () => {
		projectFile("interaction: { adapter: [forge, in-session] }\n");
		const config = await loadConfig(root, home);
		expect(config.project?.interaction).toEqual({ adapter: ["forge", "in-session"] });
		expect(adapterChain(config)).toEqual({ chain: ["forge", "in-session"], source: "project" });
		expect(config.warnings).toEqual([]);
	});

	test("Unknown adapter name", async () => {
		userFile("interaction: { adapter: [plannotator] }\n");
		const config = await loadConfig(root, home);
		expect(config.warnings.some((w) => w.includes("plannotator") && w.includes("unknown adapter"))).toBe(true);
		expect(adapterChain(config)).toEqual({ chain: ["in-session"], source: "default" });
	});

	test("interaction adapter must be a list", async () => {
		projectFile("interaction: { adapter: forge }\n");
		userFile("interaction: [forge]\n");
		const config = await loadConfig(root, home);
		expect(config.project?.interaction).toBeUndefined();
		expect(config.user.interaction).toBeUndefined();
		expect(config.warnings.some((w) => w.includes("interaction.adapter") && w.includes("list"))).toBe(true);
		expect(config.warnings.some((w) => w.includes('"interaction" must be a mapping'))).toBe(true);
		expect(adapterChain(config).chain).toEqual(["in-session"]);
	});

	test("unknown interaction key warns", async () => {
		userFile("interaction: { adapter: [forge], timeout: 3 }\n");
		const config = await loadConfig(root, home);
		expect(config.warnings.some((w) => w.includes("interaction.timeout"))).toBe(true);
		expect(config.user.interaction).toEqual({ adapter: ["forge"] });
	});

	test("project chain wins over user chain", async () => {
		projectFile("interaction: { adapter: [forge] }\n");
		userFile("interaction: { adapter: [in-session, forge] }\n");
		const config = await loadConfig(root, home);
		expect(adapterChain(config)).toEqual({ chain: ["forge"], source: "project" });
	});

	test("Project list with only unknown names", async () => {
		projectFile("interaction: { adapter: [slack] }\n");
		userFile("interaction: { adapter: [forge] }\n");
		const config = await loadConfig(root, home);
		expect(config.warnings.some((w) => w.includes("slack"))).toBe(true);
		expect(adapterChain(config)).toEqual({ chain: ["forge"], source: "user" });
	});

	test("Empty project list", async () => {
		projectFile("interaction: { adapter: [] }\n");
		userFile("interaction: { adapter: [forge] }\n");
		const config = await loadConfig(root, home);
		expect(adapterChain(config)).toEqual({ chain: ["forge"], source: "user" });
	});

	test("Every list empty", async () => {
		projectFile("interaction: { adapter: [] }\n");
		userFile("interaction: { adapter: [] }\n");
		const config = await loadConfig(root, home);
		expect(adapterChain(config)).toEqual({ chain: ["in-session"], source: "default" });
	});

	test("user chain is used without a project chain", async () => {
		projectFile("forge: github\n");
		userFile("interaction: { adapter: [in-session, forge] }\n");
		const config = await loadConfig(root, home);
		expect(adapterChain(config)).toEqual({ chain: ["in-session", "forge"], source: "user" });
	});

	test("gate quiet period defaults to 2 minutes", async () => {
		projectFile("forge: github\n");
		const config = await loadConfig(root, home);
		expect(gateQuietMinutes(config)).toBe(2);
		expect(config.warnings).toEqual([]);
	});

	test("Gate quiet period value", async () => {
		projectFile("interaction: { gateQuietMinutes: -1 }\n");
		const config = await loadConfig(root, home);
		expect(config.warnings.some((w) => w.includes("interaction.gateQuietMinutes"))).toBe(true);
		expect(gateQuietMinutes(config)).toBe(2);
	});

	test("gate quiet period that is not a number warns and uses 2", async () => {
		userFile('interaction: { gateQuietMinutes: "x" }\n');
		const config = await loadConfig(root, home);
		expect(config.warnings.some((w) => w.includes("interaction.gateQuietMinutes") && w.includes("x"))).toBe(true);
		expect(gateQuietMinutes(config)).toBe(2);
	});

	test("gate quiet period 0 is accepted, project before user", async () => {
		projectFile("interaction: { gateQuietMinutes: 0 }\n");
		userFile("interaction: { gateQuietMinutes: 5, adapter: [forge] }\n");
		const config = await loadConfig(root, home);
		expect(config.warnings).toEqual([]);
		expect(gateQuietMinutes(config)).toBe(0);
		expect(adapterChain(config)).toEqual({ chain: ["forge"], source: "user" });
	});

	test("user gate quiet period is used without a project one", async () => {
		projectFile("forge: github\n");
		userFile("interaction: { gateQuietMinutes: 5 }\n");
		expect(gateQuietMinutes(await loadConfig(root, home))).toBe(5);
	});

	test("empty adapter list falls back to the default", async () => {
		projectFile("interaction: { adapter: [] }\n");
		const config = await loadConfig(root, home);
		expect(adapterChain(config)).toEqual({ chain: ["in-session"], source: "default" });
	});
});

describe("verify config", () => {
	test("Verify settings", async () => {
		projectFile('verify: { setup: "bun install --frozen-lockfile", timeout: 120 }\n');
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.verify).toEqual({ setup: "bun install --frozen-lockfile", timeoutS: 120 });
		expect(warnings).toEqual([]);
	});

	test("Invalid verify timeout", async () => {
		projectFile("verify: { timeout: -5 }\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.verify).toEqual({ timeoutS: 600 });
		expect(warnings.some((w) => w.includes("verify.timeout"))).toBe(true);
	});

	test("a non-integer verify timeout warns and uses the default", async () => {
		projectFile("verify: { timeout: 1.5 }\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.verify).toEqual({ timeoutS: 600 });
		expect(warnings.some((w) => w.includes("verify.timeout"))).toBe(true);
	});

	test("a non-string verify setup warns and is ignored", async () => {
		projectFile("verify: { setup: [a, b] }\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.verify).toEqual({ timeoutS: 600 });
		expect(warnings.some((w) => w.includes("verify.setup"))).toBe(true);
	});

	test("verify must be a mapping and unknown verify keys warn", async () => {
		projectFile("verify: 5\n");
		const first = await loadConfig(root, home);
		expect(first.project?.verify).toBeUndefined();
		expect(first.warnings.some((w) => w.includes('"verify"'))).toBe(true);
		projectFile("verify: { timout: 3 }\n");
		const second = await loadConfig(root, home);
		expect(second.project?.verify).toEqual({ timeoutS: 600 });
		expect(second.warnings.some((w) => w.includes("verify.timout"))).toBe(true);
	});

	test("verify is absent when not set", async () => {
		projectFile("forge: github\n");
		const { project } = await loadConfig(root, home);
		expect(project?.verify).toBeUndefined();
	});
});

describe("subagent config", () => {
	test("subagent settings", async () => {
		userFile('lanes: 2\npacketBudgetTokens: 16000\nisolation: { excludePackages: ["git:github.com/acme/flow"] }\n');
		const { user, warnings } = await loadConfig(root, home);
		expect(user.lanes).toBe(2);
		expect(user.packetBudgetTokens).toBe(16000);
		expect(user.isolation).toEqual({ excludePackages: ["git:github.com/acme/flow"] });
		expect(warnings).toEqual([]);
	});

	test("subagent defaults", async () => {
		const { user } = await loadConfig(root, home);
		expect(user.lanes).toBe(3);
		expect(user.packetBudgetTokens).toBe(24000);
		expect(user.isolation).toEqual({ excludePackages: [] });
	});

	test("invalid lanes warns and uses the default", async () => {
		userFile("lanes: 0\n");
		const { user, warnings } = await loadConfig(root, home);
		expect(user.lanes).toBe(3);
		expect(warnings.some((w) => w.includes("lanes"))).toBe(true);
	});

	test("invalid packetBudgetTokens warns and uses the default", async () => {
		userFile("packetBudgetTokens: 1.5\n");
		const { user, warnings } = await loadConfig(root, home);
		expect(user.packetBudgetTokens).toBe(24000);
		expect(warnings.some((w) => w.includes("packetBudgetTokens"))).toBe(true);
	});

	test("isolation excludePackages must be a list of strings", async () => {
		userFile("isolation: { excludePackages: [1, 2] }\n");
		const { user, warnings } = await loadConfig(root, home);
		expect(user.isolation).toEqual({ excludePackages: [] });
		expect(warnings.some((w) => w.includes("isolation.excludePackages"))).toBe(true);
	});

	test("blank excludePackages entries warn and are ignored", async () => {
		userFile('isolation: { excludePackages: ["", "git:github.com/acme/flow", "  "] }\n');
		const { user, warnings } = await loadConfig(root, home);
		expect(user.isolation).toEqual({ excludePackages: ["git:github.com/acme/flow"] });
		expect(warnings.filter((w) => w.includes("isolation.excludePackages") && w.includes("blank"))).toHaveLength(1);
	});
});

describe("test command config", () => {
	test("Test command", async () => {
		projectFile("testCommand: bun test\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.testCommand).toBe("bun test");
		expect(warnings).toEqual([]);
	});

	test("Invalid test command", async () => {
		projectFile("testCommand: [bun, test]\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.testCommand).toBeUndefined();
		expect(warnings.some((w) => w.includes("testCommand"))).toBe(true);
	});
});

describe("ledger config", () => {
	test("Ledger retention", async () => {
		projectFile("ledger: { retain: false }\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.ledger).toEqual({ retain: false });
		expect(warnings).toEqual([]);
	});

	test("Ledger retention defaults to true", async () => {
		projectFile("forge: github\n");
		const { project } = await loadConfig(root, home);
		expect(project?.ledger).toEqual({ retain: true });
	});

	test("Invalid ledger retention", async () => {
		projectFile('ledger: { retain: "no" }\n');
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.ledger).toEqual({ retain: true });
		expect(warnings.some((w) => w.includes("ledger.retain"))).toBe(true);
	});

	test("unknown ledger key warns", async () => {
		projectFile("ledger: { keep: true }\n");
		const { warnings } = await loadConfig(root, home);
		expect(warnings.some((w) => w.includes("ledger.keep"))).toBe(true);
	});
});

describe("ship config", () => {
	test("Ship reviewers", async () => {
		projectFile("ship: { reviewers: [alice, bob] }\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.ship).toEqual({ reviewers: ["alice", "bob"] });
		expect(warnings).toEqual([]);
	});

	test("Ship reviewers default to none", async () => {
		projectFile("forge: github\n");
		const { project } = await loadConfig(root, home);
		expect(project?.ship).toEqual({ reviewers: [] });
	});

	test("Invalid ship reviewers", async () => {
		projectFile("ship: { reviewers: alice }\n");
		const { project, warnings } = await loadConfig(root, home);
		expect(project?.ship).toEqual({ reviewers: [] });
		expect(warnings.some((w) => w.includes("ship.reviewers"))).toBe(true);
	});

	test("unknown ship key warns", async () => {
		projectFile("ship: { owners: [a] }\n");
		const { warnings } = await loadConfig(root, home);
		expect(warnings.some((w) => w.includes("ship.owners"))).toBe(true);
	});
});
