import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRIEFING } from "../helpers/briefing.ts";
import { afterEach, describe, expect, test } from "vitest";
import { pickByLabel } from "../helpers/menu.ts";
import { approveGateByReaction, latestGateRequest } from "../helpers/approve-gate.ts";
import { parseChange } from "../../src/core/change.ts";
import { gateDigest } from "../../src/engine/locks.ts";
import { filterMarked, type MarkedComment, writeMarked } from "../../src/forge/markers.ts";
import type { Forge } from "../../src/forge/types.ts";
import { setSession } from "../../src/hooks/session-store.ts";
import type { MemoryWorld } from "../forge/memory-forge.ts";
import { BOT_LOGIN, OTHER_LOGIN } from "../forge/world.ts";
import { asChild, type FakeUI } from "../hooks/fake-pi.ts";
import { commitAll, writeIn } from "../helpers/repo.ts";
import { cleanupDirs, originRefs, textOf, type ToolHarness, toolHarness } from "./helpers.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

import { AT, FORGE_CHAIN, approveShip, branchOf, gateComment, marked, ofKind, openPulls, pushed, shipReady, type Opts } from "./ship-fixture.ts";

async function expectNothingShipped(h: ToolHarness, before: string): Promise<void> {
	expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	expect(await openPulls(h)).toEqual([]);
	expect(parseChange(await h.world.bodyOf(h.n)).header.pr).toBeUndefined();
}

describe("change_ship", () => {
	test("refuses legacy before shipping", async () => {
		const h = await shipReady();
		const before = originRefs(h.origin, { ignoreLedger: true });
		await h.world.editBodyBehindBack(h.n, `${await h.world.bodyOf(h.n)}\n## Questions\n`);
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBe(true);
		expect(textOf(out)).toContain(`/livespec migrate-comments #${h.n}`);
		await expectNothingShipped(h, before);
	});

	test("refuses legacy at the PR write after the push", async () => {
		let n = 0;
		const h = await shipReady({ forge: (world) => new Proxy(world.forge, {
			get(target, prop) {
				if (prop === "createPullRequest") return async (...args: Parameters<Forge["createPullRequest"]>) => {
					const pr = await target.createPullRequest(...args);
					await world.editBodyBehindBack(n, `${await world.bodyOf(n)}\n## Questions\n`);
					return pr;
				};
				const value = Reflect.get(target, prop, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		}) });
		n = h.n;
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBe(true);
		expect(textOf(out)).toContain(`/livespec migrate-comments #${h.n}`);
		expect(await openPulls(h)).toHaveLength(1);
		expect(parseChange(await h.world.bodyOf(h.n)).header.pr).toBeUndefined();
		expect(await ofKind(h, "ship")).toEqual([]);
	});

	test("One pull request", async () => {
		const h = await shipReady();
		const head = h.git("rev-parse", "HEAD");
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(originRefs(h.origin)).toContain(`${head} refs/heads/livespec/per-ip-cap`);
		const pulls = await openPulls(h);
		expect(pulls).toHaveLength(1);
		const pr = pulls[0]!;
		expect(pr).toMatchObject({ head: "livespec/per-ip-cap", base: "main", title: "per-ip-cap" });
		expect(pr.body).toContain(`Refs #${h.n}`);
		expect(pr.body).toContain("Refs #12");
		expect(pr.body).not.toMatch(/closes/i);
		expect(parseChange(await h.world.bodyOf(h.n)).header.pr).toBe(`#${pr.number}`);
		const ship = await ofKind(h, "ship");
		expect(ship.map((m) => m.id)).toEqual([`ship.${pr.number}.${head}`]);
		expect(ship[0]?.data).toEqual({ pr: pr.number, pushedHead: head, confirmed: [] });
		expect(textOf(out)).toContain(`#${pr.number}`);
	});

	test("I7: a ledger change landing between the snapshot and the publish refuses and pushes nothing", async () => {
		const h = await shipReady();
		const ledger = h.session.ledger;
		let syncs = 0;
		// The first sync settles the ledger; the second one (right before the branch push) sees a tip moved by another writer.
		const racing = { ...ledger, sync: async (n: number) => {
			if (++syncs === 2) await ledger.append(n, { kind: "decision", id: "race.U1", data: { point: "race", subject: "U1", source: "rule", outcome: "x", reason: "r" } });
			return ledger.sync(n);
		} };
		Object.defineProperty(h.session, "ledger", { value: racing });
		const before = originRefs(h.origin).split("\n").filter((r) => r.includes("refs/heads/livespec"));
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("the ledger changed while the change was being checked");
		expect(originRefs(h.origin).split("\n").filter((r) => r.includes("refs/heads/livespec"))).toEqual(before);
		expect(await openPulls(h)).toHaveLength(0);
		// A rerun sees the settled ledger and ships.
		Object.defineProperty(h.session, "ledger", { value: ledger });
		const again = await h.call("change_ship");
		expect(again.isError, textOf(again)).toBeFalsy();
	});

	test("Refspec from the issue", async () => {
		const h = await shipReady({ branch: "livespec/rate-limit" });
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(h.gitCalls).toContainEqual(["push", "--", "origin", `${h.git("rev-parse", "HEAD")}:refs/heads/livespec/rate-limit`]);
	});

	test("Commit after the reviewed SHA (the ship gate names both SHAs)", async () => {
		const h = await shipReady({ noShipGate: true });
		const c3 = h.git("rev-parse", "HEAD");
		await approveShip(h, "a1", c3);
		await writeIn(h.root, "src/limit.ts", "export const cap = 101;\n");
		commitAll(h.root, "d4");
		const d4 = h.git("rev-parse", "HEAD");
		// The review gate passed at d4, so the change stays in ship; the ship gate is still at c3.
		await h.world.postComment(h.n, BOT_LOGIN, gateComment("review", "self-2", d4));
		await h.session.comments?.invalidate(h.n);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(d4.slice(0, 7));
		expect(textOf(out)).toContain(c3.slice(0, 7));
		await expectNothingShipped(h, before);
	});

	test("Commit after the reviewed SHA (review and ship gates at c3) pushes nothing", async () => {
		const h = await shipReady();
		await writeIn(h.root, "src/limit.ts", "export const cap = 101;\n");
		commitAll(h.root, "d4");
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		await expectNothingShipped(h, before);
	});

	test("File outside every unit", async () => {
		const h = await shipReady({ noShipGate: true });
		await writeIn(h.root, "src/extra.ts", "x\n");
		commitAll(h.root, "extra");
		const head = h.git("rev-parse", "HEAD");
		await h.world.postComment(h.n, BOT_LOGIN, gateComment("review", "self-2", head));
		await approveShip(h, "a1", head);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("src/extra.ts");
		await expectNothingShipped(h, before);
	});

	test("Another pull request open", async () => {
		const h = await shipReady();
		const other = await h.world.seedPullRequest({ head: "livespec/per-ip-cap", author: OTHER_LOGIN, body: `Refs #${h.n}` });
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(`#${other}`);
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(await openPulls(h)).toHaveLength(1);
		expect(parseChange(await h.world.bodyOf(h.n)).header.pr).toBeUndefined();
	});

	test("a foreign pull request refuses without a stale comment although a human commented after the gate", async () => {
		const h = await shipReady();
		const other = await h.world.seedPullRequest({ head: "livespec/per-ip-cap", author: OTHER_LOGIN, body: `Refs #${h.n}` });
		await h.world.setPermission("alice", "write");
		await h.world.postComment(h.n, "alice", "wait, one more thing");
		await h.session.comments?.invalidate(h.n);
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(`#${other}`);
		expect(await ofKind(h, "stale")).toEqual([]);
	});

	test("Retry after a partial ship", async () => {
		let failing = true;
		const h = await shipReady({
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
		const first = await h.call("change_ship");
		expect(first.isError).toBe(true);
		const pulls = await openPulls(h);
		expect(pulls).toHaveLength(1);
		expect(parseChange(await h.world.bodyOf(h.n)).header.pr).toBeUndefined();
		const second = await h.call("change_ship");
		expect(second.isError, textOf(second)).toBeFalsy();
		expect(await openPulls(h)).toHaveLength(1);
		expect(parseChange(await h.world.bodyOf(h.n)).header.pr).toBe(`#${pulls[0]?.number}`);
		expect(await ofKind(h, "ship")).toHaveLength(1);
	});

	test("partial ship refreshes the note once the PR line is recorded", async () => {
		const h = await shipReady({ forge: (world) => new Proxy(world.forge, {
			get(target, prop) {
				if (prop === "updatePullRequest") return async () => { throw new Error("surface unavailable"); };
				const value = Reflect.get(target, prop, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		}) });
		const pr = await h.world.seedPullRequest({ head: branchOf(h), author: BOT_LOGIN, body: `Refs #${h.n}\n\nOld surface` });
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBe(true);
		expect(textOf(out)).toContain("surface unavailable");
		expect(await h.world.bodyOf(h.n)).toContain(`**Pull request:** [#${pr}]`);
		expect(await ofKind(h, "ship")).toEqual([]);
	});

	test("Human comment after the ship gate", async () => {
		const h = await shipReady();
		await h.world.setPermission("alice", "write");
		const id = await h.world.postComment(h.n, "alice", "wait, one more thing");
		await h.session.comments?.invalidate(h.n);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("stale");
		await expectNothingShipped(h, before);
		const stale = await ofKind(h, "stale");
		expect(stale).toHaveLength(1);
		expect(stale[0]?.id.startsWith(`stale.ship.`)).toBe(true);
		expect(stale[0]?.id.includes(`.${id}-`)).toBe(true);
		expect(stale[0]?.data).toMatchObject({ phases: ["ship"] });
		expect(textOf(await h.call("spec_next"))).toContain("Ready for the ship gate");
	});

	test("a comment of an author with read access only does not make the ship stale", async () => {
		const h = await shipReady();
		await h.world.setPermission("alice", "read");
		await h.world.postComment(h.n, "alice", "looks fine to me");
		await h.session.comments?.invalidate(h.n);
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await ofKind(h, "stale")).toEqual([]);
	});

	test("a failed permission read refuses and ships nothing", async () => {
		const h = await shipReady({
			forge: (world) =>
				new Proxy(world.forge, {
					get(target, prop, receiver) {
						if (prop === "getPermission") return async () => { throw new Error("permission API down"); };
						return Reflect.get(target, prop, receiver);
					},
				}),
		});
		await h.world.postComment(h.n, "alice", "wait");
		await h.session.comments?.invalidate(h.n);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("permission");
		await expectNothingShipped(h, before);
	});

	test("stale, ship gate approved again, a new human comment: stale again with a new id", async () => {
		const h = await shipReady();
		await h.world.setPermission("alice", "write");
		const first = await h.world.postComment(h.n, "alice", "one");
		await h.session.comments?.invalidate(h.n);
		await h.call("change_ship");
		await approveShip(h, "a2");
		const second = await h.world.postComment(h.n, "alice", "two");
		await h.session.comments?.invalidate(h.n);
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		const ids = (await ofKind(h, "stale")).map((m) => m.id);
		expect(ids).toHaveLength(2);
		expect(ids[0]?.includes(`.${first}-`)).toBe(true);
		expect(ids[1]?.includes(`.${second}-`)).toBe(true);
		expect(await openPulls(h)).toEqual([]);
	});

	test("a body edit after a new approval is stale again although the digest repeats", async () => {
		const h = await shipReady();
		const d1 = await h.world.bodyOf(h.n);
		const d2 = d1.replace("Counter.", "Sliding counter.");
		await h.world.editBodyBehindBack(h.n, d2);
		await h.call("change_ship");
		await h.world.editBodyBehindBack(h.n, d1);
		await approveShip(h, "a2");
		await h.world.editBodyBehindBack(h.n, d2);
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(await ofKind(h, "stale")).toHaveLength(2);
		expect(textOf(await h.call("spec_next"))).toContain("Ready for the ship gate");
	});

	test("the gate digest changed: stale refusal", async () => {
		const h = await shipReady();
		const body = (await h.world.bodyOf(h.n)).replace("Counter.", "Sliding counter.");
		await h.world.editBodyBehindBack(h.n, body);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		await expectNothingShipped(h, before);
		expect((await ofKind(h, "stale")).map((m) => m.id)).toEqual([expect.stringMatching(new RegExp(`^stale\\.ship\\.[^.]+\\.digest\\.${gateDigest(body)}$`))]);
	});

	// Task 11 (design D9c) makes ship freshness read a prose ship gate (the `gate-result` `at`, the projected request digest,
	// the gate comment on its surface); until then `change_ship` refuses it as missing. Task 11 turns `test.fails` back into `test`.
	test("Forge approval then ship", async () => {
		const h = await shipReady({ noShipGate: true, config: FORGE_CHAIN });
		const asked = await h.call("spec_gate", { target: "ship", briefing: BRIEFING });
		expect(asked.isError, textOf(asked)).toBeFalsy();
		await approveGateByReaction(h, "ship", { poll: false });
		const out = await h.call("change_ship");
		expect(textOf(out)).not.toContain("the ship gate's comment or request record is missing"); // Task 11 removes this refusal
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await openPulls(h)).toHaveLength(1);
	});

	// Task 11 (design D9c): see "Forge approval then ship".
	test("in-session approval then ship", async () => {
		const ui: FakeUI = { hasUI: true, select: async (title, options) => (title === "Add notes?" ? "No notes" : pickByLabel(options, "approve")) };
		const h = await shipReady({ noShipGate: true, ui });
		const asked = await h.call("spec_gate", { target: "ship", briefing: BRIEFING });
		expect(asked.isError, textOf(asked)).toBeFalsy();
		const out = await h.call("change_ship");
		expect(textOf(out)).not.toContain("the ship gate's comment or request record is missing"); // Task 11 removes this refusal
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await openPulls(h)).toHaveLength(1);
	});

	test("Clean merge after the ship gate", async () => {
		const h = await shipReady();
		const branch = branchOf(h);
		h.git("switch", "-q", "main");
		await writeIn(h.root, "src/other.ts", "o\n");
		commitAll(h.root, "other change");
		h.git("push", "-q", "origin", "main");
		h.git("switch", "-q", branch);
		h.git("merge", "-q", "--no-edit", "main");
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await openPulls(h)).toHaveLength(1);
	});

	test("Ship gate not approved", async () => {
		const h = await shipReady({ noShipGate: true });
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("ship gate");
		await expectNothingShipped(h, before);
		expect(await ofKind(h, "stale")).toEqual([]);
	});

	test("Child ships", async () => {
		const h = await shipReady();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const t = h.pi.tools.get("change_ship");
		const out = (await t?.execute("c", {}, undefined, undefined, asChild(h.ctx))) as { isError: boolean; content: { text: string }[] };
		expect(out.isError).toBe(true);
		expect(out.content[0]?.text).toContain("child session");
		await expectNothingShipped(h, before);
	});

	test("a change without its Branch line refuses naming the Branch line", async () => {
		const h = await shipReady();
		const body = (await h.world.bodyOf(h.n)).replace(/^Branch: .*\n/m, "");
		await h.world.editBodyBehindBack(h.n, body);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("Branch");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(await openPulls(h)).toEqual([]);
	});

	test("a dirty tree refuses", async () => {
		const h = await shipReady();
		await writeIn(h.root, "src/limit.ts", "dirty\n");
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("clean");
		await expectNothingShipped(h, before);
	});

	test("a closing reference in a commit message refuses naming the commit", async () => {
		const h = await shipReady({ noShipGate: true });
		await writeIn(h.root, "src/limit.ts", "export const cap = 50;\n");
		commitAll(h.root, `lower cap\n\nFixes #${h.n}`);
		const head = h.git("rev-parse", "HEAD");
		await h.world.postComment(h.n, BOT_LOGIN, gateComment("review", "self-2", head));
		await approveShip(h, "a1", head);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(head.slice(0, 7));
		expect(textOf(out)).toContain(`Fixes #${h.n}`);
		expect(textOf(out)).toContain("reword");
		await expectNothingShipped(h, before);
	});

	test("Foreign pull request on the PR line", async () => {
		const h = await shipReady();
		const pr = await h.world.seedPullRequest({ head: branchOf(h), body: `Refs #${h.n}` });
		await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace("Depends: —", `Depends: —\nPR: #${pr}`));
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(`#${pr}`);
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
	});

	test("two concurrent calls open one pull request", async () => {
		const h = await shipReady();
		const outs = await Promise.all([h.call("change_ship"), h.call("change_ship")]);
		expect(outs.filter((o) => !o.isError)).toHaveLength(1);
		expect(await openPulls(h)).toHaveLength(1);
		expect(await ofKind(h, "ship")).toHaveLength(1);
		expect(pushed(h)).toBe(true);
	});
});

describe("change_ship ledger sync", () => {
	/** Appends one ledger entry so the change has a local ledger ref to push. */
	async function withLedger(h: ToolHarness): Promise<void> {
		await h.session.ledger.append(h.n, { kind: "decision", id: "D1", data: { answer: "x" } });
		await h.settle();
	}

	test("a second sync that fails at the publish names its cause and pushes nothing", async () => {
		const h = await shipReady();
		let syncs = 0;
		// The first sync settles the ledger; the second one (right before the branch push) fails with a named reason.
		const ledger = h.session.ledger;
		const failing = { ...ledger, sync: async (n: number) => (++syncs === 2 ? { status: "pending" as const, reason: "origin unreachable" } : ledger.sync(n)) };
		Object.defineProperty(h.session, "ledger", { value: failing });
		const before = originRefs(h.origin).split("\n").filter((r) => r.includes("refs/heads/livespec"));
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("the ledger could not be pushed: origin unreachable");
		expect(textOf(out)).not.toContain("the ledger changed");
		expect(originRefs(h.origin).split("\n").filter((r) => r.includes("refs/heads/livespec"))).toEqual(before);
	});

	test("Ledger not pushed", async () => {
		const h = await shipReady();
		await withLedger(h);
		// A pre-receive hook rejects every ref update under refs/livespec/, so the ledger push is refused.
		writeFileSync(join(h.origin, "hooks", "pre-receive"), "#!/bin/sh\nwhile read old new ref; do case \"$ref\" in refs/livespec/*) echo rejected >&2; exit 1;; esac; done\n", { mode: 0o755 });
		// An entry appended after the hook is not on origin, so the ship-time sync has to push it and is refused.
		await h.session.ledger.append(h.n, { kind: "decision", id: "D2", data: { answer: "y" } });
		await h.settle();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("the ledger could not be pushed");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect(await openPulls(h)).toEqual([]);
		expect(parseChange(await h.world.bodyOf(h.n)).header.pr).toBeUndefined();
	});

	test("ship pushes the ledger before the branch", async () => {
		const h = await shipReady();
		await withLedger(h);
		// Origin has no ledger yet, so the ship-time sync is the one that pushes it.
		execFileSync("git", ["update-ref", "-d", `refs/livespec/${h.n}`], { cwd: h.origin });
		h.git("update-ref", "-d", `refs/livespec-origin/${h.n}`);
		h.gitCalls.length = 0;
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		const pushes = h.gitCalls.filter((args) => args[0] === "push");
		const ledgerAt = pushes.findIndex((args) => args.some((s) => /:refs\/livespec\/\d+$/.test(s)));
		const branchAt = pushes.findIndex((args) => args.includes(`${h.git("rev-parse", "HEAD")}:refs/heads/${h.git("branch", "--show-current")}`));
		expect(ledgerAt).toBeGreaterThanOrEqual(0);
		expect(branchAt).toBeGreaterThan(ledgerAt);
	});
});

describe("change_ship promotes a draft", () => {
	const REVIEWERS = `${FORGE_CHAIN}ship: { reviewers: [alice, bob, ${BOT_LOGIN}] }\n`;

	/** A change in `build` whose draft is open (via change_push), then moved to `ship` with the gates at HEAD. */
	async function drafted(o: Opts = {}): Promise<{ h: ToolHarness; pr: number }> {
		const h = await shipReady({ phase: "build", noShipGate: true, config: REVIEWERS, body: (b) => b.replace("- [x] done", "- [ ] done"), ...o });
		expect((await h.call("change_push")).isError).toBeFalsy();
		const [draft] = await openPulls(h);
		if (draft === undefined || !draft.draft) throw new Error("no draft");
		await h.world.forge.addLabels(h.n, ["livespec:phase/ship"]);
		await h.world.forge.removeLabels(h.n, ["livespec:phase/build"]);
		await approveShip(h, "a1");
		return { h, pr: draft.number };
	}

	test("Draft promoted", async () => {
		const { h, pr } = await drafted();
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		const pulls = await openPulls(h);
		expect(pulls).toHaveLength(1);
		expect(pulls[0]).toMatchObject({ number: pr, draft: false });
		expect((await h.world.reviewersOf(pr)).sort()).toEqual(["alice", "bob"]);
		expect((await ofKind(h, "ship")).map((m) => m.id)).toEqual([`ship.${pr}.${h.git("rev-parse", "HEAD")}`]);
	});

	test("Retry after a partial promotion", async () => {
		let failing = true;
		const { h, pr } = await drafted({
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
						if (prop === "markReady" && !failing) {
							return async () => {
								throw new Error("markReady must not be called again");
							};
						}
						return Reflect.get(target, prop, receiver);
					},
				}),
		});
		expect((await h.call("change_ship")).isError).toBe(true);
		expect((await openPulls(h))[0]?.draft).toBe(false);
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await openPulls(h)).toHaveLength(1);
		expect((await ofKind(h, "ship")).map((m) => m.id)).toEqual([`ship.${pr}.${h.git("rev-parse", "HEAD")}`]);
	});

	test("Self review not requested", async () => {
		const { h, pr } = await drafted({ config: `${FORGE_CHAIN}ship: { reviewers: [${BOT_LOGIN}] }\n` });
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await h.world.reviewersOf(pr)).toEqual([]);
	});

	test("a failed reviewer request is reported and does not fail the ship", async () => {
		const { h, pr } = await drafted({
			forge: (world) =>
				new Proxy(world.forge, {
					get(target, prop, receiver) {
						if (prop === "requestReviewers") return async () => { throw new Error("no such user"); };
						return Reflect.get(target, prop, receiver);
					},
				}),
		});
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(textOf(out)).toContain("no such user");
		expect((await openPulls(h))[0]).toMatchObject({ number: pr, draft: false });
		expect(await ofKind(h, "ship")).toHaveLength(1);
	});

	test("no PR line opens a ready pull request with the status comment", async () => {
		const h = await shipReady({ config: REVIEWERS });
		expect((await h.call("change_ship")).isError).toBeFalsy();
		const [pr] = await openPulls(h);
		expect(pr?.draft).toBe(false);
		expect((await h.world.forge.listComments(pr?.number ?? 0)).some((c) => c.body.includes("livespec:surface:status"))).toBe(true);
		expect((await h.world.reviewersOf(pr?.number ?? 0)).sort()).toEqual(["alice", "bob"]);
	});
});

describe("change_ship with a prose ship gate on the pull request", () => {
	/** A ship gate asked and approved by 👍 (with reply `reply`) on the change's own open draft pull request. */
	async function proseOnPull(reply: string): Promise<{ h: ToolHarness; pr: number; replyId: string }> {
		const h = await shipReady({ noShipGate: true, config: FORGE_CHAIN });
		const pr = await h.world.seedPullRequest({ head: branchOf(h), author: BOT_LOGIN, body: `Refs #${h.n}`, draft: true });
		await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace("Depends: —", `Depends: —\nPR: #${pr}`));
		h.git("push", "-q", "origin", `HEAD:refs/heads/${branchOf(h)}`);
		h.git("fetch", "-q", "origin");
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		const asked = await h.call("spec_gate", { target: "ship", briefing: BRIEFING });
		expect(asked.isError, textOf(asked)).toBeFalsy();
		const replyId = await approveGateByReaction(h, "ship", { reply });
		return { h, pr, replyId: replyId ?? "" };
	}

	test("a recorded reply and the gate comment on the pull request keep the approval fresh", async () => {
		const { h, pr, replyId } = await proseOnPull("looks good");
		expect(replyId).not.toBe("");
		const gate = await latestGateRequest(h, "ship");
		expect(gate.surface).toEqual({ kind: "pull", number: pr });
		const out = await h.call("change_ship");
		expect(textOf(out)).not.toContain("stale");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await ofKind(h, "stale")).toEqual([]);
	});

	test("a writer comment on the issue after the result refuses as stale with a stale comment listing ship", async () => {
		const { h } = await proseOnPull("looks good");
		await h.world.setPermission("bob", "write");
		await h.world.postComment(h.n, "bob", "wait, one more thing");
		await h.session.comments?.invalidate(h.n);
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("stale");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		const stale = await ofKind(h, "stale");
		expect(stale).toHaveLength(1);
		expect(stale[0]?.data).toMatchObject({ phases: ["ship"] });
	});
});
