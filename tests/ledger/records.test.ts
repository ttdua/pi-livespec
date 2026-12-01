import { afterEach, describe, expect, test } from "vitest";
import { defaultGitExec } from "../../src/engine/git-exec.ts";
import { createLedger } from "../../src/ledger/index.ts";
import type { LedgerEntry } from "../../src/ledger/entry.ts";
import { latestQuestions, latestUnitPlans, readOwnRecords, unitDoneState } from "../../src/ledger/records.ts";
import { makeRepo } from "../helpers/repo.ts";
import { cleanupDirs } from "../tools/helpers.ts";
import { MemoryWorld } from "../forge/memory-forge.ts";
import { BOT_LOGIN } from "../forge/world.ts";

afterEach(async () => {
	await cleanupDirs();
});

describe("readOwnRecords", () => {
	test("No ledger", async () => {
		const root = await makeRepo();
		const world = new MemoryWorld();
		const n = await world.seedIssue({ title: "per-ip-cap", body: "", labels: ["livespec"] });
		const read = await readOwnRecords(world.forge, createLedger(defaultGitExec, root), n, { login: BOT_LOGIN });
		expect(read.records.filter((r) => r.source === "ledger")).toEqual([]);
		expect(read.warnings).toEqual([]);
	});
});

const REQUEST = { id: "gate-ship.1", kind: "gate", subject: "gate:ship", mode: "blocking", head_sha: "h", snapshot: { target: "ship" }, summary: "s" };
const PENDING = "<!-- livespec:gate:ship.a1b2c3d -->\n## 🚦 Ship gate — waiting for you";
const SETTLED = "<!-- livespec:gate:ship.a1b2c3d -->\n## ✅ Ship gate — approved\nAnswered by alice via github";
const realWarnings = (w: string[]): string[] => w.filter((x) => !x.includes("not on origin yet"));
const result = (comment: string) => ({ request: "gate-ship.1", phase: "ship", outcome: "approved", notes: "", by: "alice", at: "t", adapter: "forge", head_sha: "h", waivers: [], comment });

/** An issue, an open pull request with an own gate comment (`body`), and `gate-request` + `gate-result` entries naming it. */
async function pullGate(body: string, o: { result?: boolean } = {}) {
	const root = await makeRepo();
	const world = new MemoryWorld();
	const n = await world.seedIssue({ title: "per-ip-cap", body: "", labels: ["livespec"] });
	const pull = await world.seedPullRequest({ head: "livespec/per-ip-cap" });
	const comment = await world.forge.createComment(pull, body);
	const ledger = createLedger(defaultGitExec, root);
	await ledger.append(n, { kind: "gate-request", id: "ship.gate-ship.1", data: { request: REQUEST, surface: { kind: "pull", number: pull }, comment: comment.id } });
	if (o.result !== false) await ledger.append(n, { kind: "gate-result", id: "ship.gate-ship.1", data: result(comment.id) });
	return { world, n, pull, ledger, comment };
}

describe("readOwnRecords gate projection", () => {
	test("settled PR ship gate stays valid", async () => {
		const g = await pullGate(SETTLED);
		const listed: number[] = [];
		const read = await readOwnRecords(g.world.forge, g.ledger, g.n, { login: BOT_LOGIN, surfaceComments: (p) => (listed.push(p), g.world.forge.listComments(p)) });
		expect(listed).toEqual([g.pull]);
		expect(read.gateComments).toMatchObject([{ id: g.comment.id, surface: { kind: "pull", number: g.pull }, state: "approved", target: "ship" }]);
		expect(read.records.map((r) => r.kind)).toEqual(["request", "gate"]);
		expect(realWarnings(read.warnings)).toEqual([]);
	});

	test("a pending PR gate comment is returned and its request is a request record", async () => {
		const g = await pullGate(PENDING, { result: false });
		const read = await readOwnRecords(g.world.forge, g.ledger, g.n, { login: BOT_LOGIN, surfaceComments: (p) => g.world.forge.listComments(p) });
		expect(read.gateComments.map((c) => c.state)).toEqual(["pending"]);
		expect(read.records.map((r) => r.kind)).toEqual(["request"]);
	});

	test("PR read failure is not superseded", async () => {
		const g = await pullGate(SETTLED);
		const read = await readOwnRecords(g.world.forge, g.ledger, g.n, { login: BOT_LOGIN, surfaceComments: async () => { throw new Error("boom"); } });
		expect(read.records.map((r) => r.kind)).toEqual(["request"]);
		expect(read.stale).toBe(true);
		expect(read.warnings.some((w) => w.includes(`#${g.pull}`))).toBe(true);
		expect(read.warnings.some((w) => w.includes("is missing"))).toBe(false);
	});

	test("without a surfaceComments reader the pull request is unknown, not superseded", async () => {
		const g = await pullGate(SETTLED);
		const read = await readOwnRecords(g.world.forge, g.ledger, g.n, { login: BOT_LOGIN });
		expect(read.records.map((r) => r.kind)).toEqual(["request"]);
		expect(realWarnings(read.warnings)).toEqual([]);
	});

	test("a deleted gate comment makes the result superseded with a warning", async () => {
		const g = await pullGate(SETTLED);
		const read = await readOwnRecords(g.world.forge, g.ledger, g.n, { login: BOT_LOGIN, surfaceComments: async () => [] });
		expect(read.records.find((r) => r.kind === "gate")?.data).toMatchObject({ superseded: true });
		expect(read.warnings).toContain(`gate comment ${g.comment.id} of ship is missing`);
	});

	test("a gate comment by another login is superseded with a warning", async () => {
		const g = await pullGate(SETTLED);
		const foreign = await g.world.postComment(g.pull, "someone-else", SETTLED);
		await g.ledger.append(g.n, { kind: "gate-result", id: "ship.gate-ship.2", data: { ...result(foreign), request: "gate-ship.2" } });
		await g.ledger.append(g.n, { kind: "gate-request", id: "ship.gate-ship.2", data: { request: { ...REQUEST, id: "gate-ship.2" }, surface: { kind: "pull", number: g.pull }, comment: foreign } });
		const read = await readOwnRecords(g.world.forge, g.ledger, g.n, { login: BOT_LOGIN, surfaceComments: (p) => g.world.forge.listComments(p) });
		expect(read.records.filter((r) => r.kind === "gate").map((r) => (r.data as { superseded?: boolean }).superseded)).toContain(true);
		expect(read.warnings).toContain(`gate comment ${foreign} of ship is missing`);
	});

	test("login is returned, and no pull request is read without a gate-request naming one", async () => {
		const root = await makeRepo();
		const world = new MemoryWorld();
		const n = await world.seedIssue({ title: "x", body: "", labels: ["livespec"] });
		const issueComment = await world.forge.createComment(n, PENDING);
		const ledger = createLedger(defaultGitExec, root);
		await ledger.append(n, { kind: "gate-request", id: "ship.gate-ship.1", data: { request: REQUEST, surface: { kind: "issue", number: n }, comment: issueComment.id } });
		const listed: number[] = [];
		const read = await readOwnRecords(world.forge, ledger, n, { login: BOT_LOGIN, surfaceComments: (p) => (listed.push(p), world.forge.listComments(p)) });
		expect(listed).toEqual([]);
		expect(read.login).toBe(BOT_LOGIN);
		expect(read.gateComments.map((c) => c.id)).toEqual([issueComment.id]);
	});
});

describe("unit and question records", () => {
	const at = (kind: LedgerEntry["kind"], id: string, data: unknown): LedgerEntry => ({ ref: `${id}~${String(Math.random()).slice(2, 10).padEnd(8, "0")}`, kind, id, seq: 1, at: "t", data });
	const plan = (id: string, title: string, extra: object = {}) => at("unit-plan", id, { unit: id, title, block: [], ...extra });

	test("latest unit-plan wins and dropped removes the unit", () => {
		const m = latestUnitPlans([plan("U1", "a"), plan("U2", "b"), plan("U2", "b2", { amends: "7" }), plan("U1", "a", { dropped: true })]);
		expect([...m.keys()]).toEqual(["U2"]);
		expect(m.get("U2")?.title).toBe("b2");
	});

	test("unit-done true then false reads not done", () => {
		const done = (v: boolean) => at("unit-done", "U1", { unit: "U1", done: v });
		expect(unitDoneState([done(true)]).get("U1")).toBe(true);
		expect(unitDoneState([done(true), done(false)]).get("U1")).toBe(false);
	});

	test("latest question-open wins", () => {
		const q = (cls: "blocking" | "non-blocking") => at("question-open", "Q2", { class: cls, text: "t" });
		expect(latestQuestions([q("blocking"), q("non-blocking")]).get("Q2")?.class).toBe("non-blocking");
	});
});
