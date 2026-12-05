import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { originRefs } from "./helpers.ts";
import { writeMarked } from "../../src/forge/markers.ts";
import { parseInitiative } from "../../src/core/initiative.ts";
import { setSession } from "../../src/hooks/session-store.ts";
import { asChild } from "../hooks/fake-pi.ts";
import type { MemoryWorld } from "../forge/memory-forge.ts";
import type { Forge } from "../../src/forge/types.ts";
import { BOT_LOGIN, OTHER_LOGIN } from "../forge/world.ts";
import { cleanupDirs, textOf, type ToolHarness } from "./helpers.ts";
import { FORGE_CHAIN, marked, shipReady } from "./ship-fixture.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

const initiativeBody = (n: number, others: string[] = []) =>
	["Goal: cap", "Capabilities: [rate-limit]", "", "## Changes", `- [ ] #${n} per-ip-cap — Depends: —`, ...others, ""].join("\n");

type Setup = { forge?: (world: MemoryWorld) => Forge; initiative?: boolean; others?: string[]; pr?: "open" | "merged" | "closed"; phase?: string; retain?: boolean };

async function closeReady(o: Setup = {}): Promise<ToolHarness & { tracking?: number }> {
	const ledger = o.retain === undefined ? "" : `ledger: { retain: ${o.retain} }\n`;
	const h = await shipReady({ config: `${FORGE_CHAIN}${ledger}`, noShipGate: true, ...(o.forge ? { forge: o.forge } : {}) });
	let tracking: number | undefined;
	if (o.initiative) {
		tracking = await h.world.seedIssue({ title: "initiative", body: initiativeBody(h.n, o.others), labels: [] });
		await h.world.editBodyBehindBack(h.n, `Initiative: #${tracking}\n${await h.world.bodyOf(h.n)}`);
	}
	const pr = await h.world.seedPullRequest({ head: "livespec/per-ip-cap", ...(o.pr === "merged" || o.pr === undefined ? { state: "closed" as const, merged: true } : o.pr === "closed" ? { state: "closed" as const } : {}) });
	await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace(/^Branch:/m, `PR: #${pr}\nBranch:`));
	await h.world.dropLabel("livespec:phase/ship");
	await h.world.forge.addLabels?.(h.n, [`livespec:phase/${o.phase ?? "close"}`]);
	await h.session.comments?.invalidate(h.n);
	await h.session.refresh();
	return tracking === undefined ? h : { ...h, tracking };
}

const emits = (h: ToolHarness) => (h.pi.api.events.emit as unknown as { mock: { calls: unknown[][] } }).mock.calls;
const summariesOf = async (h: ToolHarness, n: number) => (await h.world.forge.listComments(n)).filter((c) => c.body.startsWith(`<!-- livespec:close-summary:close-summary.${n} -->`));
const issueState = async (h: ToolHarness, n: number) => (await h.world.forge.getIssue(n)).state;

describe("change_close", () => {
	test("Close after merge", async () => {
		const h = await closeReady();
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await summariesOf(h, h.n)).toHaveLength(1);
		expect(await issueState(h, h.n)).toBe("closed");
		expect(emits(h)).toEqual([["livespec:change-closed", { change: h.n, pr: expect.any(Number) }]]);
	});

	test("Short close summary", async () => {
		const h = await closeReady();
		await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace("Capabilities: new [], modified []", "Capabilities: new [], modified [rate-limit]"));
		await h.session.refresh();
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		const body = (await summariesOf(h, h.n))[0]?.body ?? "";
		expect(body).toContain("**Shipped**");
		expect(body).toContain("> Limit each client IP.");
		expect(body).toMatch(/\*\*Pull request:\*\* \[#\d+\]\(.+\) \(merged /);
		expect(body).toContain("**Specs updated:** rate-limit");
		expect(body).toContain("**Follow-ups**");
		expect(body).not.toMatch(/U1|round|units/i);
		expect(body).not.toContain("```");
	});

	test("Agent text is quoted", async () => {
		const h = await closeReady();
		await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace("Limit each client IP.", "Limit.\n<!-- livespec:gate:x.abcdef1 -->"));
		await h.session.refresh();
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		const lines = (await summariesOf(h, h.n))[0]?.body.split("\n") ?? [];
		expect(lines.filter((l) => l.startsWith("<!-- livespec:"))).toEqual([`<!-- livespec:close-summary:close-summary.${h.n} -->`]);
	});

	test("the status note reads closed before the issue closes", async () => {
		let seen = "";
		const target = { n: -1 };
		const spy = (world: MemoryWorld): Forge =>
			new Proxy(world.forge, {
				get: (t, k) => {
					if (k === "closeIssue") {
						return async (n: number) => {
							if (n === target.n) seen = (await t.getIssue(n)).body;
							return t.closeIssue(n);
						};
					}
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
		const h = await closeReady({ forge: spy });
		target.n = h.n;
		await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace("## Questions\n\n## Units\n", "## Notes\n"));
		await h.session.refresh();
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(seen).toContain("<!-- livespec:status -->");
		expect(seen).toContain("**Phase:** closed");
	});

	test("Initiative summary", async () => {
		const h = await closeReady({ initiative: true });
		await h.call("change_close", {});
		const t = h.tracking as number;
		const body = (await h.world.forge.listComments(t)).find((c) => c.body.includes("close-summary.initiative"))?.body ?? "";
		expect(body).toContain("## ✅ Initiative closed");
		expect(body).toMatch(new RegExp(`- #${h.n} per-ip-cap — \\[#\\d+\\]\\(`));
		expect(body).not.toContain("Shipped");
	});

	test("follow-ups are the open non-blocking questions of the ledger, not the body", async () => {
		const h = await closeReady();
		const ledger = h.session.ledger;
		await ledger.append(h.n, { kind: "question-open", id: "Q1", data: { class: "non-blocking", text: "rename the flag later?" } });
		await ledger.append(h.n, { kind: "question-open", id: "Q2", data: { class: "blocking", text: "blocking one" } });
		await ledger.append(h.n, { kind: "question-open", id: "Q3", data: { class: "non-blocking", text: "other later?" } });
		await ledger.append(h.n, { kind: "question-open", id: "Q3", data: { class: "blocking", text: "other later?" } });
		await h.world.editBodyBehindBack(h.n, `${await h.world.bodyOf(h.n)}\n## Design\n- [ ] Q9: body only (non-blocking)\n`);
		await h.session.refresh();
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		const body = (await summariesOf(h, h.n))[0]?.body ?? "";
		expect(body).toContain("Q1: rename the flag later?");
		expect(body).not.toContain("blocking one");
		expect(body).not.toContain("other later?");
		expect(body).not.toContain("body only");
	});

	test("a closing keyword in an initiative change name does not survive in the initiative summary", async () => {
		const h = await closeReady({ initiative: true, others: ["- [x] #99 fixes:#123 — Depends: —"] });
		await h.call("change_close", {});
		const body = (await h.world.forge.listComments(h.tracking as number)).find((c) => c.body.includes("close-summary.initiative"))?.body ?? "";
		expect(body).toContain("#99");
		expect(body).not.toMatch(/fixes\s*:?\s*#123/i);
		expect(body).toContain("Refs #123");
	});

	test("Not merged", async () => {
		const h = await closeReady({ pr: "open" });
		const out = await h.call("change_close", {});
		expect(out.isError).toBe(true);
		expect(await issueState(h, h.n)).toBe("open");
		expect(await summariesOf(h, h.n)).toEqual([]);
		expect(emits(h)).toEqual([]);
	});

	test("Last change of an initiative", async () => {
		const h = await closeReady({ initiative: true });
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		const t = h.tracking as number;
		expect(parseInitiative(await h.world.bodyOf(t)).changes[0]?.checked).toBe(true);
		expect(await issueState(h, t)).toBe("closed");
		const ids = (await h.world.forge.listComments(t)).map((c) => c.body).join("\n");
		expect(ids).toContain("close-summary.initiative");
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed", "livespec:initiative-closed"]);
		expect(emits(h)[0]?.[1]).toMatchObject({ initiative: t });
		expect(emits(h)[1]?.[1]).toEqual({ initiative: t, changes: [h.n] });
	});

	test("an initiative with another open entry stays open", async () => {
		const h = await closeReady({ initiative: true, others: ["- [ ] #99 other — Depends: —"] });
		await h.call("change_close", {});
		const t = h.tracking as number;
		expect(await issueState(h, t)).toBe("open");
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed"]);
		expect(await h.world.bodyOf(t)).toContain("**Changes:** 1 of 2 changes done");
	});

	test("Retry after a partial close", async () => {
		let failures = 1;
		const flaky = (world: MemoryWorld): Forge => {
			const f = world.forge;
			return new Proxy(f, {
				get: (t, k) => {
					if (k === "closeIssue") {
						return async (n: number) => {
							if (n === (flakyTarget as { n: number }).n && failures-- > 0) throw new Error("boom");
							return t.closeIssue(n);
						};
					}
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
		};
		const flakyTarget = { n: -1 };
		const h = await closeReady({ initiative: true, others: ["- [ ] #99 other — Depends: —"], forge: flaky });
		flakyTarget.n = h.n;
		const first = await h.call("change_close", {});
		expect(first.isError).toBe(true);
		expect(await issueState(h, h.n)).toBe("open");
		expect(emits(h)).toEqual([]);
		const t = h.tracking as number;
		expect(parseInitiative(await h.world.bodyOf(t)).changes[0]?.checked).toBe(true);
		const bodyAfterFirst = await h.world.bodyOf(t);
		const second = await h.call("change_close", {});
		expect(second.isError, textOf(second)).toBeFalsy();
		expect(await summariesOf(h, h.n)).toHaveLength(1);
		expect(await h.world.bodyOf(t)).toBe(bodyAfterFirst);
		expect(await issueState(h, h.n)).toBe("closed");
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed"]);
	});

	test("an initiative note that conflicts twice does not stop the close; it is reported and a rerun stays idempotent", async () => {
		const target = { n: -1, conflict: true };
		const conflicting = (world: MemoryWorld): Forge =>
			new Proxy(world.forge, {
				get: (t, k) => {
					if (k === "updateIssueBody") {
						return async (n: number, body: string, version: Parameters<Forge["updateIssueBody"]>[2]) =>
							target.conflict && n !== target.n && body.includes("<!-- livespec:status -->") ? { status: "conflict" as const, current: version, changed: ["body"] } : t.updateIssueBody(n, body, version);
					}
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
		const h = await closeReady({ initiative: true, forge: conflicting });
		target.n = h.n;
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(textOf(out)).toContain("changed twice while its status note was written");
		expect(await issueState(h, h.n)).toBe("closed");
		expect(await issueState(h, h.tracking as number)).toBe("closed");
		expect(parseInitiative(await h.world.bodyOf(h.tracking as number)).changes.every((c) => c.checked)).toBe(true);
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed", "livespec:initiative-closed"]);
		target.conflict = false;
		const again = await h.call("change_close", {});
		expect((await h.world.forge.listComments(h.tracking as number)).filter((c) => c.body.includes("close-summary.initiative"))).toHaveLength(1);
		expect(again.isError).toBeTruthy();
	});

	test("a closeIssue that stores the close but throws still emits the close events", async () => {
		const target = { n: -1 };
		const timeout = (world: MemoryWorld): Forge =>
			new Proxy(world.forge, {
				get: (t, k) => {
					if (k === "closeIssue") {
						return async (n: number) => {
							await t.closeIssue(n);
							if (n === target.n) throw new Error("timeout");
						};
					}
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
		const h = await closeReady({ forge: timeout });
		target.n = h.n;
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await issueState(h, h.n)).toBe("closed");
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed"]);
	});

	test("a closeIssue that throws and leaves the issue open still fails", async () => {
		const target = { n: -1 };
		const broken = (world: MemoryWorld): Forge =>
			new Proxy(world.forge, {
				get: (t, k) => {
					if (k === "closeIssue") {
						return async (n: number) => {
							if (n === target.n) throw new Error("boom");
							return t.closeIssue(n);
						};
					}
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
		const h = await closeReady({ forge: broken });
		target.n = h.n;
		const out = await h.call("change_close", {});
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("boom");
		expect(emits(h)).toEqual([]);
	});

	test("a foreign close-summary.initiative does not count; the own one is posted", async () => {
		const h = await closeReady({ initiative: true });
		const t = h.tracking as number;
		await h.world.postComment(t, OTHER_LOGIN, writeMarked("close-summary", "close-summary.initiative", { pr: 1 }));
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		const own = (await h.world.forge.listComments(t)).filter((c) => c.author === BOT_LOGIN && c.body.includes("close-summary.initiative"));
		expect(own).toHaveLength(1);
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed", "livespec:initiative-closed"]);
	});

	test("an initiative that does not list the change refuses with both numbers", async () => {
		const h = await closeReady({ initiative: true });
		const t = h.tracking as number;
		await h.world.editBodyBehindBack(t, (await h.world.bodyOf(t)).replace(`#${h.n} per`, "#98 per"));
		const out = await h.call("change_close", {});
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("refused");
		expect(textOf(out)).toContain("Nothing was written");
		expect(await summariesOf(h, h.n)).toEqual([]);
		expect(textOf(out)).toContain(`initiative #${t}`);
		expect(textOf(out)).toContain(`#${h.n}`);
		expect(await issueState(h, h.n)).toBe("open");
		expect(emits(h)).toEqual([]);
	});

	test("a throwing event listener still reports success and the close", async () => {
		const h = await closeReady();
		(h.pi.api.events.emit as unknown as { mockImplementationOnce: (f: () => void) => void }).mockImplementationOnce(() => {
			throw new Error("listener broke");
		});
		const out = await h.call("change_close", {});
		expect(out.isError).toBeFalsy();
		expect(textOf(out)).toContain("listener broke");
		expect(await issueState(h, h.n)).toBe("closed");
	});

	test("a refresh failure after the close still emitted the events", async () => {
		const h = await closeReady();
		const real = h.session.refresh.bind(h.session);
		h.session.refresh = async () => {
			if ((await h.world.forge.getIssue(h.n)).state === "closed") throw new Error("refresh broke");
			return real();
		};
		const out = await h.call("change_close", {});
		expect(out.isError).toBeFalsy();
		expect(textOf(out)).toContain("refresh broke");
		expect(await issueState(h, h.n)).toBe("closed");
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed"]);
	});

	test("Retry after the initiative closed", async () => {
		const h = await closeReady({ initiative: true });
		const t = h.tracking as number;
		await h.world.editBodyBehindBack(t, (await h.world.bodyOf(t)).replace(`- [ ] #${h.n}`, `- [x] #${h.n}`));
		await h.world.postComment(t, BOT_LOGIN, (await import("../../src/forge/markers.ts")).writeMarked("close-summary", "close-summary.initiative", { pr: 1 }));
		await h.world.forge.closeIssue(t);
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await issueState(h, h.n)).toBe("closed");
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed", "livespec:initiative-closed"]);
		expect((await h.world.forge.listComments(t)).filter((c) => c.body.includes("close-summary.initiative"))).toHaveLength(1);
	});

	test("Abandon", async () => {
		const h = await closeReady({ initiative: true, pr: "closed", phase: "ship" });
		const out = await h.call("change_close", { abandon: "superseded by #50" });
		expect(out.isError, textOf(out)).toBeFalsy();
		expect((await summariesOf(h, h.n))[0]?.body).toContain("> superseded by #50");
		expect(parseInitiative(await h.world.bodyOf(h.tracking as number)).changes[0]?.checked).toBe(false);
		expect(await issueState(h, h.n)).toBe("closed");
		expect(emits(h)).toEqual([["livespec:change-closed", { change: h.n, pr: expect.any(Number), initiative: h.tracking, abandoned: true }]]);
	});

	test("an empty abandon reason refuses", async () => {
		const h = await closeReady({ pr: "closed", phase: "ship" });
		const out = await h.call("change_close", { abandon: "  " });
		expect(out.isError).toBe(true);
		expect(await issueState(h, h.n)).toBe("open");
		expect((await marked(h)).some((m) => m.kind === "close-summary")).toBe(false);
	});

	test("abandon with an open pull request refuses", async () => {
		const h = await closeReady({ pr: "open", phase: "ship" });
		const out = await h.call("change_close", { abandon: "no" });
		expect(out.isError).toBe(true);
		expect(await issueState(h, h.n)).toBe("open");
	});

	/** A started change in build with no `PR` line; with `choice`, an approved `new-dependency` result choosing it. */
	async function noPr(choice?: { id: string; action: string }, forge?: (world: MemoryWorld) => Forge): Promise<ToolHarness> {
		const h = await shipReady({ config: FORGE_CHAIN, noShipGate: true, ...(forge ? { forge } : {}) });
		await h.world.dropLabel("livespec:phase/ship");
		await h.world.forge.addLabels?.(h.n, ["livespec:phase/build"]);
		if (choice) {
			const drafts = { unit: "U1", evidence: "e", a: { name: "token-store", proposal: "p", depends: [] }, b: { units: ["U4"], summary: "s" }, c: { summary: "s", follow_up: { name: "f", proposal: "p" } }, d: { action: choice.action, reason: "wrong direction" } };
			await h.world.postComment(h.n, BOT_LOGIN, writeMarked("request", "gate-new-dependency.r1", { subject: "gate:new-dependency", kind: "gate", mode: "blocking", snapshot: { target: "new-dependency", failingWaivable: [], drafts } }));
			await h.world.postComment(h.n, BOT_LOGIN, writeMarked("gate", "new-dependency.gate-new-dependency.r1", { request: "gate-new-dependency.r1", gate: "new-dependency", outcome: "approved", choice: choice.id, notes: "", by: "alice", at: "t", adapter: "forge", head_sha: "h", waivers: [] }));
		}
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		return h;
	}

	test("Drop after a discovered dependency", async () => {
		const h = await noPr({ id: "D", action: "drop" });
		const out = await h.call("change_close", { abandon: "wrong direction" });
		expect(out.isError, textOf(out)).toBeFalsy();
		const summary = (await summariesOf(h, h.n))[0]?.body ?? "";
		expect(summary).toContain("> wrong direction");
		expect(summary).toContain("**Pull request:** — (merged —)");
		expect(await issueState(h, h.n)).toBe("closed");
		expect(emits(h)).toEqual([["livespec:change-closed", { change: h.n, abandoned: true }]]);
	});

	/** A change with `PR: #n` naming an open pull request (draft unless `ready`), after an approved D/drop. */
	async function dropWithPr(o: { ready?: boolean; author?: string; forge?: (world: MemoryWorld) => Forge } = {}): Promise<{ h: ToolHarness; pr: number }> {
		const h = await noPr({ id: "D", action: "drop" }, o.forge);
		const pr = o.author === undefined
			? (await h.world.forge.createPullRequest({ head: "livespec/per-ip-cap", base: "main", title: "t", body: `Refs #${h.n}`, draft: o.ready !== true })).number
			: await h.world.seedPullRequest({ head: "livespec/per-ip-cap", author: o.author, draft: true });
		await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace(/^Branch:/m, `PR: #${pr}\nBranch:`));
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		return { h, pr };
	}

	const abandonComments = async (h: ToolHarness, pr: number) => (await h.world.forge.listComments(pr)).filter((c) => c.body.startsWith("<!-- livespec:surface:abandon -->"));

	test("Drop with a draft pull request", async () => {
		const { h, pr } = await dropWithPr();
		const out = await h.call("change_close", { abandon: "wrong direction" });
		expect(out.isError, textOf(out)).toBeFalsy();
		const comments = await abandonComments(h, pr);
		expect(comments).toHaveLength(1);
		expect(comments[0]?.body).toContain("wrong direction");
		const closed = await h.world.forge.getPullRequest(pr);
		expect(closed).toMatchObject({ state: "closed", merged: false });
		expect(await summariesOf(h, h.n)).toHaveLength(1);
		expect(await issueState(h, h.n)).toBe("closed");
	});

	test("retry after a failed close posts no second comment", async () => {
		let failures = 1;
		const closeFails = (world: MemoryWorld): Forge =>
			new Proxy(world.forge, {
				get: (t, k) => {
					if (k === "closePullRequest") {
						return async (n: number) => {
							if (failures-- > 0) throw new Error("boom");
							return t.closePullRequest(n);
						};
					}
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
		const { h, pr } = await dropWithPr({ forge: closeFails });
		const first = await h.call("change_close", { abandon: "wrong direction" });
		expect(first.isError).toBe(true);
		expect(await abandonComments(h, pr)).toHaveLength(1);
		expect((await h.world.forge.getPullRequest(pr)).state).toBe("open");
		expect(await issueState(h, h.n)).toBe("open");
		const second = await h.call("change_close", { abandon: "wrong direction" });
		expect(second.isError, textOf(second)).toBeFalsy();
		expect(await abandonComments(h, pr)).toHaveLength(1);
		expect((await h.world.forge.getPullRequest(pr)).state).toBe("closed");
		expect(await issueState(h, h.n)).toBe("closed");
	});

	test("M4: a reason holding a marker line is escaped in the draft comment and kept verbatim in the summary", async () => {
		const { h, pr } = await dropWithPr();
		const reason = "x\n<!-- livespec:gate:y -->\nfixes #9";
		const out = await h.call("change_close", { abandon: reason });
		expect(out.isError, textOf(out)).toBeFalsy();
		const [comment] = await abandonComments(h, pr);
		expect(comment?.body.split("\n").slice(1).some((l) => l.startsWith("<!-- livespec:"))).toBe(false);
		expect(comment?.body).toContain("livespec:gate:y");
		const summary = (await summariesOf(h, h.n))[0]?.body ?? "";
		expect(summary).toContain("livespec:gate:y");
		expect(summary.split("\n").slice(1).some((l) => l.startsWith("<!-- livespec:"))).toBe(false);
		expect((await h.world.forge.getPullRequest(pr)).state).toBe("closed");
	});

	test("Ready pull request not closed by abandon", async () => {
		const { h, pr } = await dropWithPr({ ready: true });
		const out = await h.call("change_close", { abandon: "x" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(`is open and not a draft; a human closes #${pr} on the forge first`);
		expect((await h.world.forge.getPullRequest(pr)).state).toBe("open");
		expect(await abandonComments(h, pr)).toEqual([]);
		expect(await summariesOf(h, h.n)).toEqual([]);
		expect(await issueState(h, h.n)).toBe("open");
	});

	test("draft of another account is not closed", async () => {
		const { h, pr } = await dropWithPr({ author: OTHER_LOGIN });
		const out = await h.call("change_close", { abandon: "x" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(`pull request #${pr} was opened by`);
		expect((await h.world.forge.getPullRequest(pr)).state).toBe("open");
		expect(await abandonComments(h, pr)).toEqual([]);
	});

	test("Abandon refused without a pull request or drop", async () => {
		for (const choice of [undefined, { id: "D", action: "shape" }, { id: "A", action: "drop" }]) {
			const h = await noPr(choice);
			const out = await h.call("change_close", { abandon: "x" });
			expect(out.isError).toBe(true);
			expect(await issueState(h, h.n)).toBe("open");
			expect(await summariesOf(h, h.n)).toEqual([]);
			expect(emits(h)).toEqual([]);
		}
	});

	test("without abandon a change with no PR line still refuses after D drop", async () => {
		const h = await noPr({ id: "D", action: "drop" });
		const out = await h.call("change_close", {});
		expect(out.isError).toBe(true);
		expect(await issueState(h, h.n)).toBe("open");
	});

	test("a child session refuses", async () => {
		const h = await closeReady();
		const t = h.pi.tools.get("change_close");
		const out = (await t?.execute("c", {}, undefined, undefined, asChild(h.ctx))) as { isError: boolean; content: { text: string }[] };
		expect(out.isError).toBe(true);
		expect(await issueState(h, h.n)).toBe("open");
		expect(emits(h)).toEqual([]);
	});
});

describe("change_close ledger retention", () => {
	/** Appends one ledger entry, so the change has a local ledger ref and origin has a copy of it. */
	async function withLedger(h: ToolHarness): Promise<void> {
		await h.session.ledger.append(h.n, { kind: "decision", id: "D1", data: { answer: "x" } });
		await h.settle();
		expect(await h.session.ledger.sync(h.n)).toEqual({ status: "synced" });
	}

	const localRef = (h: ToolHarness) => h.git("for-each-ref", "--format=%(refname)", `refs/livespec/${h.n}`);
	const originHasLedger = (h: ToolHarness) => originRefs(h.origin).includes(`refs/livespec/${h.n}`);

	test("Default keeps the ledger", async () => {
		const h = await closeReady();
		await withLedger(h);
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(localRef(h)).toBe(`refs/livespec/${h.n}`);
		expect(originHasLedger(h)).toBe(true);
	});

	test("Retain false deletes it", async () => {
		const h = await closeReady({ retain: false });
		await withLedger(h);
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await issueState(h, h.n)).toBe("closed");
		expect(localRef(h)).toBe("");
		expect(originHasLedger(h)).toBe(false);
		expect(textOf(out)).not.toContain("could not");
	});

	test("Remote delete fails", async () => {
		const h = await closeReady({ retain: false });
		await withLedger(h);
		// A pre-receive hook rejects the ledger delete, so the remote delete fails.
		writeFileSync(join(h.origin, "hooks", "pre-receive"), "#!/bin/sh\nwhile read old new ref; do case \"$ref\" in refs/livespec/*) echo rejected >&2; exit 1;; esac; done\n", { mode: 0o755 });
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(await issueState(h, h.n)).toBe("closed");
		expect(localRef(h)).toBe("");
		expect(originHasLedger(h)).toBe(true);
		expect(textOf(out)).toContain(`the ledger of #${h.n} was not deleted from origin`);
		expect(emits(h).map((c) => c[0])).toEqual(["livespec:change-closed"]);
	});

	test("retry with no local ref skips the step", async () => {
		const h = await closeReady({ retain: false });
		// A retry after an earlier close: the local ledger ref is already gone, so the step has nothing to delete.
		h.git("update-ref", "-d", `refs/livespec/${h.n}`);
		expect(localRef(h)).toBe("");
		const out = await h.call("change_close", {});
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(textOf(out)).not.toContain("was not deleted");
		expect(textOf(out)).not.toContain("the ledger");
	});
});
