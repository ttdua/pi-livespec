import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderStatusNote } from "../../src/core/status-note.ts";
import { afterEach, describe, expect, test } from "vitest";
import { sectionText } from "../../src/core/sections.ts";
import { parseChange } from "../../src/core/change.ts";
import { setSession } from "../../src/hooks/session-store.ts";
import { commitAll, writeIn } from "../helpers/repo.ts";
import { asChild } from "../hooks/fake-pi.ts";
import { cleanupDirs, textOf, type ToolHarness, type ToolOut, squashOntoMain, toolHarness } from "./helpers.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

const TEMPLATE = [
	"Depends: —",
	"Capabilities: new [], modified []",
	"Product impact: —",
	"",
	"## Why",
	"",
	"## What changes",
	"",
	"## Out of scope",
	"",
	"## Affected specs",
	"",
	"## Design",
	"",
	"## Changelog",
	"",
	"## Durable docs",
	"",
].join("\n");

const branches = (h: { git(...a: string[]): string }) => h.git("for-each-ref", "--format=%(refname)", "refs/heads");

describe("change_new", () => {
	test("Create change", async () => {
		const h = await toolHarness();
		const before = branches(h);
		const out = await h.call("change_new", { name: "rate-limit" });
		expect(out.isError).toBe(false);
		const issues = await h.world.forge.searchIssues({ state: "all" });
		expect(issues).toHaveLength(1);
		const [issue] = issues;
		expect(out.details).toEqual({ number: issue?.number });
		expect(issue?.title).toBe("rate-limit");
		expect(issue?.labels).toEqual(["livespec", "livespec:phase/shape"]);
		// The template with the status note region after the ownership lines and before the first section.
		expect(issue?.body).toBe(TEMPLATE.replace("Product impact: —\n", `Product impact: —\n<!-- livespec:status -->\n${renderStatusNote({ phase: "shape", next: "none; the agent shapes the change" }, true)}\n<!-- /livespec:status -->\n`));
		expect(issue?.body).not.toContain("## Units");
		expect(issue?.body).not.toContain("## Questions");
		const header = parseChange(issue?.body ?? "").header;
		expect(header.depends).toEqual([]);
		expect(header.capabilities).toEqual({ new: [], modified: [] });
		expect(header.productImpact).toBe("—");
		expect(branches(h)).toBe(before);
		expect(h.git("branch", "--show-current")).toBe("main");
		expect(textOf(out)).toContain(`#${issue?.number}`);
	});

	test("Duplicate name", async () => {
		const h = await toolHarness();
		await h.world.seedIssue({ title: "rate-limit", labels: ["livespec", "livespec:phase/define"] });
		const out = await h.call("change_new", { name: "rate-limit" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("rate-limit");
		expect(await h.world.forge.searchIssues({ state: "all" })).toHaveLength(1);
	});

	test("a name that is not kebab-case is refused", async () => {
		const h = await toolHarness();
		for (const name of ["Rate Limit", "-bad", "bad--name", ""]) {
			const out = await h.call("change_new", { name });
			expect(out.isError).toBe(true);
		}
		expect(await h.world.forge.searchIssues({ state: "all" })).toHaveLength(0);
	});

	test("a closed issue with the same title does not block", async () => {
		const h = await toolHarness();
		await h.world.seedIssue({ title: "rate-limit", labels: ["livespec"], state: "closed" });
		const out = await h.call("change_new", { name: "rate-limit" });
		expect(out.isError).toBe(false);
	});

	test("read-only forge refuses change_new", async () => {
		const h = await toolHarness();
		await h.session.refresh();
		await h.world.makeUnreachable();
		const out = await h.call("change_new", { name: "rate-limit" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("read-only");
		await h.world.restore();
		expect(await h.world.forge.searchIssues({ state: "all" })).toHaveLength(0);
	});
});

const SPEC = "# forge-read\n\n## Purpose\nRead.\n\n## Requirements\n\n### Requirement: Read cache\nThe system SHALL cache.\n\n#### Scenario: Fresh\n- **WHEN** a\n- **THEN** b\n";
const CONFIG = "integrationBranch: main\ntestCommand: \"true\"\n";

/** A harness on `fix/retry` with two commits, the second adding a requirement. */
async function forcedFix(): Promise<ToolHarness> {
	const h = await toolHarness({ config: CONFIG, branch: "fix/retry", files: { "specs/forge-read/spec.md": SPEC } });
	await writeIn(h.root, "README.md", "fixed\n");
	commitAll(h.root, "Fix a typo");
	await writeIn(h.root, "specs/forge-read/spec.md", `${SPEC}\n### Requirement: Retry budget\nThe system SHALL retry.\n`);
	commitAll(h.root, "Add a retry budget");
	return h;
}

const moveCall = (h: ToolHarness) => h.call("change_new", { name: "retry-budget", from_fix: true });
const noIssue = async (h: ToolHarness) => expect(await h.world.forge.searchIssues({ state: "all" })).toHaveLength(0);

describe("change_new from_fix", () => {
	test("Forced fix keeps its commits", async () => {
		const h = await forcedFix();
		const shipped = await h.call("fix_ship");
		expect(shipped.isError).toBe(true);
		expect(textOf(shipped)).toContain("change_new <name> --from-fix");
		const head = h.git("rev-parse", "HEAD");
		const base = h.git("merge-base", "HEAD", "origin/main");
		const out = await moveCall(h);
		expect(out.isError, textOf(out)).toBeFalsy();
		const [issue] = await h.world.forge.searchIssues({ state: "all" });
		expect(out.details).toEqual({ number: issue?.number, branch: "livespec/retry-budget" });
		expect(issue?.title).toBe("retry-budget");
		expect(issue?.labels).toEqual(["livespec", "livespec:phase/define"]);
		const parsed = parseChange(issue?.body ?? "");
		expect(parsed.header.branch).toBe("livespec/retry-budget");
		expect(parsed.header.base).toBe(base);
		expect(issue?.body).toContain("Moved from fix/retry:\n- Fix a typo\n- Add a retry budget\n");
		expect(sectionText(issue?.body ?? "", "Why")).toBe("—");
		expect(sectionText(issue?.body ?? "", "Out of scope")).toBe("—");
		expect(h.git("branch", "--show-current")).toBe("livespec/retry-budget");
		expect(h.git("rev-parse", "HEAD")).toBe(head);
		expect(h.git("branch", "--list", "fix/retry")).toBe("");
		expect(h.git("config", "branch.livespec/retry-budget.livespecBase")).toBe(base);
		await h.session.refresh(); // the card is built by buildCardInput on every refresh
		const card = h.session.card;
		expect(card.kind).toBe("change");
		if (card.kind === "change") expect(card.state.phase).toEqual({ kind: "ok", id: "define" });
	});

	test("Open fix pull request", async () => {
		const h = await forcedFix();
		const n = await h.world.seedPullRequest({ head: "fix/retry" });
		const out = await moveCall(h);
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(`#${n}`);
		await noIssue(h);
		expect(h.git("branch", "--show-current")).toBe("fix/retry");
	});

	describe("Nothing to move", () => {
		const refusedEmpty = async (h: ToolHarness) => {
			const out = await moveCall(h);
			expect(out.isError).toBe(true);
			expect(textOf(out)).toContain("nothing to move");
			await noIssue(h);
			expect(h.git("branch", "--show-current")).toBe("fix/retry");
			expect(h.git("branch", "--list", "livespec/retry-budget")).toBe("");
		};

		test("no commit after the merge base", async () => {
			await refusedEmpty(await toolHarness({ config: CONFIG, branch: "fix/retry" }));
		});

		test("squash-merged fix", async () => {
			const h = await forcedFix();
			squashOntoMain(h, "fix/retry");
			await refusedEmpty(h);
		});
	});

	test("Not on a fix branch", async () => {
		const h = await toolHarness({ config: CONFIG });
		const out = await moveCall(h);
		expect(out.isError).toBe(true);
		await noIssue(h);
	});

	test("an existing livespec branch is refused", async () => {
		const h = await forcedFix();
		h.git("branch", "livespec/retry-budget");
		const out = await moveCall(h);
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("livespec/retry-budget");
		await noIssue(h);
	});

	test("a dirty tree is refused", async () => {
		const h = await forcedFix();
		await writeIn(h.root, "README.md", "dirty\n");
		const out = await moveCall(h);
		expect(out.isError).toBe(true);
		await noIssue(h);
	});

	test("read-only forge refused on a fix branch", async () => {
		const h = await forcedFix();
		await h.session.refresh();
		await h.world.makeUnreachable();
		const out = await moveCall(h);
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("read-only");
		await h.world.restore();
		await noIssue(h);
		expect(h.git("branch", "--show-current")).toBe("fix/retry");
	});

	test("fetch failure refused", async () => {
		const h = await forcedFix();
		h.git("remote", "remove", "origin");
		const out = await moveCall(h);
		expect(out.isError).toBe(true);
		await noIssue(h);
		expect(h.git("branch", "--show-current")).toBe("fix/retry");
	});

	test("child session refused", async () => {
		const h = await forcedFix();
		const t = h.pi.tools.get("change_new");
		const out = (await t?.execute("c", { name: "retry-budget", from_fix: true }, undefined, undefined, asChild(h.ctx))) as ToolOut;
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("change_new");
		expect(out.details).toEqual({});
		await noIssue(h);
		expect(h.git("branch", "--show-current")).toBe("fix/retry");
	});

	test("an invalid name is refused", async () => {
		const h = await forcedFix();
		const out = await h.call("change_new", { name: "Bad Name", from_fix: true });
		expect(out.isError).toBe(true);
		await noIssue(h);
	});
});

describe("change_new from_fix failure after the issue exists", () => {
	test("a failed rename names the issue and the remaining commands", async () => {
		const h = await forcedFix();
		const base = h.git("merge-base", "HEAD", "origin/main");
		mkdirSync(join(h.root, ".git/refs/heads/livespec"), { recursive: true });
		writeFileSync(join(h.root, ".git/refs/heads/livespec/retry-budget.lock"), "");
		const out = await moveCall(h);
		expect(out.isError).toBe(true);
		const [issue] = await h.world.forge.searchIssues({ state: "all" });
		expect(issue?.title).toBe("retry-budget");
		expect(textOf(out)).toContain(`#${issue?.number}`);
		expect(textOf(out)).toContain("git branch -m fix/retry livespec/retry-budget");
		expect(textOf(out)).toContain(`git config branch.livespec/retry-budget.livespecBase ${base}`);
		expect(h.git("branch", "--show-current")).toBe("fix/retry");
	});

	test("a failed config write names the issue and the config command", async () => {
		const h = await forcedFix();
		const base = h.git("merge-base", "HEAD", "origin/main");
		const git = h.session.git;
		Object.assign(h.session, { git: { ...git, configSet: async () => { throw new Error("config locked"); } } });
		const out = await moveCall(h);
		expect(out.isError).toBe(true);
		const [issue] = await h.world.forge.searchIssues({ state: "all" });
		expect(textOf(out)).toContain(`#${issue?.number}`);
		expect(textOf(out)).toContain(`git config branch.livespec/retry-budget.livespecBase ${base}`);
		expect(textOf(out)).not.toContain("git branch -m");
		expect(h.git("branch", "--show-current")).toBe("livespec/retry-budget");
	});
});

describe("change_new body", () => {
	test("has the seven sections, no Questions or Units, and the status note before the first section", async () => {
		const h = await toolHarness();
		await h.call("change_new", { name: "rate-limit" });
		const [issue] = await h.world.forge.searchIssues({ state: "all" });
		const headings = (issue?.body ?? "").split("\n").filter((l) => l.startsWith("## "));
		expect(headings).toEqual(["## Why", "## What changes", "## Out of scope", "## Affected specs", "## Design", "## Changelog", "## Durable docs"]);
		const lines = (issue?.body ?? "").split("\n");
		expect(lines.indexOf("<!-- livespec:status -->")).toBeGreaterThan(lines.indexOf("Product impact: —"));
		expect(lines.indexOf("<!-- /livespec:status -->")).toBeLessThan(lines.indexOf("## Why"));
		expect(issue?.body).toContain("- **Phase:** shape");
	});
});
