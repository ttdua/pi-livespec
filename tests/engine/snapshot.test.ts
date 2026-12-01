import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as readChangeModule from "../../src/core/read-change.ts";
import { parseChange, type Unit } from "../../src/core/change.ts";
import { unitDigest } from "../../src/core/digest.ts";
import { CommentsCache } from "../../src/engine/comments-cache.ts";
import { defaultGitExec } from "../../src/engine/git-exec.ts";
import { createGit } from "../../src/engine/git.ts";
import { createLedger, type Ledger } from "../../src/ledger/index.ts";
import { readChangeSnapshot, type SnapshotDeps } from "../../src/engine/snapshot.ts";
import { CachedForge } from "../../src/forge/cache.ts";
import { ForgeError } from "../../src/forge/errors.ts";
import { writeMarked } from "../../src/forge/markers.ts";
import type { Forge } from "../../src/forge/types.ts";
import { requestComment } from "../../src/interaction/requests.ts";
import { aggregateComment } from "../../src/review/records.ts";
import { FIXTURE_BODY } from "../helpers/change-state.ts";
import { FIXTURE_ENTRIES, fixtureBlock, NEW_BODY } from "../helpers/ledger-change.ts";
import { commitAll, makeRepo, writeIn } from "../helpers/repo.ts";
import { MemoryWorld } from "../forge/memory-forge.ts";
import { BOT_LOGIN, OTHER_LOGIN } from "../forge/world.ts";

const BUILD_LABELS = ["livespec", "livespec:phase/build"];

vi.mock("../../src/core/read-change.ts", async (original) => {
	const real = await original<typeof import("../../src/core/read-change.ts")>();
	return { ...real, readChange: vi.fn(real.readChange) };
});

let dir: string;
let world: MemoryWorld;
let root: string;
let base: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "ls-snapshot-"));
	world = new MemoryWorld();
	root = await makeRepo();
	await writeIn(root, "README.md", "x\n");
	commitAll(root);
	base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function deps(forge: Forge = world.forge, isReadOnly = () => false, ledger: Ledger = createLedger(defaultGitExec, root)): SnapshotDeps {
	return { forge, ledger, fetch: false, isReadOnly, git: createGit(root), comments: new CommentsCache({ dir: join(dir, "comments") }), caps: { iterations: 5, unitAttempts: 3 } };
}

/** Appends a ledger entry to change `n` of the test repo. */
const append = (n: number, kind: "unit-start" | "receipt" | "decision" | "counter", id: string, data: unknown) => createLedger(defaultGitExec, root).append(n, { kind, id, data });

/** The fixture names `PR: #41`, which these tests do not seed: its unreadable-pull-request warning is not under test. */
const withoutPrWarning = (warnings: string[]): string[] => warnings.filter((w) => !w.includes("pull request #41"));

const U2_BLOCK = "### U2 — Header parsing\nCovers: request-context/Requirement: Client IP\nDifficulty: low\nTags: []\nFiles: src/headers.ts\nDone means:\n- [hdr] the forwarded header is parsed\nScenarios:\n- [hdr] test/headers.test.ts › parses header\nDepends: U1\nVerify: `npm test -- headers`\n- [ ] pending\n\n";

function withBase(body: string, sha: string | undefined): string {
	return sha === undefined ? body.replace(/^Base: .*\n/m, "") : body.replace(/^Base: .*$/m, `Base: ${sha}`);
}

describe("readChangeSnapshot", () => {
	test("State from fixture issue", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: FIXTURE_BODY, labels: BUILD_LABELS });
		await writeIn(root, "dirty.txt", "y\n");
		const state = await readChangeSnapshot(deps(), n);
		expect(state.phase).toEqual({ kind: "ok", id: "build" });
		expect(state.change.units.map((u) => [u.id, u.done])).toEqual([
			["U1", true],
			["U3", false],
		]);
		expect(state.git.dirty).toBe(true);
		expect(state.issue).toMatchObject({ number: n, title: "per-ip-cap", labels: BUILD_LABELS });
		expect(state.sections).toEqual({ Capabilities: true, Proposal: true, Design: true, Units: true });
		expect(state.stale).toBe(false);
		expect(state.readOnly).toBe(false);
	});

	test("Stale state", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: FIXTURE_BODY, labels: BUILD_LABELS });
		await append(n, "counter", "custom_loop", { value: 2 });
		const forge = new CachedForge(world.forge, { cacheRoot: join(dir, "issues"), host: "h", owner: "o", repo: "r" });
		const d = deps(forge, () => forge.isReadOnly());
		await readChangeSnapshot(d, n);
		await world.makeUnreachable();
		const state = await readChangeSnapshot(d, n);
		expect(state.stale).toBe(true);
		expect(state.readOnly).toBe(true);
		expect(state.phase).toEqual({ kind: "ok", id: "build" });
		expect(state.change.units).toHaveLength(2);
	});

	test("offline with no known login reads no own comments and warns", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await world.postComment(n, BOT_LOGIN, writeMarked("skill-note", "build.x", { phase: "build", skill: "x", reason: "r" }));
		const warm = new CachedForge(world.forge, { cacheRoot: join(dir, "issues"), host: "h", owner: "o", repo: "r" });
		const comments = new CommentsCache({ dir: join(dir, "comments") });
		await readChangeSnapshot({ ...deps(warm), comments }, n);
		await world.makeUnreachable();
		// A new forge instance (new session) has never seen the login.
		const fresh = new CachedForge(world.forge, { cacheRoot: join(dir, "issues"), host: "h", owner: "o", repo: "r" });
		const state = await readChangeSnapshot({ ...deps(fresh, () => fresh.isReadOnly()), comments }, n);
		expect(state.stale).toBe(true);
		expect(state.skillNotes).toEqual([]);
		expect(withoutPrWarning(state.warnings)).toEqual([expect.stringContaining("login is unknown")]);
	});

	test("account switch then unreachable whoami does not reuse the previous login", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await world.postComment(n, BOT_LOGIN, writeMarked("skill-note", "build.x", { phase: "build", skill: "x", reason: "r" }));
		let whoamiFails = false;
		const forge = new Proxy(world.forge, {
			get(t, key, receiver) {
				if (key === "whoami" && whoamiFails) {
					return () => Promise.reject(new ForgeError({ code: "unreachable", operation: "whoami", message: "down" }));
				}
				const value = Reflect.get(t, key, receiver);
				return typeof value === "function" ? value.bind(t) : value;
			},
		});
		const d = deps(forge);
		expect((await readChangeSnapshot(d, n)).skillNotes).toEqual(["build.x"]);
		// The account switches; whoami can no longer confirm who is logged in.
		whoamiFails = true;
		const state = await readChangeSnapshot(d, n);
		expect(state.incomplete).toEqual([]);
		expect(state.stale).toBe(true);
		expect(withoutPrWarning(state.warnings)).toEqual([expect.stringContaining("login is unknown")]);
	});

	test("issue state is read from the forge", async () => {
		const open = await world.seedIssue({ body: FIXTURE_BODY, labels: BUILD_LABELS });
		const closed = await world.seedIssue({ body: FIXTURE_BODY, labels: BUILD_LABELS, state: "closed" });
		expect((await readChangeSnapshot(deps(), open)).issue.state).toBe("open");
		expect((await readChangeSnapshot(deps(), closed)).issue.state).toBe("closed");
	});

	test("Ambiguous phase", async () => {
		const labels = ["livespec", "livespec:phase/define", "livespec:phase/plan"];
		const n = await world.seedIssue({ title: "per-ip-cap", body: FIXTURE_BODY, labels });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.phase).toEqual({ kind: "ambiguous", ids: ["define", "plan"] });
	});

	test("missing phase label", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: FIXTURE_BODY, labels: ["livespec"] });
		expect((await readChangeSnapshot(deps(), n)).phase).toEqual({ kind: "missing" });
	});

	test("incomplete items come from the latest own incomplete comment", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await world.postComment(n, BOT_LOGIN, writeMarked("incomplete", "1", { items: ["a", "b"], at: "t", head_sha: base }));
		expect((await readChangeSnapshot(deps(), n)).incomplete).toEqual(["a", "b"]);
		await world.postComment(n, BOT_LOGIN, writeMarked("incomplete", "2", { items: [], at: "t", head_sha: base }));
		expect((await readChangeSnapshot(deps(), n)).incomplete).toEqual([]);
	});

	test("incomplete markers are collected", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await world.postComment(n, BOT_LOGIN, writeMarked("incomplete", "U3", { reason: "stopped" }));
		await world.postComment(n, BOT_LOGIN, writeMarked("skill-note", "build.debugging-and-error-recovery", { phase: "build", skill: "debugging-and-error-recovery", reason: "r" }));
		await append(n, "counter", "custom_loop", { value: 2 });
		await world.postComment(n, OTHER_LOGIN, writeMarked("incomplete", "U1", { reason: "foreign" }));
		const state = await readChangeSnapshot(deps(), n);
		expect(state.incomplete).toEqual([]);
		expect(state.skillNotes).toEqual(["build.debugging-and-error-recovery"]);
		expect(state.counters).toEqual({ custom_loop: 2, change_iterations: 0, review_rounds: 0, discovered_deps: 0 });
		expect(withoutPrWarning(state.warnings).filter((w) => !w.includes("not on origin yet"))).toEqual([expect.stringContaining(`written by ${OTHER_LOGIN}`)]);
	});

	test("specsChanged reflects the diff from Base", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		expect((await readChangeSnapshot(deps(), n)).git.specsChanged).toBe(false);
		await writeIn(root, "specs/rate-limit/spec.md", "# rate-limit\n");
		commitAll(root, "spec");
		const state = await readChangeSnapshot(deps(), n);
		expect(state.git.specsChanged).toBe(true);
		expect(state.git.head).not.toBe(base);
		expect(state.git.branch).not.toBe("");
	});

	test("specsChanged is undefined without Base", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: withBase(FIXTURE_BODY, undefined), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.git.specsChanged).toBeUndefined();
		expect(withoutPrWarning(state.warnings)).toEqual([]);
	});

	test("unknown Base leaves specsChanged undefined with a warning", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: FIXTURE_BODY, labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.git.specsChanged).toBeUndefined();
		expect(withoutPrWarning(state.warnings)).toEqual([expect.stringContaining("0123456789abcdef0123456789abcdef01234567")]);
	});

	test("sections are absent when empty or undeclared", async () => {
		const body = "Capabilities: new [], modified []\n\n## Proposal\n\n## Design\nSomething.\n\n## Units\n";
		const n = await world.seedIssue({ title: "x", body, labels: ["livespec", "livespec:phase/define"] });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.sections).toEqual({ Capabilities: false, Proposal: false, Design: true, Units: false });
	});
	test("Pending request and lock from comments", async () => {
		const body = FIXTURE_BODY.replace("### U3 —", `${U2_BLOCK}### U3 —`);
		const n = await world.seedIssue({ title: "per-ip-cap", body, labels: BUILD_LABELS });
		const [u1, , u3] = parseChange(body).units.map((u: Unit) => unitDigest(u));
		await world.postComment(n, BOT_LOGIN, writeMarked("gate", "plan.gate-plan.a", { request: "gate-plan.a", phase: "plan", outcome: "approved", notes: "", by: "alice", at: "t", adapter: "forge", head_sha: "f", waivers: [], locked: { U1: u1, U2: "0".repeat(64), U3: u3 } }));
		const record = { id: "question-Q4.b", kind: "question" as const, subject: "question:Q4" as const, mode: "blocking" as const, head_sha: "f", snapshot: { id: "Q4", text: "?", requirements: [] }, summary: "Q4?" };
		await world.postComment(n, BOT_LOGIN, requestComment(record.id, record, "Answer with /livespec answer Q4 <text>."));
		const state = await readChangeSnapshot(deps(), n);
		expect(state.lock.frozen).toEqual(["U2"]);
		expect(state.requests.pending.map((r) => [r.id, r.subject])).toEqual([["question-Q4.b", "question:Q4"]]);
		expect(state.requests.applying).toEqual([]);
		expect(state.marked.map((m) => m.kind)).toEqual(["gate", "request"]);
		expect(state.commandWarnings).toEqual([]);
	});

	test("zero iterations override a stored counter comment", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await append(n, "counter", "change_iterations", { value: 4 });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.counters).toEqual({ change_iterations: 0, review_rounds: 0, discovered_deps: 0 });
		expect(state.iterations.count).toBe(0);
	});

	test("iterations count overrides the counter value", async () => {
		const n = await world.seedIssue({ title: "per-ip-cap", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await append(n, "counter", "change_iterations", { value: 9 });
		await world.postComment(n, BOT_LOGIN, writeMarked("stale", "Q1", { reason: "Q1", phases: ["define"], units: [], after_plan: true }));
		await world.postComment(n, BOT_LOGIN, writeMarked("stale", "Q2", { reason: "Q2", phases: ["define"], units: [], after_plan: true }));
		const state = await readChangeSnapshot(deps(), n);
		expect(state.counters).toEqual({ change_iterations: 2, review_rounds: 0, discovered_deps: 0 });
		expect(state.iterations).toEqual({ count: 2, cap: 5, blocking: false, stuckOpen: undefined });
	});

	describe("unit evidence", () => {
		const startData = (unit: string, digest: string) => ({ unit, digest, verify: "npm test", pre: { sha: "a".repeat(40) } });
		const digestOf = (body: string, id: string) => unitDigest(parseChange(body).units.find((u) => u.id === id) as Unit);
		const progress = (unit: string, attempt: number) => ({ point: "progress", subject: unit, digest: "d", source: "rule", outcome: "retry", reason: "r", attempt });

		test("Started unit from comments", async () => {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
			await append(n, "unit-start", "U3.a", startData("U3", digestOf(FIXTURE_BODY, "U3")));
			const state = await readChangeSnapshot(deps(), n);
			expect(Object.keys(state.evidence.started)).toEqual(["U3"]);
			expect(state.marked.map((m) => [m.kind, m.source])).toEqual([["unit-start", "ledger"]]);
		});

		test("Done unit is never started", async () => {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
			await append(n, "unit-start", "U1.a", startData("U1", digestOf(FIXTURE_BODY, "U1")));
			expect((await readChangeSnapshot(deps(), n)).evidence.started).toEqual({});
		});

		test("Derived unit attempts", async () => {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
			await append(n, "unit-start", "U3.a", startData("U3", digestOf(FIXTURE_BODY, "U3")));
			await append(n, "decision", "progress.U3", progress("U3", 1));
			await append(n, "decision", "progress.U3", progress("U3", 2));
			await append(n, "counter", "unit_attempts.U3", { value: 9 });
			expect((await readChangeSnapshot(deps(), n)).counters["unit_attempts.U3"]).toBe(2);
		});

		test("Derived review rounds", async () => {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: ["livespec", "livespec:phase/review"] });
			await append(n, "counter", "review_rounds", { value: 9 });
			for (const round of [1, 2]) await createLedger(defaultGitExec, root).append(n, aggregateComment({ round, head: base, reviews: [], findings: [] }));
			expect((await readChangeSnapshot(deps(), n)).counters.review_rounds).toBe(2);
		});

		test("the issue url is carried when the forge reports one", async () => {
			const n = await world.seedIssue({ title: "t", body: FIXTURE_BODY, labels: BUILD_LABELS });
			const forge = new Proxy(world.forge, {
				get(t, key, r) {
					if (key === "getIssue") return async (x: number) => ({ ...(await t.getIssue(x)), url: "https://forge/o/r/issues/1" });
					const v = Reflect.get(t, key, r);
					return typeof v === "function" ? v.bind(t) : v;
				},
			});
			expect((await readChangeSnapshot(deps(forge), n)).issue.url).toBe("https://forge/o/r/issues/1");
		});
	});
});

describe("pull request state", () => {
	const withPr = (value: string) => withBase(FIXTURE_BODY, base).replace(/^PR: .*$/m, `PR: ${value}`);
	const BRANCH_REF = "refs/remotes/origin/livespec/per-ip-cap";

	test("Pull request state", async () => {
		execFileSync("git", ["update-ref", BRANCH_REF, base], { cwd: root });
		const pr = await world.seedPullRequest({ head: "livespec/per-ip-cap", merged: true, state: "closed" });
		const n = await world.seedIssue({ title: "x", body: withPr(`#${pr}`), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.pr).toMatchObject({ number: pr, state: "closed", merged: true, pushedHead: base });
		expect(state.warnings).toEqual([]);
	});

	test("Unreadable pull request", async () => {
		const n = await world.seedIssue({ title: "x", body: withPr("#41"), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.pr).toBeUndefined();
		expect(state.warnings.some((w) => w.includes("#41"))).toBe(true);
	});

	test("invalid PR value warns without a read", async () => {
		const n = await world.seedIssue({ title: "x", body: withPr("soon"), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.pr).toBeUndefined();
		expect(state.warnings.some((w) => w.includes("soon"))).toBe(true);
	});

	test("read-only mode skips the read and warns", async () => {
		const pr = await world.seedPullRequest({ head: "livespec/per-ip-cap" });
		const n = await world.seedIssue({ title: "x", body: withPr(`#${pr}`), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(world.forge, () => true), n);
		expect(state.pr).toBeUndefined();
		expect(state.warnings.some((w) => w.includes(`#${pr}`))).toBe(true);
	});

	test("no remote ref leaves pushedHead undefined and keeps merged", async () => {
		const pr = await world.seedPullRequest({ head: "livespec/per-ip-cap", merged: true, state: "closed" });
		const n = await world.seedIssue({ title: "x", body: withPr(`#${pr}`), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.pr?.merged).toBe(true);
		expect(state.pr?.pushedHead).toBeUndefined();
	});

	describe("Draft and unpushed units", () => {
		const head = () => execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
		const receiptFor = (unit: string, post: string) => ({ unit, digest: "d", verify: "npm test", pre: { sha: base, exit: 1 }, post: { sha: post, exit: 0 }, output: "", start: "x" });
		const seed = async (pushed: string | undefined) => {
			if (pushed !== undefined) execFileSync("git", ["update-ref", BRANCH_REF, pushed], { cwd: root });
			const pr = await world.forge.createPullRequest({ head: "livespec/per-ip-cap", base: "main", title: "t", body: "", draft: true });
			return world.seedIssue({ title: "x", body: withPr(`#${pr.number}`), labels: BUILD_LABELS });
		};

		test("a done unit whose receipt is not an ancestor of the pushed head is unpushed", async () => {
			await writeIn(root, "a.txt", "a\n");
			commitAll(root, "c3");
			const c3 = head();
			const n = await seed(base);
			await append(n, "receipt", "U1.a", receiptFor("U1", c3));
			expect((await readChangeSnapshot(deps(), n)).unpushedUnits).toEqual(["U1"]);
		});

		test("a receipt reachable from the pushed head is pushed", async () => {
			await writeIn(root, "a.txt", "a\n");
			commitAll(root, "c3");
			const c3 = head();
			const n = await seed(c3);
			await append(n, "receipt", "U1.a", receiptFor("U1", c3));
			expect((await readChangeSnapshot(deps(), n)).unpushedUnits).toEqual([]);
		});

		test("no pushed head with a done unit makes the unpushed units unknown", async () => {
			const n = await seed(undefined);
			await append(n, "receipt", "U1.a", receiptFor("U1", base));
			const state = await readChangeSnapshot(deps(), n);
			expect(state.unpushedUnknown).toContain("pushed head");
		});

		test("no pushed head and no receipt is not unknown", async () => {
			const state = await readChangeSnapshot(deps(), await seed(undefined));
			expect(state.unpushedUnknown).toBeUndefined();
		});

		test("an unknown receipt commit leaves the unit out with a warning", async () => {
			const n = await seed(base);
			await append(n, "receipt", "U1.a", receiptFor("U1", "e".repeat(40)));
			const state = await readChangeSnapshot(deps(), n);
			expect(state.unpushedUnits).toEqual([]);
			expect(state.unpushedUnknown).toContain("U1");
			expect(state.warnings.some((w) => w.includes("U1"))).toBe(true);
		});

		test("pull request draft flag is carried", async () => {
			expect((await readChangeSnapshot(deps(), await seed(base))).pr?.draft).toBe(true);
		});
	});

	test("no PR line leaves pr absent without a warning", async () => {
		const n = await world.seedIssue({ title: "x", body: withBase(FIXTURE_BODY, base).replace(/^PR: .*\n/m, ""), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.pr).toBeUndefined();
		expect(state.warnings).toEqual([]);
	});
});

describe("ledger records", () => {
	const START = { unit: "U3", digest: "d", verify: "npm test", pre: { sha: "a".repeat(40) } };

	/** A ledger whose fetch reports `state` and counts its calls; reads go to the test repo. */
	function fetching(state: "fetched" | "stale-known" | "unknown-offline"): Ledger & { fetches: number } {
		const real = createLedger(defaultGitExec, root);
		const ledger = { ...real, fetches: 0, ensureFetched: async () => {
			ledger.fetches += 1;
			return state;
		} };
		return ledger;
	}

	test("No ledger", async () => {
		const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.marked).toEqual([]);
		expect(state.evidence.started).toEqual({});
		expect(state.evidence.receipts).toEqual({});
		expect(withoutPrWarning(state.warnings)).toEqual([]);
	});

	test("an entry not yet on origin adds a pending-sync warning", async () => {
		const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await append(n, "unit-start", "U3.a", START);
		const state = await readChangeSnapshot(deps(), n);
		expect(withoutPrWarning(state.warnings)).toEqual([expect.stringContaining("not on origin yet")]);
	});

	test("a snapshot without fetch never fetches the ledger", async () => {
		const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		const ledger = fetching("fetched");
		await readChangeSnapshot(deps(world.forge, () => false, ledger), n);
		expect(ledger.fetches).toBe(0);
	});

	test.each([
		["stale-known", "may be out of date"],
		["unknown-offline", "no copy of it is known"],
	] as const)("a %s fetch adds a warning and still reads", async (fetchState, text) => {
		const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await append(n, "counter", "custom_loop", { value: 2 });
		const ledger = fetching(fetchState);
		const state = await readChangeSnapshot({ ...deps(world.forge, () => false, ledger), fetch: true }, n);
		expect(ledger.fetches).toBe(1);
		expect(state.counters.custom_loop).toBe(2);
		expect(withoutPrWarning(state.warnings).filter((w) => !w.includes("not on origin yet"))).toEqual([expect.stringContaining(text)]);
	});

	test("Account switch", async () => {
		const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await world.postComment(n, BOT_LOGIN, writeMarked("stale", "Q1", { reason: "Q1", phases: ["define"], units: [], after_plan: true }));
		let login = BOT_LOGIN;
		const forge = new Proxy(world.forge, {
			get(t, key, r) {
				if (key === "whoami") return async () => ({ login });
				const v = Reflect.get(t, key, r);
				return typeof v === "function" ? v.bind(t) : v;
			},
		});
		const d = deps(forge);
		expect((await readChangeSnapshot(d, n)).iterations.count).toBe(1);
		login = OTHER_LOGIN;
		const state = await readChangeSnapshot(d, n);
		expect(state.iterations.count).toBe(0);
		expect(state.marked).toEqual([]);
	});

	test("Comments cache hit", async () => {
		const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: BUILD_LABELS });
		await append(n, "counter", "custom_loop", { value: 2 });
		await append(n, "unit-start", "U3.a", START);
		let lists = 0;
		const forge = new Proxy(world.forge, {
			get(t, key, r) {
				if (key === "listComments") return (x: number) => ((lists += 1), t.listComments(x));
				const v = Reflect.get(t, key, r);
				return typeof v === "function" ? v.bind(t) : v;
			},
		});
		const d = deps(forge);
		await readChangeSnapshot(d, n);
		const state = await readChangeSnapshot(d, n);
		expect(lists).toBe(1);
		expect(state.marked.map((m) => m.kind)).toEqual(["counter", "unit-start"]);
	});

	describe("prose gates", () => {
		const REQUEST = { id: "gate-define.1", kind: "gate", subject: "gate:define", mode: "blocking", head_sha: "h", snapshot: { target: "define" }, summary: "s" };
		const SETTLED = "<!-- livespec:gate:define.a1b2c3d -->\n## ✅ Define gate — approved\nAnswered by alice via github";
		const resultOf = (comment: string, at: string) => ({ request: "gate-define.1", phase: "define", outcome: "approved", notes: "", by: "alice", at, adapter: "forge", head_sha: "h", waivers: [], comment });

		async function settledGate(): Promise<{ n: number; gate: string }> {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: ["livespec", "livespec:phase/define"] });
			const gate = (await world.forge.createComment(n, SETTLED)).id;
			const ledger = createLedger(defaultGitExec, root);
			await ledger.append(n, { kind: "gate-request", id: "define.gate-define.1", data: { request: REQUEST, surface: { kind: "issue", number: n }, comment: gate } });
			await ledger.append(n, { kind: "gate-result", id: "define.gate-define.1", data: resultOf(gate, new Date().toISOString()) });
			return { n, gate };
		}

		test("gateComments is filled and the settled result is a gate record", async () => {
			const { n, gate } = await settledGate();
			const state = await readChangeSnapshot(deps(), n);
			expect(state.gateComments).toMatchObject([{ id: gate, state: "approved", target: "define", surface: { kind: "issue", number: n } }]);
			expect(state.lock.gates.define).toMatchObject({ outcome: "approved" });
		});

		test("a late comment after a settled define gate warns", async () => {
			const { n } = await settledGate();
			await new Promise((r) => setTimeout(r, 5));
			const late = await world.postComment(n, OTHER_LOGIN, "looks fine to me");
			const state = await readChangeSnapshot(deps(), n);
			expect(state.warnings.some((w) => w.includes(`comment ${late}`) && w.endsWith("came after the define gate settled and was not applied"))).toBe(true);
		});

		test("late comment baseline is the result's write time, not the answer time in its data", async () => {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: ["livespec", "livespec:phase/define"] });
			const gate = (await world.forge.createComment(n, SETTLED)).id;
			const ledger = createLedger(defaultGitExec, root);
			await ledger.append(n, { kind: "gate-request", id: "define.gate-define.1", data: { request: REQUEST, surface: { kind: "issue", number: n }, comment: gate } });
			// The answer was read an hour ago (`at` in the data), but the result is written now: a comment between them came before the write.
			const early = await world.postComment(n, OTHER_LOGIN, "written before the result entry");
			await new Promise((r) => setTimeout(r, 5));
			await ledger.append(n, { kind: "gate-result", id: "define.gate-define.1", data: resultOf(gate, "2020-01-01T00:00:00.000Z") });
			await new Promise((r) => setTimeout(r, 5));
			const late = await world.postComment(n, OTHER_LOGIN, "written after the result entry");
			const warned = (await readChangeSnapshot(deps(), n)).warnings.filter((w) => w.includes("came after"));
			expect(warned.map((w) => w.includes(late))).toEqual([true]);
			expect(warned.some((w) => w.includes(early))).toBe(false);
		});

		test("the next gate is found by position: a late comment after another gate comment is not reported for the first", async () => {
			const { n } = await settledGate();
			await new Promise((r) => setTimeout(r, 5));
			const next = (await world.forge.createComment(n, "<!-- livespec:gate:plan.def5678 -->\n## 🚦 Plan gate — waiting for you")).id;
			const after = await world.postComment(n, OTHER_LOGIN, "about the plan gate");
			const warned = (await readChangeSnapshot(deps(), n)).warnings.filter((w) => w.includes("came after"));
			expect(warned.some((w) => w.includes(after))).toBe(false);
			expect(next).toBeDefined();
		});

		test("a comment before the result gives no warning", async () => {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: ["livespec", "livespec:phase/define"] });
			await world.postComment(n, OTHER_LOGIN, "early thought");
			const gate = (await world.forge.createComment(n, SETTLED)).id;
			const ledger = createLedger(defaultGitExec, root);
			await ledger.append(n, { kind: "gate-request", id: "define.gate-define.1", data: { request: REQUEST, surface: { kind: "issue", number: n }, comment: gate } });
			await ledger.append(n, { kind: "gate-result", id: "define.gate-define.1", data: resultOf(gate, new Date(Date.now() + 60_000).toISOString()) });
			const state = await readChangeSnapshot(deps(), n);
			expect(state.warnings.filter((w) => w.includes("came after"))).toEqual([]);
		});

		test("pull request gate comment is read for backing", async () => {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: ["livespec", "livespec:phase/ship"] });
			const pull = await world.seedPullRequest({ head: "livespec/per-ip-cap" });
			const gate = (await world.forge.createComment(pull, SETTLED.replaceAll("define", "ship").replace("Define", "Ship"))).id;
			const ledger = createLedger(defaultGitExec, root);
			const request = { ...REQUEST, id: "gate-ship.1", subject: "gate:ship" };
			await ledger.append(n, { kind: "gate-request", id: "ship.gate-ship.1", data: { request, surface: { kind: "pull", number: pull }, comment: gate } });
			await ledger.append(n, { kind: "gate-result", id: "ship.gate-ship.1", data: { ...resultOf(gate, new Date().toISOString()), request: "gate-ship.1", phase: "ship" } });
			const state = await readChangeSnapshot(deps(), n);
			expect(state.gateComments).toMatchObject([{ id: gate, surface: { kind: "pull", number: pull }, state: "approved" }]);
			expect(state.lock.gates.ship).toMatchObject({ outcome: "approved", superseded: false });
		});

		test("a settlement edit of the pull request gate comment is seen by the next read", async () => {
			const n = await world.seedIssue({ title: "t", body: withBase(FIXTURE_BODY, base), labels: ["livespec", "livespec:phase/ship"] });
			const pull = await world.seedPullRequest({ head: "livespec/per-ip-cap" });
			const pending = "<!-- livespec:gate:ship.a1b2c3d -->\n## 🚦 Ship gate — waiting for you";
			const gate = await world.forge.createComment(pull, pending);
			const request = { ...REQUEST, id: "gate-ship.1", subject: "gate:ship" };
			await createLedger(defaultGitExec, root).append(n, { kind: "gate-request", id: "ship.gate-ship.1", data: { request, surface: { kind: "pull", number: pull }, comment: gate.id } });
			const shared = deps();
			expect((await readChangeSnapshot(shared, n)).gateComments).toMatchObject([{ id: gate.id, state: "pending" }]);
			await world.forge.updateComment(gate.id, SETTLED.replaceAll("define", "ship").replace("Define", "Ship"), gate.version);
			expect((await readChangeSnapshot(shared, n)).gateComments).toMatchObject([{ id: gate.id, state: "approved" }]);
		});
	});
});

describe("units and questions from the ledger", () => {
	async function seedNew(): Promise<number> {
		const n = await world.seedIssue({ title: "t", body: withBase(NEW_BODY, base), labels: BUILD_LABELS });
		const ledger = createLedger(defaultGitExec, root);
		for (const e of FIXTURE_ENTRIES) await ledger.append(n, { kind: e.kind, id: e.id, data: e.data });
		return n;
	}

	test("the snapshot reads units, done state and questions from the ledger once", async () => {
		const n = await seedNew();
		await world.postComment(n, BOT_LOGIN, writeMarked("question", "Q2.question-Q2.1", { request: "question-Q2.1", class: "non-blocking", answer: "yes" }));
		vi.mocked(readChangeModule.readChange).mockClear();
		const state = await readChangeSnapshot(deps(), n);
		expect(readChangeModule.readChange).toHaveBeenCalledTimes(1);
		expect(state.change.units.map((u) => [u.id, u.done])).toEqual([["U1", true], ["U3", false]]);
		expect(state.change.questions.map((q) => [q.id, q.kind, q.checked, q.answer])).toEqual([["Q1", "blocking", false, undefined], ["Q2", "non-blocking", true, "yes"]]);
		expect(state.sections).toEqual({ Capabilities: true, Proposal: true, Design: true, Units: true });
		expect(state.legacyBody).toBeUndefined();
	});

	test("Units is absent on a new body without unit-plan entries; Proposal reads ## What changes", async () => {
		const n = await world.seedIssue({ title: "t", body: withBase(NEW_BODY, base), labels: BUILD_LABELS });
		const state = await readChangeSnapshot(deps(), n);
		expect(state.sections).toEqual({ Capabilities: true, Proposal: true, Design: true, Units: false });
		const empty = await world.seedIssue({ title: "t", body: withBase(NEW_BODY.replace("Limit each client IP.", ""), base), labels: BUILD_LABELS });
		expect((await readChangeSnapshot(deps(), empty)).sections.Proposal).toBe(false);
	});

	test("a dropped unit leaves Units absent", async () => {
		const n = await world.seedIssue({ title: "t", body: withBase(NEW_BODY, base), labels: BUILD_LABELS });
		const ledger = createLedger(defaultGitExec, root);
		await ledger.append(n, { kind: "unit-plan", id: "U1", data: { unit: "U1", ...fixtureBlock("U1") } });
		await ledger.append(n, { kind: "unit-plan", id: "U1", data: { unit: "U1", ...fixtureBlock("U1"), dropped: true } });
		expect((await readChangeSnapshot(deps(), n)).sections.Units).toBe(false);
	});
});
