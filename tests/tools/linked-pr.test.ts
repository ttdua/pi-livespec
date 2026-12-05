import { afterEach, describe, expect, test } from "vitest";
import { writeMarked } from "../../src/forge/markers.ts";
import type { Forge } from "../../src/forge/types.ts";
import { setSession } from "../../src/hooks/session-store.ts";
import { runChangePush } from "../../src/tools/change-push.ts";
import type { MemoryWorld } from "../forge/memory-forge.ts";
import { BOT_LOGIN, OTHER_LOGIN } from "../forge/world.ts";
import { cleanupDirs, originRefs, textOf, type ToolHarness } from "./helpers.ts";
import { approveShip, branchOf, shipReady } from "./ship-fixture.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

const SKIP = async () => ({ skipped: true as const });

/** A ship-phase change whose `PR` line names pull request `pr` (seeded with `o`), session refreshed. */
async function withPrLine(o: { head?: string; author?: string; base?: string; body?: string; draft?: boolean; forge?: (w: MemoryWorld) => Forge; phase?: string; noShipGate?: boolean }): Promise<{ h: ToolHarness; pr: number }> {
	const h = await shipReady({ ...(o.forge ? { forge: o.forge } : {}), ...(o.phase ? { phase: o.phase } : {}), noShipGate: true });
	const pr = await h.world.seedPullRequest({ head: o.head ?? branchOf(h), author: o.author ?? BOT_LOGIN, body: o.body ?? `Refs #${h.n}`, draft: o.draft ?? false, ...(o.base ? { base: o.base } : {}) });
	await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace("Depends: —", `Depends: —\nPR: #${pr}`));
	await h.session.comments?.invalidate(h.n);
	await h.session.refresh();
	if (o.noShipGate !== true) await approveShip(h, "a2");
	return { h, pr };
}

describe("C1 linked pull request", () => {
	test.each([
		["another branch", { head: "livespec/other" }, "livespec/other"],
		["another base", { base: "develop" }, "develop"],
		["another account", { author: OTHER_LOGIN }, OTHER_LOGIN],
		["no Refs", { body: "mine" }, "Refs #"],
	])("change_push refuses a PR line naming a pull request with %s", async (_n, o, needle) => {
		const { h, pr } = await withPrLine({ ...o, draft: true, phase: "build", noShipGate: true });
		await h.git("push", "-q", "origin", `HEAD:refs/heads/${branchOf(h)}`);
		await h.session.refresh();
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await runChangePush({}, { poll: SKIP });
		expect(out.isError).toBe(true);
		const text = out.content.map((c) => c.text).join("\n");
		expect(text).toContain(`#${pr}`);
		expect(text).toContain(needle);
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect((await h.world.forge.getPullRequest(pr)).body).not.toContain("**U1**");
		expect(await h.world.forge.listComments(pr)).toEqual([]);
	});

	test.each([
		["another branch", { head: "livespec/other" }],
		["another base", { base: "develop" }],
	])("change_ship refuses a draft with %s", async (_n, o) => {
		const { h, pr } = await withPrLine({ ...o, draft: true });
		const before = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(`#${pr}`);
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(before);
		expect((await h.world.forge.getPullRequest(pr)).draft).toBe(true);
	});

	test("abandon refuses when the draft was made ready between the reads", async () => {
		let hook: (() => Promise<void>) | undefined;
		const forgeOf = (w: MemoryWorld): Forge =>
			new Proxy(w.forge, {
				get: (t, k) => {
					if (k === "createComment") {
						return async (n: number, body: string) => {
							const c = await t.createComment(n, body);
							if (body.includes("surface:abandon")) await hook?.();
							return c;
						};
					}
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
		const { h, pr } = await dropDraft(forgeOf);
		hook = async () => {
			await h.world.forge.markReady(pr);
		};
		const out = await h.call("change_close", { abandon: "wrong direction" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("not a draft");
		expect((await h.world.forge.getPullRequest(pr)).state).toBe("open");
	});

	test("abandon refuses a draft of another branch", async () => {
		const { h, pr } = await dropDraft(undefined, { head: "livespec/other" });
		const out = await h.call("change_close", { abandon: "x" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("livespec/other");
		expect((await h.world.forge.getPullRequest(pr)).state).toBe("open");
		expect(await h.world.forge.listComments(pr)).toEqual([]);
	});
});

/** A build-phase change after an approved D/drop with `PR` naming an own open draft. */
async function dropDraft(forge?: (w: MemoryWorld) => Forge, o: { head?: string } = {}): Promise<{ h: ToolHarness; pr: number }> {
	const h = await shipReady({ config: "integrationBranch: main\ninteraction: { adapter: [forge] }\n", noShipGate: true, ...(forge ? { forge } : {}) });
	await h.world.dropLabel("livespec:phase/ship");
	await h.world.forge.addLabels?.(h.n, ["livespec:phase/build"]);
	const drafts = { unit: "U1", evidence: "e", a: { name: "x", proposal: "p", depends: [] }, b: { units: ["U4"], summary: "s" }, c: { summary: "s", follow_up: { name: "f", proposal: "p" } }, d: { action: "drop", reason: "wrong direction" } };
	await h.world.postComment(h.n, BOT_LOGIN, writeMarked("request", "gate-new-dependency.r1", { subject: "gate:new-dependency", kind: "gate", mode: "blocking", snapshot: { target: "new-dependency", failingWaivable: [], drafts } }));
	await h.world.postComment(h.n, BOT_LOGIN, writeMarked("gate", "new-dependency.gate-new-dependency.r1", { request: "gate-new-dependency.r1", gate: "new-dependency", outcome: "approved", choice: "D", notes: "", by: "alice", at: "t", adapter: "forge", head_sha: "h", waivers: [] }));
	const pr = (await h.world.forge.createPullRequest({ head: o.head ?? branchOf(h), base: "main", title: "t", body: `Refs #${h.n}`, draft: true })).number;
	await h.world.editBodyBehindBack(h.n, (await h.world.bodyOf(h.n)).replace(/^Branch:/m, `PR: #${pr}\nBranch:`));
	await h.session.comments?.invalidate(h.n);
	await h.session.refresh();
	return { h, pr };
}

describe("C2 change_ship polls feedback first", () => {
	/** An own draft on the branch (pushed), `PR` line written, ship gate approved at HEAD. */
	async function draftShipReady(forge?: (w: MemoryWorld) => Forge): Promise<{ h: ToolHarness; pr: number }> {
		const r = await withPrLine({ draft: true, noShipGate: true, ...(forge ? { forge } : {}) });
		r.h.git("push", "-q", "origin", `HEAD:refs/heads/${branchOf(r.h)}`);
		r.h.git("fetch", "-q", "origin");
		await r.h.session.refresh();
		await approveShip(r.h, "a2");
		return r;
	}

	test("a comment that arrived after the last push is ingested and the draft stays a draft", async () => {
		const { h, pr } = await draftShipReady();
		await h.world.setPermission("alice", "write");
		await h.world.postComment(pr, "alice", "please rename the cap");
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBe(true);
		expect(textOf(out)).toContain("feedback");
		expect((await h.world.forge.getPullRequest(pr)).draft).toBe(true);
	});

	test("a failing check that appeared after the last push is ingested and the draft stays a draft", async () => {
		const { h, pr } = await draftShipReady();
		await h.world.seedStatus(h.git("rev-parse", "HEAD"), { name: "ci/test", state: "failure" });
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBe(true);
		expect(textOf(out)).toContain("feedback");
		expect((await h.world.forge.getPullRequest(pr)).draft).toBe(true);
	});

	test("an unreadable commenter permission refuses and promotes nothing", async () => {
		const failing = (w: MemoryWorld): Forge =>
			new Proxy(w.forge, {
				get: (t, k) => {
					if (k === "getPermission") return async (login: string) => { if (login === "alice") throw new Error("permission api down"); return t.getPermission(login); };
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
		const { h, pr } = await draftShipReady(failing);
		await h.world.postComment(pr, "alice", "please rename the cap");
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("permission api down");
		expect((await h.world.forge.getPullRequest(pr)).draft).toBe(true);
	});
});

describe("I1 retry after the PR line was written", () => {
	test("a second change_ship does not refuse as stale and posts the ship record", async () => {
		let failing = true;
		const h = await shipReady({
			forge: (world) =>
				new Proxy(world.forge, {
					get(target, prop, receiver) {
						if (prop === "createComment") {
							return async (n: number, body: string) => {
								if (failing && body.includes("livespec:ship")) {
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
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(textOf(out)).not.toContain("stale");
	});
});

describe("I2 the pushed commit is the checked commit", () => {
	/** A forge whose `listPullRequests` runs `hook` once, as the first read after the checks. */
	const hooked = (hook: () => Promise<void>) => {
		let done = false;
		return (w: MemoryWorld): Forge =>
			new Proxy(w.forge, {
				get: (t, k) => {
					if (k === "listPullRequests") {
						return async (q: Parameters<Forge["listPullRequests"]>[0]) => {
							if (!done) {
								done = true;
								await hook();
							}
							return t.listPullRequests(q);
						};
					}
					const v = Reflect.get(t, k) as unknown;
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
	};

	test("change_ship refuses when HEAD moved after the checks, naming both commits", async () => {
		let late = (): void => undefined;
		const h = await shipReady({ forge: hooked(async () => late()) });
		late = () => h.git("commit", "-q", "--allow-empty", "-m", "late");
		const before = h.git("rev-parse", "HEAD");
		const refs = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain(before.slice(0, 7));
		expect(textOf(out)).toContain(h.git("rev-parse", "HEAD").slice(0, 7));
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(refs);
	});

	test("change_ship refuses when the ledger changed after the checks", async () => {
		let h: ToolHarness | undefined;
		h = await shipReady({ forge: hooked(async () => { await h?.session.ledger.append(h.n, { kind: "decision", id: "race.U1", data: { point: "race", subject: "U1", source: "rule", outcome: "x", reason: "r" } }); }) });
		const refs = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("ledger");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(refs);
	});

	test("change_push opening the draft refuses when HEAD moved after the checks", async () => {
		let late = (): void => undefined;
		const h = await shipReady({ phase: "build", noShipGate: true, forge: hooked(async () => late()) });
		late = () => h.git("commit", "-q", "--allow-empty", "-m", "late");
		const refs = originRefs(h.origin, { ignoreLedger: true });
		const out = await runChangePush({}, { poll: SKIP });
		expect(out.isError).toBe(true);
		expect(out.content[0]?.text).toContain("HEAD");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(refs);
	});
});

describe("I7 change_ship publish is resumable", () => {
	/** A forge whose `method` throws while `fail.on` is true. */
	function failing(method: string, state: { on: boolean }, when: (args: unknown[]) => boolean = () => true) {
		return (w: MemoryWorld): Forge =>
			new Proxy(w.forge, {
				get: (t, k) => {
					const v = Reflect.get(t, k) as unknown;
					if (k === method) {
						return async (...a: unknown[]) => {
							if (state.on && when(a)) throw new Error(`${method} failed`);
							return (v as (...x: unknown[]) => Promise<unknown>).apply(t, a);
						};
					}
					return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
				},
			});
	}
	const statusComments = async (h: ToolHarness, pr: number) => (await h.world.forge.listComments(pr)).filter((c) => c.body.includes("livespec:surface:status"));
	const retry = async (h: ToolHarness) => {
		await h.session.comments?.invalidate(h.n);
		await h.session.refresh();
		return h.call("change_ship");
	};

	test("a failed body write posts no ship record and keeps the pull request a draft; the retry finishes", async () => {
		const state = { on: true };
		const { h, pr } = await withPrLine({ draft: true, noShipGate: true, forge: failing("updatePullRequest", state) });
		h.git("push", "-q", "origin", `HEAD:refs/heads/${branchOf(h)}`);
		await approveShip(h, "a2");
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("body");
		expect((await h.world.forge.getPullRequest(pr)).draft).toBe(true);
		expect(await h.world.forge.listComments(h.n).then((c) => c.filter((x) => x.body.includes("livespec:ship")))).toEqual([]);
		state.on = false;
		const again = await retry(h);
		expect(again.isError, textOf(again)).toBeFalsy();
		expect(await h.world.forge.listPullRequests({ state: "open" })).toHaveLength(1);
		expect((await h.world.forge.getPullRequest(pr)).body).toContain("**U1**");
		expect((await h.world.forge.getPullRequest(pr)).draft).toBe(false);
		expect(await h.world.forge.listComments(h.n).then((c) => c.filter((x) => x.body.includes("livespec:ship")))).toHaveLength(1);
	});

	test("a failed ready write reports a failed status write in the tool result", async () => {
		const state = { on: true };
		const base = failing("markReady", state);
		const forge = (w: MemoryWorld): Forge => {
			const inner = base(w);
			return new Proxy(inner, {
				get: (t, k) => {
					const v = Reflect.get(t, k) as unknown;
					if (k !== "updateIssueBody") return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
					return async (n: number, body: string, version: Parameters<Forge["updateIssueBody"]>[2]) => (body.includes("<!-- livespec:status -->") && state.on ? { status: "conflict", current: version, changed: ["body"] } : inner.updateIssueBody(n, body, version));
				},
			});
		};
		const { h } = await withPrLine({ draft: true, noShipGate: true, forge });
		h.git("push", "-q", "origin", `HEAD:refs/heads/${branchOf(h)}`);
		await approveShip(h, "a2");
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("could not be made ready");
		expect(textOf(out)).toContain("Warning:");
		expect(textOf(out)).toContain("changed twice while its status note was written");
	});

	test("a failed ready write on a draft posts no ship record; the retry promotes", async () => {
		const state = { on: true };
		const { h, pr } = await withPrLine({ draft: true, noShipGate: true, forge: failing("markReady", state) });
		h.git("push", "-q", "origin", `HEAD:refs/heads/${branchOf(h)}`);
		await approveShip(h, "a2");
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect((await h.world.forge.getPullRequest(pr)).draft).toBe(true);
		expect(await h.world.forge.listComments(h.n).then((c) => c.filter((x) => x.body.includes("livespec:ship")))).toEqual([]);
		state.on = false;
		const again = await retry(h);
		expect(again.isError, textOf(again)).toBeFalsy();
		expect((await h.world.forge.getPullRequest(pr)).draft).toBe(false);
		expect(await h.world.forge.listComments(h.n).then((c) => c.filter((x) => x.body.includes("livespec:ship")))).toHaveLength(1);
	});

	test("the status comment is rendered after the ship record: it lists ready for review; a failed status write is reported and a retry of change_push writes it", async () => {
		const state = { on: true };
		const h = await shipReady({ forge: failing("createComment", state, ([, body]) => String(body).includes("surface:status")) });
		const out = await h.call("change_ship");
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(textOf(out)).toContain("status comment was not written");
		const [pr] = await h.world.forge.listPullRequests({ state: "open" });
		expect(await statusComments(h, pr?.number ?? 0)).toEqual([]);
		expect(await h.world.forge.listComments(h.n).then((c) => c.filter((x) => x.body.includes("livespec:ship")))).toHaveLength(1);
		state.on = false;
		const pushOut = await runChangePush({}, { poll: SKIP });
		expect(pushOut.isError, pushOut.content[0]?.text).toBeFalsy();
		const [status] = await statusComments(h, pr?.number ?? 0);
		expect(status?.body).toContain("ready for review at");
	});

	test("a successful change_ship leaves one status comment that lists ready for review", async () => {
		const h = await shipReady();
		expect((await h.call("change_ship")).isError).toBeFalsy();
		const [pr] = await h.world.forge.listPullRequests({ state: "open" });
		const found = await statusComments(h, pr?.number ?? 0);
		expect(found).toHaveLength(1);
		expect(found[0]?.body).toContain("ready for review at");
	});

	test("two status comments: only the oldest is edited", async () => {
		const h = await shipReady();
		expect((await h.call("change_ship")).isError).toBeFalsy();
		const [pr] = await h.world.forge.listPullRequests({ state: "open" });
		const n = pr?.number ?? 0;
		const twin = await h.world.forge.createComment(n, "<!-- livespec:surface:status -->\ntwin");
		const out = await runChangePush({}, { poll: SKIP });
		expect(out.isError, out.content[0]?.text).toBeFalsy();
		expect((await h.world.forge.listComments(n)).find((c) => c.id === twin.id)?.body).toContain("twin");
	});
});

describe("M2 partial success is reported", () => {
	test("a foreign pull request that appears after the push says the branch was pushed", async () => {
		let calls = 0;
		let world: MemoryWorld | undefined;
		const h = await shipReady({
			phase: "build",
			noShipGate: true,
			forge: (w) => {
				world = w;
				return new Proxy(w.forge, {
					get: (t, k) => {
						const v = Reflect.get(t, k) as unknown;
						if (k === "listPullRequests") {
							return async (q: Parameters<Forge["listPullRequests"]>[0]) => {
								// The pre-push check sees none; the open step right after the push sees a foreign one.
								if (++calls === 2) await w.seedPullRequest({ head: q.head ?? "", body: "mine" });
								return t.listPullRequests(q);
							};
						}
						return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
					},
				});
			},
		});
		expect(world).toBeDefined();
		const out = await runChangePush({}, { poll: SKIP });
		const text = out.content[0]?.text ?? "";
		expect(out.isError).toBe(true);
		expect(text).toContain("was pushed");
		expect(text).not.toContain("Nothing was pushed");
		expect(originRefs(h.origin, { ignoreLedger: true })).toContain(`refs/heads/${branchOf(h)}`);
	});
});

describe("M6 listing failure in the legacy change_ship path", () => {
	test("a failing listPullRequests is a refusal, not a throw, and pushes nothing", async () => {
		const h = await shipReady({
			forge: (w) =>
				new Proxy(w.forge, {
					get: (t, k) => {
						if (k === "listPullRequests") return async () => { throw new Error("forge down"); };
						const v = Reflect.get(t, k) as unknown;
						return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
					},
				}),
		});
		const refs = originRefs(h.origin, { ignoreLedger: true });
		const out = await h.call("change_ship");
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("forge down");
		expect(originRefs(h.origin, { ignoreLedger: true })).toBe(refs);
	});
});
