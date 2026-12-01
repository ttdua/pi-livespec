// Live E2E against a real Gitea (not part of the default suite: `*.live.ts`).
// Run: LIVE_GITEA_URL=http://127.0.0.1:13000 LIVE_GITEA_TOKEN=… LIVE_REVIEWER_TOKEN=… \
//   bunx vitest run --config vitest.live.config.ts
// The agent account posts gates through the real tools; a second account ("reviewer", write access)
// answers on the web side through the Gitea API, the way a human does in the browser.

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { setHeaderLine } from "../../src/core/sections.ts";
import { GiteaForge } from "../../src/forge/gitea.ts";
import { pollApprovals } from "../../src/interaction/poll.ts";
import { setSession } from "../../src/hooks/session-store.ts";
import { CHANGE_BODY_TEMPLATE } from "../../src/tools/change-new.ts";
import { BRIEFING } from "../helpers/briefing.ts";
import { commitAll, writeIn } from "../helpers/repo.ts";
import { cleanupDirs, textOf, type ToolHarness, toolHarness } from "../tools/helpers.ts";

const URL_ = process.env.LIVE_GITEA_URL ?? "";
const AGENT = process.env.LIVE_GITEA_TOKEN ?? "";
const REVIEWER = process.env.LIVE_REVIEWER_TOKEN ?? "";
const OWNER = "naicoi";
const REPO = "demo-app";
const SPEC = readFileSync(new URL("../fixtures/rate-limit.spec.md", import.meta.url), "utf8");
const evidence: string[] = [];

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

async function api(token: string, method: string, path: string, body?: unknown): Promise<any> {
	const res = await fetch(`${URL_}/api/v1/repos/${OWNER}/${REPO}${path}`, {
		method,
		headers: { Authorization: `token ${token}`, "Content-Type": "application/json" },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
	return res.status === 204 ? undefined : res.json();
}

const react = (comment: string, content: "+1" | "-1") => api(REVIEWER, "POST", `/issues/comments/${comment}/reactions`, { content });
const reply = async (issue: number, body: string): Promise<string> => String((await api(REVIEWER, "POST", `/issues/${issue}/comments`, { body })).id);
const bodyOf = async (comment: string): Promise<string> => (await api(AGENT, "GET", `/issues/comments/${comment}`)).body as string;

/** A harness whose forge is the live Gitea, with a define change on a fresh issue. */
async function liveDefine(label: string): Promise<{ h: ToolHarness; n: number }> {
	const branch = `livespec/e2e-${label}-${Date.now().toString(36)}`;
	const h = await toolHarness({
		branch,
		config: "integrationBranch: main\ninteraction: { adapter: [forge], gateQuietMinutes: 0 }\n",
		forge: () => new GiteaForge({ baseUrl: URL_, owner: OWNER, repo: REPO, env: { GITEA_TOKEN: AGENT } }),
	});
	h.git("config", "user.name", "t");
	h.git("config", "user.email", "t@t");
	await writeIn(h.root, "specs/rate-limit/spec.md", SPEC);
	commitAll(h.root, "spec");
	let body = setHeaderLine(setHeaderLine(CHANGE_BODY_TEMPLATE, "Base", h.head), "Branch", branch);
	body = body.replace("Capabilities: new [], modified []", "Capabilities: new [rate-limit], modified []");
	body = body.replace("Product impact: —", "Product impact: updated");
	body = body.replace("## What changes\n", "## What changes\nCap API requests at 100 per minute per user.\n");
	const issue = await h.forge.createIssue({ title: `E2E ${label}`, body, labels: ["livespec", "livespec:phase/define"] });
	await h.session.refresh();
	return { h, n: issue.number };
}

async function postDefineGate(h: ToolHarness, n: number): Promise<string> {
	const briefing = { ...BRIEFING, watch: ["Is the scope right? Rate limiting applies per user.", "Does 429 with Retry-After match what clients expect?"] };
	const out = await h.call("spec_gate", { target: "define", briefing });
	expect(out.isError, textOf(out)).toBeFalsy();
	const { entries } = await h.session.ledger.read(n);
	const req = entries.filter((e) => e.kind === "gate-request").at(-1);
	if (!req) throw new Error("no gate-request entry");
	return String((req.data as { comment: string }).comment);
}

async function poll(h: ToolHarness): Promise<void> {
	await h.session.refresh();
	await pollApprovals(h.session);
	await h.session.refresh();
}

async function phase(h: ToolHarness, n: number): Promise<string[]> {
	return (await h.forge.getIssue(n)).labels.filter((l) => l.startsWith("livespec:phase/"));
}

async function kinds(h: ToolHarness, n: number): Promise<string[]> {
	return (await h.session.ledger.read(n)).entries.map((e) => e.kind);
}

function record(label: string, n: number, comment: string, title: string, settlement: string, phases: string[], ledger: string[]): void {
	evidence.push(`### ${label}\n- issue: ${URL_}/${OWNER}/${REPO}/issues/${n}#issuecomment-${comment}\n- title: \`${title}\`\n- settlement: \`${settlement}\`\n- phase: ${phases.join(", ")}\n- ledger: ${ledger.join(", ")}\n`);
}

describe.runIf(URL_ !== "" && AGENT !== "" && REVIEWER !== "")("live Gitea prose gates", () => {
	test("approve with 👍", async () => {
		const { h, n } = await liveDefine("approve");
		const c = await postDefineGate(h, n);
		const posted = await bodyOf(c);
		expect(posted.split("\n")[0]).toMatch(/^<!-- livespec:gate:define\.[0-9a-f]{7} -->$/);
		expect(posted).toContain("## 🚦 Define gate — waiting for you");
		expect(posted).not.toContain("```yaml");
		await react(c, "+1");
		await poll(h);
		const body = (await bodyOf(c)).split("\n");
		expect(body[1]).toBe("## ✅ Define gate — approved");
		expect(await phase(h, n)).toEqual(["livespec:phase/plan"]);
		record("👍 approves", n, c, body[1] ?? "", body[2] ?? "", await phase(h, n), await kinds(h, n));
	});

	test("reply then 👍 approves with notes", async () => {
		const { h, n } = await liveDefine("notes");
		const c = await postDefineGate(h, n);
		await reply(n, "C1: also log the user id when a request is rejected.");
		await poll(h);
		expect((await bodyOf(c)).split("\n")[1]).toBe("## 🚦 Define gate — waiting for you");
		await react(c, "+1");
		await poll(h);
		const body = (await bodyOf(c)).split("\n");
		expect(body[1]).toBe("## ✅ Define gate — approved");
		expect(body[2]).toContain("on C1");
		const result = (await h.session.ledger.read(n)).entries.filter((e) => e.kind === "gate-result").at(-1)?.data as { outcome: string; notes: string };
		expect(result.outcome).toBe("approved_with_notes");
		expect(result.notes).toContain("also log the user id");
		record("reply then 👍 (reply alone waited first)", n, c, body[1] ?? "", body[2] ?? "", await phase(h, n), await kinds(h, n));
	});

	test("reply then 👎 requests changes", async () => {
		const { h, n } = await liveDefine("changes");
		const c = await postDefineGate(h, n);
		await reply(n, "C1: limit per API key instead; one key is shared by a team.");
		await react(c, "-1");
		await poll(h);
		const body = (await bodyOf(c)).split("\n");
		expect(body[1]).toBe("## ✏️ Define gate — changes requested");
		expect(await phase(h, n)).toEqual(["livespec:phase/define"]);
		const comments = await h.forge.listComments(n);
		expect(comments.some((x) => x.body.startsWith("<!-- livespec:stale:"))).toBe(true);
		record("reply then 👎", n, c, body[1] ?? "", body[2] ?? "", await phase(h, n), await kinds(h, n));
	});

	test("a commit after the gate supersedes it; 👍 does not count", async () => {
		const { h, n } = await liveDefine("supersede");
		const c = await postDefineGate(h, n);
		await writeIn(h.root, "NOTES.md", "later\n");
		commitAll(h.root, "later");
		await react(c, "+1");
		await poll(h);
		const body = (await bodyOf(c)).split("\n");
		expect(body[1]).toBe("## ⚪ Define gate — superseded");
		expect(body[2]).toMatch(/^Superseded: /);
		expect(await phase(h, n)).toEqual(["livespec:phase/define"]);
		record("commit then 👍 → superseded", n, c, body[1] ?? "", body[2] ?? "", await phase(h, n), await kinds(h, n));
		console.log(`\n## Live evidence\n\n${evidence.join("\n")}`);
	});
});
