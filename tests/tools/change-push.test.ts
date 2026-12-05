import { parseChange } from "../../src/core/change.ts";
import { afterEach, describe, expect, test } from "vitest";
import { setSession } from "../../src/hooks/session-store.ts";
import { pollFeedback } from "../../src/ship/feedback-poll.ts";
import { runChangePush, type ShipPoll } from "../../src/tools/change-push.ts";
import { BOT_LOGIN } from "../forge/world.ts";
import { asChild } from "../hooks/fake-pi.ts";
import { commitAll, writeIn } from "../helpers/repo.ts";
import { cleanupDirs, originRefs, textOf, type ToolHarness } from "./helpers.ts";
import { approveShip, branchOf, gateComment, ofKind, openPulls, shipReady, tickUnit, type Opts } from "./ship-fixture.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

const SKIP: ShipPoll = async () => ({ skipped: true });
const head = (h: ToolHarness): string => h.git("rev-parse", "HEAD");
const remote = (h: ToolHarness): string => h.git("rev-parse", `origin/${branchOf(h)}`);

async function push(h: ToolHarness, poll: ShipPoll = SKIP) {
	const out = await runChangePush({}, { poll });
	return { out, text: out.content.map((c) => c.text).join("\n") };
}

/** A shipped change (PR open, pushed) with the review gate not yet moved. */
async function shipped(): Promise<ToolHarness> {
	const h = await shipReady();
	const out = await h.call("change_ship");
	expect(out.isError, textOf(out)).toBeFalsy();
	return h;
}

/** Commits a fix of `file` and passes the review gate at the new HEAD. */
async function fix(h: ToolHarness, file = "src/limit.ts", gate = true): Promise<string> {
	await writeIn(h.root, file, `fix ${Math.random()}\n`);
	commitAll(h.root, "fix");
	const sha = head(h);
	if (gate) await h.world.postComment(h.n, BOT_LOGIN, gateComment("review", `self-${sha.slice(0, 7)}`, sha));
	await h.session.comments?.invalidate(h.n);
	await h.session.refresh();
	return sha;
}

/** A reviewed fix that changes `specs/constraints.md` and adds a decision, with its `updated` row. */
async function constraintsFix(h: ToolHarness): Promise<string> {
	await writeIn(h.root, "specs/constraints.md", "# Constraints\n");
	await writeIn(h.root, "specs/decisions/0001-cap.md", "# Cap\n");
	commitAll(h.root, "constraints");
	const sha = head(h);
	const body = (await h.world.bodyOf(h.n)).replace("## Durable docs\n", "## Durable docs\n| File | Status |\n| --- | --- |\n| specs/constraints.md | updated |\n");
	await h.world.editBodyBehindBack(h.n, body);
	await h.world.postComment(h.n, BOT_LOGIN, gateComment("review", `self-${sha.slice(0, 7)}`, sha));
	await h.session.comments?.invalidate(h.n);
	await h.session.refresh();
	return sha;
}

describe("change_push", () => {
	test("Reviewed fix pushed", async () => {
		const h = await shipped();
		const e5 = await fix(h);
		const { out, text } = await push(h);
		expect(out.isError, text).toBeFalsy();
		expect(originRefs(h.origin)).toContain(`${e5} refs/heads/${branchOf(h)}`);
		const ship = await ofKind(h, "ship");
		expect(ship.map((m) => m.id)).toContain(`ship.${(ship[0]?.data as { pr: number }).pr}.${e5}`);
		expect(remote(h)).toBe(e5);
	});

	test("Unreviewed commits refused", async () => {
		const h = await shipped();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const e5 = await fix(h, "src/limit.ts", false);
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain(e5.slice(0, 7));
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("Feedback arrived", async () => {
		const h = await shipped();
		await fix(h);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h, async () => ({ ingested: 1 }));
		expect(out.isError).toBe(true);
		expect(text).toContain("spec_review");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("poll failure refuses naming the cause", async () => {
		const h = await shipped();
		await fix(h);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h, async () => ({ failed: "forge offline" }));
		expect(out.isError).toBe(true);
		expect(text).toContain("forge offline");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("a refused move to review in the poll refuses the push", async () => {
		const h = await shipped();
		await fix(h);
		await h.world.setPermission("alice", "write");
		const pr = h.session.card.kind === "change" ? h.session.card.state.pr?.number : undefined;
		if (pr === undefined) throw new Error("no pull request");
		await h.world.postComment(pr, "alice", "please rename");
		const before = originRefs(h.origin, { ignoreLedger: true });
		// The real poll; a second phase label appears after the session refreshed, so its move to review is refused.
		const { out, text } = await push(h, async (s) => {
			await h.world.forge.addLabels(h.n, ["livespec:phase/build"]);
			return pollFeedback(s);
		});
		expect(out.isError).toBe(true);
		expect(text).toContain("polling the pull request feedback failed");
		expect(text).toContain("cannot move to review");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("the registered change_push polls pull request feedback by default", async () => {
		const h = await shipped();
		await fix(h);
		await h.world.setPermission("alice", "write");
		const pr = h.session.card.kind === "change" ? h.session.card.state.pr?.number : undefined;
		if (pr === undefined) throw new Error("no pull request");
		await h.world.postComment(pr, "alice", "please rename the cap");
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_push");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("new pull request feedback arrived");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		const runs = await ofKind(h, "review-run");
		expect(runs.map((m) => (m.data as { source?: string }).source)).toContain("pull-request");
	});

	test("Fix touches constraints", async () => {
		const h = await shipped();
		await constraintsFix(h);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("ship gate");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(textOf(await h.call("spec_next"))).toContain("Ready for the ship gate");
	});

	test("Fix touching specs pushes once the ship gate is approved at HEAD", async () => {
		const h = await shipped();
		const sha = await constraintsFix(h);
		await approveShip(h, "a9", sha);
		const { out, text } = await push(h);
		expect(out.isError, text).toBeFalsy();
		expect(remote(h)).toBe(sha);
	});

	test("Remote moved", async () => {
		const h = await shipped();
		const pushedHead = remote(h);
		h.git("reset", "-q", "--hard", "HEAD~1");
		await writeIn(h.root, "src/limit.ts", "other history\n");
		commitAll(h.root, "other");
		const sha = head(h);
		await h.world.postComment(h.n, BOT_LOGIN, gateComment("review", "self-x", sha));
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toMatch(/diverge/);
		expect(text).toContain(pushedHead.slice(0, 7));
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("no pushed head refuses", async () => {
		const h = await shipReady();
		const pr = await h.world.seedPullRequest({ head: branchOf(h), author: BOT_LOGIN, body: `Refs #${h.n}` });
		await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace("Depends: —", `Depends: —\nPR: #${pr}`));
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("pushed head");
		expect(text).toContain("Branch");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("no PR line refuses", async () => {
		const h = await shipReady();
		const { out } = await push(h);
		expect(out.isError).toBe(true);
	});

	test("dirty tree refuses", async () => {
		const h = await shipped();
		await fix(h);
		await writeIn(h.root, "src/limit.ts", "dirty\n");
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("clean");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("wrong branch refuses", async () => {
		const h = await shipped();
		await fix(h);
		h.git("switch", "-q", "-c", "other");
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toMatch(/branch/i);
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test.each([
		["closed", false, "is closed, not open"],
		["merged", true, "the change is in close"],
	])("a %s pull request refuses", async (_name, merged, message) => {
		const h = await shipped();
		await fix(h);
		const [pr] = await h.world.forge.listPullRequests({ state: "open" });
		await h.world.closePullRequestBehindBack(pr?.number ?? 0, merged);
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain(message);
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("a durable-docs error refuses", async () => {
		const h = await shipped();
		await fix(h, "specs/constraints.md");
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("durable-docs reports");
		expect(text).toContain("decision file");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("a new confirmation item needs the ship gate", async () => {
		const h = await shipReady({ files: { "specs/rate/spec.md": "---\npaths:\n  - src/other.ts\n---\n# rate Specification\n\n## Purpose\nRate.\n" }, body: (b) => b.replace("Files: src/limit.ts", "Files: src/*.ts") });
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect((await ofKind(h, "ship"))[0]?.data).toMatchObject({ confirmed: [] });
		await fix(h, "src/other.ts");
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out: pushOut, text } = await push(h);
		expect(pushOut.isError).toBe(true);
		expect(text).toContain("ship gate");
		expect(text).toContain("confirmation items");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("HEAD equal to the pushed head has nothing to push", async () => {
		const h = await shipped();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBeFalsy();
		expect(text).toContain("nothing to push");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(await ofKind(h, "ship")).toHaveLength(1);
	});

	test("push done but its ship record missing: change_push posts the record instead of reporting nothing to push", async () => {
		let failing = true;
		const h = await shipReady({
			forge: (world) =>
				new Proxy(world.forge, {
					get(target, prop, receiver) {
						if (prop === "createComment" && failing) {
							return async (n: number, body: string) => {
								if (body.includes("livespec:ship")) {
									failing = false;
									throw new Error("comment failed");
								}
								return target.createComment(n, body);
							};
						}
						return Reflect.get(target, prop, receiver);
					},
				}),
		});
		expect((await h.call("change_ship")).isError).toBe(true);
		expect(await ofKind(h, "ship")).toEqual([]);
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError, text).toBeFalsy();
		expect(text).toContain("recorded");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect((await ofKind(h, "ship")).map((m) => m.id)).toEqual([expect.stringContaining(head(h))]);
	});

	test("a closing reference in a fix commit message refuses naming the commit", async () => {
		const h = await shipped();
		await writeIn(h.root, "src/limit.ts", "fix closing\n");
		commitAll(h.root, `fix\n\ncloses https://github.com/o/r/issues/${h.n}`);
		const sha = head(h);
		await h.world.postComment(h.n, BOT_LOGIN, gateComment("review", `self-${sha.slice(0, 7)}`, sha));
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain(sha.slice(0, 7));
		expect(text).toContain("reword");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("Child pushes", async () => {
		const h = await shipped();
		await fix(h);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const t = h.pi.tools.get("change_push");
		const out = (await t?.execute("c", {}, undefined, undefined, asChild(h.ctx))) as { isError: boolean; content: { text: string }[] };
		expect(out.isError).toBe(true);
		expect(out.content[0]?.text).toContain("child session");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});
});

/** A change in `build` with no `PR` line on its branch, one unit committed. */
const building = (o: Opts = {}): Promise<ToolHarness> => shipReady({ phase: "build", noShipGate: true, body: (b) => b.replace("- [x] done", "- [ ] done"), ...o });

const prLine = async (h: ToolHarness): Promise<string | undefined> => parseChange(await h.world.bodyOf(h.n)).header.pr;
const statusComments = async (h: ToolHarness, pr: number) => (await h.world.forge.listComments(pr)).filter((c) => c.body.includes("livespec:surface:status"));

describe("change_push from build", () => {
	test("refuses legacy before the feedback poll, push or draft open", async () => {
		const h = await building();
		await h.world.editBodyBehindBack(h.n, `${await h.world.bodyOf(h.n)}\n## Units\n`);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError, text).toBe(true);
		expect(text).toContain(`/livespec migrate-comments #${h.n}`);
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(await openPulls(h)).toEqual([]);
	});

	test("Draft opened at build", async () => {
		const h = await building();
		const { out, text } = await push(h);
		expect(out.isError, text).toBeFalsy();
		const pulls = await openPulls(h);
		expect(pulls).toHaveLength(1);
		expect(pulls[0]).toMatchObject({ head: branchOf(h), draft: true });
		expect(await prLine(h)).toBe(`#${pulls[0]?.number}`);
		// The PR open refreshes the status note with the pull request link.
		expect(await h.world.bodyOf(h.n)).toMatch(new RegExp(`<!-- livespec:status -->[\\s\\S]*\\*\\*Pull request:\\*\\* \\[#${pulls[0]?.number}\\]`));
		expect(await statusComments(h, pulls[0]?.number ?? 0)).toHaveLength(1);
		expect(await ofKind(h, "ship")).toEqual([]);
		expect(originRefs(h.origin)).toContain(`${head(h)} refs/heads/${branchOf(h)}`);
	});

	test("Milestone push on a draft", async () => {
		const h = await building();
		expect((await push(h)).out.isError).toBeFalsy();
		await writeIn(h.root, "src/limit.ts", "more\n");
		commitAll(h.root, "more");
		await tickUnit(h, "U1");
		const { out, text } = await push(h);
		expect(out.isError, text).toBeFalsy();
		const [pr] = await openPulls(h);
		expect(remote(h)).toBe(head(h));
		expect(pr?.body).toContain("- [x] **U1**");
		expect(await statusComments(h, pr?.number ?? 0)).toHaveLength(1);
		expect(await ofKind(h, "ship")).toEqual([]);
	});

	test("nothing to push re-renders a failed body", async () => {
		const h = await building();
		expect((await push(h)).out.isError).toBeFalsy();
		const [pr] = await openPulls(h);
		await h.world.forge.updatePullRequest(pr?.number ?? 0, { body: `stale\n\nRefs #${h.n}` }, (await h.world.forge.getPullRequest(pr?.number ?? 0)).version);
		const { out, text } = await push(h);
		expect(out.isError, text).toBeFalsy();
		expect(text).toContain("nothing to push");
		expect((await openPulls(h))[0]?.body).toContain("**U1**");
	});

	test("No PR line after build", async () => {
		const h = await shipReady({ phase: "review", noShipGate: true });
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("change_ship");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(await openPulls(h)).toEqual([]);
	});

	test("Ledger not synced at build", async () => {
		const h = await building();
		const ledger = h.session.ledger;
		Object.defineProperty(h.session, "ledger", { value: { ...ledger, sync: async () => ({ status: "pending" as const, reason: "origin unreachable" }) } });
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("ledger");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(await openPulls(h)).toEqual([]);
	});

	test("a failed pull request listing refuses the draft instead of throwing", async () => {
		const h = await building({
			forge: (world) =>
				new Proxy(world.forge, {
					get(target, prop, receiver) {
						if (prop === "listPullRequests") return async () => { throw new Error("forge down"); };
						return Reflect.get(target, prop, receiver);
					},
				}),
		});
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("forge down");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("Foreign pull request at build", async () => {
		const h = await building();
		const other = await h.world.seedPullRequest({ head: branchOf(h), body: "mine" });
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain(`#${other}`);
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("Retry after partial draft open", async () => {
		let failing = true;
		const h = await building({
			forge: (world) =>
				new Proxy(world.forge, {
					get(target, prop, receiver) {
						if (prop === "updateIssueBody" && failing) {
							return async () => {
								failing = false;
								throw new Error("body write failed");
							};
						}
						return Reflect.get(target, prop, receiver);
					},
				}),
		});
		expect((await push(h)).out.isError).toBe(true);
		expect(await openPulls(h)).toHaveLength(1);
		expect(await prLine(h)).toBeUndefined();
		await h.session.refresh();
		const { out, text } = await push(h);
		expect(out.isError, text).toBeFalsy();
		const pulls = await openPulls(h);
		expect(pulls).toHaveLength(1);
		expect(await prLine(h)).toBe(`#${pulls[0]?.number}`);
		expect(text).toContain("Adopted");
	});

	test("Build feedback does not refuse push", async () => {
		const h = await building();
		const { out, text } = await push(h, async () => ({ ingested: 2 }));
		expect(out.isError, text).toBeFalsy();
		expect(await openPulls(h)).toHaveLength(1);
	});

	test("a closing reference since Base refuses the draft", async () => {
		const h = await building();
		await writeIn(h.root, "src/limit.ts", "x\n");
		commitAll(h.root, `x\n\ncloses https://github.com/o/r/issues/${h.n}`);
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("reword");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(await openPulls(h)).toEqual([]);
	});

	test("a draft in ship pushes without a reviewed-HEAD check", async () => {
		const h = await building();
		expect((await push(h)).out.isError).toBeFalsy();
		h.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "unreviewed");
		await h.world.forge.addLabels(h.n, ["livespec:phase/ship"]);
		await h.world.forge.removeLabels(h.n, ["livespec:phase/build"]);
		await h.session.refresh();
		const { out, text } = await push(h);
		expect(out.isError, text).toBeFalsy();
		expect(remote(h)).toBe(head(h));
		expect(await ofKind(h, "ship")).toEqual([]);
	});

	test("a closing reference in a draft push refuses", async () => {
		const h = await building();
		expect((await push(h)).out.isError).toBeFalsy();
		await writeIn(h.root, "src/limit.ts", "y\n");
		commitAll(h.root, `y\n\nfixes https://github.com/o/r/issues/${h.n}`);
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const { out, text } = await push(h);
		expect(out.isError).toBe(true);
		expect(text).toContain("reword");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});
});

describe("Residual C1: change_push with a foreign linked pull request", () => {
	test.each([
		["another branch", { head: "livespec/other", author: BOT_LOGIN }],
		["another account", { head: "", author: "mallory" }],
	])("refuses when the poll finds a PR of %s", async (_n, seed) => {
		const h = await shipped();
		const old = (await openPulls(h))[0]?.number ?? 0;
		const foreign = await h.world.seedPullRequest({ head: seed.head || branchOf(h), body: `Refs #${h.n}`, author: seed.author });
		await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace(`PR: #${old}`, `PR: #${foreign}`));
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		const out = await runChangePush({}, { poll: pollFeedback });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(`pull request #${foreign}`);
		expect((await ofKind(h, "review-run"))).toEqual([]);
	});
});
