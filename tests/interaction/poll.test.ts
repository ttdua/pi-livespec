import { seedChange } from "../helpers/legacy-to-ledger.ts";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultGitExec, type GitExec } from "../../src/engine/git-exec.ts";
import type { AppendInput } from "../../src/ledger/entry.ts";
import { createLedger } from "../../src/ledger/index.ts";
import { afterEach, describe, expect, test, vi } from "vitest";
import { parseChange } from "../../src/core/change.ts";
import { readChange } from "../../src/core/read-change.ts";
import type { LedgerEntry } from "../../src/ledger/entry.ts";
import { unitDigest } from "../../src/core/digest.ts";
import { filterMarked, type MarkedComment, writeMarked } from "../../src/forge/markers.ts";
import type { Forge } from "../../src/forge/types.ts";
import { getSession, setSession } from "../../src/hooks/session-store.ts";
import type { RequestRecord, RequestSnapshot, Subject } from "../../src/interaction/approver.ts";
import { pollApprovals } from "../../src/interaction/poll.ts";
import { contractFields } from "../helpers/briefing.ts";
import { answerComment, prepareRequest, requestComment } from "../../src/interaction/requests.ts";
import { BOT_LOGIN } from "../forge/world.ts";
import { CHANGE_BRANCH, cardText, cleanupHomes, deferred, harness, resumeBody } from "../hooks/helpers.ts";
import { commitAll, writeIn } from "../helpers/repo.ts";
import { cleanupDirs, textOf, toolHarness } from "../tools/helpers.ts";
import type { MemoryWorld } from "../forge/memory-forge.ts";
import { postGate } from "../../src/interaction/forge.ts";
import { BRIEFING } from "../helpers/briefing.ts";
import { FIXTURE_BODY, stateFor } from "../helpers/change-state.ts";
import { approveGateByReaction, gateLedger, gateTitle, latestGateRequest } from "../helpers/approve-gate.ts";
import { allDone } from "../hooks/helpers.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupHomes();
	await cleanupDirs();
});

const SPEC = readFileSync(new URL("../fixtures/rate-limit.spec.md", import.meta.url), "utf8");
const DEFINE_LABELS = ["livespec", "livespec:phase/define"];
const BUILD_LABELS = ["livespec", "livespec:phase/build"];
const REQUIREMENT = "rate-limit/Requirement: Per-IP cap";
const STUCK_OPTIONS = [{ id: "A", label: "retry" }, { id: "B", label: "re-plan" }];

const rev = (root: string, ref = "HEAD") => execFileSync("git", ["rev-parse", ref], { cwd: root, encoding: "utf8" }).trim();

async function postRequest(world: MemoryWorld, n: number, r: RequestRecord): Promise<void> {
	await world.postComment(n, BOT_LOGIN, requestComment(r.id, r, "plain text"));
}

function request(kind: RequestRecord["kind"], subject: Subject, snapshot: RequestSnapshot, body: string, head: string, at: number, options?: RequestRecord["options"]): RequestRecord {
	return prepareRequest({ kind, subject, mode: "blocking", ...contractFields(kind, subject, snapshot, options), head, body, snapshot, summary: `Review ${subject}`, now: new Date(Date.UTC(2026, 0, 1, 0, 0, at)) });
}

async function ownMarked(world: MemoryWorld, n: number): Promise<MarkedComment[]> {
	return filterMarked(await world.forge.listComments(n), BOT_LOGIN).comments;
}

/** A tool harness on a build change with a pending stuck request; the session card is current. */
async function stuckPending(forge?: (world: MemoryWorld) => Forge) {
	const h = await toolHarness({ branch: CHANGE_BRANCH, ...(forge ? { forge } : {}) });
	const n = await seedChange(h, { title: "per-ip-cap", body: resumeBody(h.head), labels: BUILD_LABELS });
	await h.world.postComment(n, BOT_LOGIN, writeMarked("stuck", "S1", { where: "U3", tried: [], hypothesis: "h", options: STUCK_OPTIONS, recommended: "A" }));
	const r = request("stuck", "stuck:S1", { id: "S1" }, "", h.head, 1, STUCK_OPTIONS);
	await postRequest(h.world, n, r);
	await h.world.setPermission("alice", "write");
	await h.session.refresh();
	return { ...h, n, r };
}

const LEDGER_NETWORK = new Set(["ls-remote", "fetch", "push"]);
/** A ledger git call that talks to origin; local reads of `refs/livespec/*` are not. */
const isLedgerNetwork = (args: string[]): boolean => LEDGER_NETWORK.has(args[0] ?? "") && args.some((a) => a.includes("refs/livespec/"));

/** A clone of `origin` that appends `input` to change `n` and pushes it, as another machine would. */
async function appendFromOtherClone(origin: string, n: number, input: AppendInput): Promise<void> {
	const clone = join(await mkdtemp(join(tmpdir(), "ls-other-clone-")), "b");
	execFileSync("git", ["clone", "-q", origin, clone]);
	const other = createLedger(defaultGitExec, clone);
	await other.append(n, input);
	expect(await other.sync(n)).toEqual({ status: "synced" });
	await other.background();
}

/** A fresh clone on a build change with a pending `decide:tags.U3` request and a writer's choice; the card read no ledger yet. */
async function decidePending() {
	const h = await toolHarness({ branch: CHANGE_BRANCH });
	const n = await seedChange(h, { title: "per-ip-cap", body: resumeBody(h.head), labels: BUILD_LABELS });
	const r = request("stuck", "decide:tags.U3", { point: "tags", subject: "U3", facts: {} }, "", h.head, 1, STUCK_OPTIONS);
	await postRequest(h.world, n, r);
	await h.world.setPermission("alice", "write");
	await h.world.postComment(n, "alice", "/livespec choose A");
	await h.session.refresh({ fetch: false });
	if (h.session.card.kind !== "change") throw new Error("no change card");
	expect(h.session.card.state.requests.pending.map((p) => p.id)).toEqual([r.id]);
	return { h, n, r };
}

describe("pollApprovals", () => {
	test("Answer picked up at session start", async () => {
		const h = await harness({ branch: CHANGE_BRANCH });
		const base = rev(h.root);
		await writeIn(h.root, "specs/rate-limit/spec.md", SPEC);
		commitAll(h.root, "spec");
		const head = rev(h.root);
		const n = await seedChange(h, { title: "per-ip-cap", body: resumeBody(base), labels: DEFINE_LABELS });
		const r = request("gate", "gate:define", { target: "define", failingWaivable: [] }, await h.world.bodyOf(n), head, 1);
		const ledger = createLedger(h.gitExec, h.root);
		const state = { ...stateFor("define"), issue: { number: n, title: "per-ip-cap", labels: DEFINE_LABELS, state: "open" as const } };
		const posted = await postGate(h.world.forge, ledger, state, { id: r.id, kind: "gate", subject: "gate:define", record: r, change: n, phase: "define", summary: r.summary, links: [], files: [], mode: "blocking", ...(r.briefing ? { briefing: r.briefing } : {}) });
		await h.world.setPermission("alice", "write");
		// Added while no session ran, so it is older than the quiet period.
		await h.world.seedReaction(posted.commentId, { content: "+1", author: "alice", createdAt: "2000-01-01T00:00:00.000Z" });

		await h.start();

		const results = (await ledger.read(n)).entries.filter((e) => e.kind === "gate-result");
		expect(results).toHaveLength(1);
		expect(results[0]?.data).toMatchObject({ phase: "define", outcome: "approved", adapter: "forge", request: r.id });
		expect((results[0]?.data as { superseded?: boolean }).superseded).toBeUndefined();
		expect((await h.world.forge.getIssue(n)).labels).toContain("livespec:phase/plan");
	});

	test("Poll failure tolerated", async () => {
		let failing = false;
		const h = await stuckPending((world) =>
			new Proxy(world.forge, {
				get(target, prop, receiver) {
					if (prop === "listComments" && failing) {
						return async () => {
							failing = false;
							throw new Error("transport reset");
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			}),
		);
		failing = true;
		const out = await h.call("spec_status");
		expect(out.isError).toBe(false);
		expect(textOf(out)).toContain("build");
		expect(h.session.errors.join("\n")).toContain("poll: transport reset");
	});

	test("poll skips without pending or applying requests", async () => {
		let lists = 0;
		const h = await toolHarness({
			branch: CHANGE_BRANCH,
			forge: (world) =>
				new Proxy(world.forge, {
					get(target, prop, receiver) {
						if (prop === "listComments") lists++;
						return Reflect.get(target, prop, receiver);
					},
				}),
		});
		await seedChange(h, { title: "per-ip-cap", body: resumeBody(h.head), labels: BUILD_LABELS });
		await h.session.refresh();
		const before = lists;
		await pollApprovals(h.session);
		expect(lists).toBe(before);
	});

	test("applying requests are finished before new commands", async () => {
		const h = await stuckPending();
		const applying = request("stuck", "stuck:S0", { id: "S0" }, "", h.head, 2, STUCK_OPTIONS);
		await h.world.postComment(h.n, BOT_LOGIN, writeMarked("stuck", "S0", { where: "x", tried: [], hypothesis: "h", options: STUCK_OPTIONS, recommended: "A" }));
		const answered = { status: "answered" as const, outcome: "approved" as const, notes: "", choice: "A", by: "alice", at: "t", adapter: "in-session" as const };
		await h.world.postComment(h.n, BOT_LOGIN, answerComment(applying.id, { request: applying, answer: answered, verdict: "valid" }));
		await h.world.postComment(h.n, "alice", "/livespec choose B");
		await h.session.refresh();

		await pollApprovals(h.session);

		const results = (await ownMarked(h.world, h.n)).filter((m) => m.kind === "stuck" && m.id.endsWith("-answer"));
		expect(results.map((m) => m.id)).toEqual(["S0-answer", "S1-answer"]);
		expect(results[1]?.data).toMatchObject({ choice: "B", request: h.r.id });
	});

	test("concurrent polls complete an answer once", async () => {
		const slow = (world: MemoryWorld): Forge =>
			new Proxy(world.forge, {
				get(target, prop, receiver) {
					const value = Reflect.get(target, prop, receiver);
					if (typeof value !== "function") return value;
					return async (...args: unknown[]) => {
						await new Promise((r) => setTimeout(r, 2));
						return value.apply(target, args);
					};
				},
			});
		const h = await toolHarness({ branch: CHANGE_BRANCH, forge: slow });
		const body = resumeBody(h.head)
			.replace("- [x] Q1 (blocking)", "- [ ] Q1 (blocking)")
			.replace("Verify: `npm test -- ratelimit`\n- [ ] pending", "Verify: `npm test -- ratelimit`\n- [x] done");
		const n = await seedChange(h, { title: "per-ip-cap", body, labels: BUILD_LABELS });
		const locked = Object.fromEntries(parseChange(body).units.map((u) => [u.id, unitDigest(u)]));
		const gate = { phase: "plan", outcome: "approved", notes: "", by: "alice", at: "t", adapter: "in-session", head_sha: h.head, waivers: [], locked };
		await h.world.postComment(n, BOT_LOGIN, writeMarked("gate", "plan.self-1", gate));
		const r = request("question", "question:Q1", { id: "Q1", text: "header?" }, body, h.head, 1);
		await postRequest(h.world, n, r);
		await h.world.setPermission("alice", "write");
		await h.world.postComment(n, "alice", `/livespec answer Q1 X-Forwarded-For`);
		await h.session.refresh();

		await Promise.all([pollApprovals(h.session), pollApprovals(h.session)]);

		const marked = await ownMarked(h.world, n);
		expect(marked.filter((m) => m.kind === "answer")).toHaveLength(1);
		expect(marked.filter((m) => m.kind === "stale")).toHaveLength(0);
		expect(marked.filter((m) => m.kind === "question" && m.id.startsWith("Q1."))).toHaveLength(1);
		if (h.session.card.kind !== "change") throw new Error("no change card");
		expect(h.session.card.state.counters.change_iterations).toBe(0);
	});

	test("a --changes answer leaves the request pending and the card warns", async () => {
		const h = await toolHarness({ branch: CHANGE_BRANCH });
		const body = resumeBody(h.head).replace("- [x] Q1 (blocking)", "- [ ] Q1 (blocking)");
		const n = await seedChange(h, { title: "per-ip-cap", body, labels: DEFINE_LABELS });
		await postRequest(h.world, n, request("question", "question:Q1", { id: "Q1", text: "header?" }, body, h.head, 1));
		await h.world.setPermission("alice", "write");
		await h.world.postComment(n, "alice", `/livespec answer Q1 X-Forwarded-For --changes ${REQUIREMENT}`);
		await h.session.refresh();

		await pollApprovals(h.session);

		const marked = await ownMarked(h.world, n);
		expect(marked.filter((m) => m.kind === "answer")).toHaveLength(0);
		expect(h.session.commandWarnings).toEqual([expect.stringContaining("--changes was removed")]);
	});

	test("warnings are reset when the card is not a change", async () => {
		const h = await toolHarness({ branch: "scratch" });
		await h.session.refresh();
		expect(h.session.card.kind).not.toBe("change");
		h.session.commandWarnings = ["ignored /livespec comment 1 by bob: stale"];
		await pollApprovals(h.session);
		expect(h.session.commandWarnings).toEqual([]);
	});

	test("I3: a human decision only in the ledger does not complete its request", async () => {
		const h = await toolHarness({ branch: CHANGE_BRANCH });
		const n = await seedChange(h, { title: "per-ip-cap", body: resumeBody(h.head), labels: BUILD_LABELS });
		const r = request("stuck", "decide:tags.U3", { point: "tags", subject: "U3", facts: {} }, "", h.head, 1, STUCK_OPTIONS);
		await postRequest(h.world, n, r);
		await h.world.setPermission("alice", "write");
		await h.session.refresh();
		if (h.session.card.kind !== "change") throw new Error("no change card");
		expect(h.session.card.state.requests.pending.map((p) => p.id)).toEqual([r.id]);
		// A ledger decision with no own forge answer completes nothing; the forge answer still drives the request.
		await h.session.ledger.append(n, { kind: "decision", id: "tags.U3", data: { point: "tags", subject: "U3", source: "human", outcome: "A", reason: "r", request: r.id } });
		await h.world.postComment(n, "alice", "/livespec choose A");

		await pollApprovals(h.session);

		expect((await ownMarked(h.world, n)).filter((m) => m.kind === "answer")).toHaveLength(1);
	});

	test("a decision only on origin is fetched before the first tool's poll, and alone completes nothing", async () => {
		const { h, n, r } = await decidePending();
		await appendFromOtherClone(h.origin, n, { kind: "decision", id: "tags.U3", data: { point: "tags", subject: "U3", source: "human", outcome: "A", reason: "r", request: r.id } });

		await h.call("spec_status");

		expect((await ownMarked(h.world, n)).filter((m) => m.kind === "answer")).toHaveLength(1);
	});

	test("an unknown ledger while offline skips the poll and records it", async () => {
		const { h, n } = await decidePending();
		h.git("remote", "set-url", "origin", join(tmpdir(), "ls-missing-origin", String(process.pid)));
		// No copy of the ledger is known: the seeded local ref goes too.
		h.git("update-ref", "-d", `refs/livespec/${n}`);

		await pollApprovals(h.session);

		expect((await ownMarked(h.world, n)).filter((m) => m.kind === "answer")).toHaveLength(0);
		expect(h.session.errors.join("\n")).toContain(`poll: the ledger of #${n} could not be fetched`);
	});

	test("session start shows the card before the ledger fetch, then the poll completes", async () => {
		const hold = deferred<void>();
		const holding = (real: GitExec): GitExec => (args, opts) => (isLedgerNetwork(args) ? hold.promise.then(() => real(args, opts)) : real(args, opts));
		const h = await harness({ branch: CHANGE_BRANCH, sessionGit: holding });
		const n = await seedChange(h, { title: "per-ip-cap", body: resumeBody(h.head), labels: BUILD_LABELS });
		await h.world.postComment(n, BOT_LOGIN, writeMarked("stuck", "S1", { where: "U3", tried: [], hypothesis: "h", options: STUCK_OPTIONS, recommended: "A" }));
		const r = request("stuck", "stuck:S1", { id: "S1" }, "", h.head, 1, STUCK_OPTIONS);
		await postRequest(h.world, n, r);
		await h.world.setPermission("alice", "write");
		await h.world.postComment(n, "alice", "/livespec choose A");

		await h.startNoWait();

		expect(h.pi.entries.some((e) => e.customType === "livespec-resume")).toBe(true);
		expect(await cardText(h.pi, h.ctx)).toContain("per-ip-cap");
		expect((await ownMarked(h.world, n)).filter((m) => m.kind === "answer")).toHaveLength(0);
		hold.resolve();
		await getSession()?.startInFlight;
		expect((await ownMarked(h.world, n)).filter((m) => m.kind === "answer").map((m) => m.id)).toEqual([r.id]);
	});

	test("ignored commands become card warnings", async () => {
		const h = await stuckPending();
		await h.world.setPermission("bob", "read");
		await h.world.postComment(h.n, "bob", "/livespec choose A");
		await h.session.refresh();

		await pollApprovals(h.session);

		const session = getSession();
		expect(session?.commandWarnings).toHaveLength(1);
		expect(session?.commandWarnings[0]).toContain("lacks write access");
		const card = await cardText(h.pi, h.ctx);
		expect(card).toContain("Ignored commands:");
		expect(card).toContain("lacks write access");
	});
});

describe("/livespec class commands", () => {
	const OPEN_Q2 = "- [ ] Q2 (blocking): Should the window be configurable?";
	const Q2_DONE = "- [x] Q2 (non-blocking): Should the window be configurable? — Answer: yes";
	/** Q2 as the old body line read: its latest `question-open` entry and its answer. */
	const q2Line = async (h: { world: MemoryWorld; session: { ledger: { read(n: number): Promise<{ entries: LedgerEntry[] }> } } }, n: number) => {
		const q = readChange(await h.world.bodyOf(n), (await h.session.ledger.read(n)).entries, await ownMarked(h.world, n)).questions.find((x) => x.id === "Q2");
		return q === undefined ? "" : `- [${q.checked ? "x" : " "}] ${q.id} (${q.kind}): ${q.text}${q.answer === undefined ? "" : ` — Answer: ${q.answer}`}`;
	};
	const classMarks = async (h: { world: MemoryWorld }, n: number) => (await ownMarked(h.world, n)).filter((m) => m.kind === "class");

	/** A define change with a pending blocking question:Q2; alice (write) comments `command`. */
	async function q2Pending(o: { forge?: (world: MemoryWorld) => Forge; nonBlocking?: boolean; command?: string; seed?: (world: MemoryWorld, n: number) => Promise<void> } = {}) {
		const h = await toolHarness({ branch: CHANGE_BRANCH, ...(o.forge ? { forge: o.forge } : {}) });
		const q2 = o.nonBlocking ? OPEN_Q2.replace("(blocking)", "(non-blocking)") : OPEN_Q2;
		const body = resumeBody(h.head).replace(Q2_DONE, q2);
		const n = await seedChange(h, { title: "per-ip-cap", body, labels: DEFINE_LABELS });
		await postRequest(h.world, n, request("question", "question:Q2", { id: "Q2", text: "window?" }, body, h.head, 1));
		await h.world.setPermission("alice", "write");
		const commandId = await h.world.postComment(n, "alice", o.command ?? "/livespec class Q2 non-blocking");
		await o.seed?.(h.world, n);
		await h.session.refresh();
		return { ...h, n, commandId };
	}

	// Scenario name kept for archive: the class command is no longer applied.
	test("Class command applied once", async () => {
		const h = await q2Pending();
		await pollApprovals(h.session);
		expect(await q2Line(h, h.n)).toBe(OPEN_Q2);
		expect(await classMarks(h, h.n)).toEqual([]);
		expect(getSession()?.commandWarnings.join("\n")).toContain("cannot be parsed");
		expect(await cardText(h.pi, h.ctx)).toContain("cannot be parsed");
	});

	test("Answer with a class", async () => {
		const h = await q2Pending({ command: "/livespec answer Q2 use per-user limits --class non-blocking" });
		await pollApprovals(h.session);
		expect(await q2Line(h, h.n)).toBe(OPEN_Q2);
		expect(await q2Line(h, h.n)).toMatch(/^- \[ \] Q2/);
		expect((await ownMarked(h.world, h.n)).filter((m) => m.kind === "answer")).toEqual([]);
		expect(getSession()?.commandWarnings.join("\n")).toContain("cannot be parsed");
	});

	// Scenario name kept for archive: an own `class` marker written before this rule is ignored.
	test("Class command recorded across sessions", async () => {
		const h = await q2Pending({ seed: async (world, n) => void (await world.postComment(n, BOT_LOGIN, writeMarked("class", "c-old", { question: "Q2", class: "non-blocking" }))) });
		await pollApprovals(h.session);
		expect(await q2Line(h, h.n)).toBe(OPEN_Q2);
		expect(h.session.card.kind).toBe("change");
		expect(h.session.errors).toEqual([]);
		expect(getSession()?.commandWarnings.join("\n")).toContain("cannot be parsed");
	});

	test("Class command already matching", async () => {
		const h = await q2Pending({ nonBlocking: true, command: "/livespec class Q2 blocking" });
		await pollApprovals(h.session);
		expect(await q2Line(h, h.n)).toContain("Q2 (non-blocking)");
		expect(await classMarks(h, h.n)).toEqual([]);
	});

	// Scenario name kept for archive: a class command never writes the issue body.
	test("Class rewrite conflict retried", async () => {
		let writes = 0;
		const h = await q2Pending({
			forge: (world) =>
				new Proxy(world.forge, {
					get(target, prop, receiver) {
						if (prop !== "updateIssueBody") return Reflect.get(target, prop, receiver);
						return async (n: number, body: string, expect: never) => (writes++, target.updateIssueBody(n, body, expect));
					},
				}),
		});
		const before = await h.world.bodyOf(h.n);
		await pollApprovals(h.session);
		await h.session.refresh();
		await pollApprovals(h.session);
		expect(writes).toBe(0);
		expect(await h.world.bodyOf(h.n)).toBe(before);
	});
});

// --- prose gates (approver-adapters "Gate quiet period", "Polling pending requests"; phase-gates "Gate supersede while pending") ---

const QUIET_OFF = "integrationBranch: main\ninteraction: { gateQuietMinutes: 0 }\n";

/** A define change whose every check passes, with its define gate posted on the forge (no UI) and `alice` a writer. */
async function proseDefine(o: { config?: string; forge?: (world: MemoryWorld) => Forge } = {}) {
	const h = await toolHarness({ branch: CHANGE_BRANCH, ...(o.config ? { config: o.config } : {}), ...(o.forge ? { forge: o.forge } : {}) });
	const base = h.git("rev-parse", "HEAD");
	await writeIn(h.root, "specs/rate-limit/spec.md", SPEC);
	commitAll(h.root, "spec");
	const n = await seedChange(h, { title: "per-ip-cap", body: resumeBody(base), labels: DEFINE_LABELS });
	await h.session.refresh();
	const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
	expect(out.isError, textOf(out)).toBe(false);
	await h.world.setPermission("alice", "write");
	return { ...h, n };
}

const phaseLabelsOf = async (h: { world: MemoryWorld }, n: number) => (await h.world.forge.getIssue(n)).labels.filter((l) => l.startsWith("livespec:phase/"));

async function pollNow(h: { session: NonNullable<ReturnType<typeof getSession>> }): Promise<void> {
	await h.session.refresh();
	await pollApprovals(h.session);
}

describe("prose gate poll", () => {
	afterEach(() => vi.useRealTimers());

	test("Reply written right after the 👍", async () => {
		const h = await proseDefine();
		const gate = await latestGateRequest(h, "define");
		vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T10:00:00.000Z") });
		await h.world.seedReaction(gate.comment, { content: "+1", author: "alice", createdAt: "2030-01-01T10:00:00.000Z" });
		vi.setSystemTime(new Date("2030-01-01T10:01:00.000Z"));
		await pollNow(h);
		expect(await gateLedger(h, "gate-answer")).toEqual([]);
		expect(h.session.commandWarnings.join("\n")).toContain("quiet period");
		expect(await cardText(h.pi, h.ctx)).toContain("quiet period");
		vi.setSystemTime(new Date("2030-01-01T10:01:30.000Z"));
		await h.world.postComment(h.n, "alice", "log the user id");
		vi.setSystemTime(new Date("2030-01-01T10:03:00.000Z"));
		await pollNow(h);
		const [result] = await gateLedger(h, "gate-result");
		expect(result).toMatchObject({ outcome: "approved_with_notes", notes: "log the user id", adapter: "forge" });
		expect(await phaseLabelsOf(h, h.n)).toEqual(["livespec:phase/plan"]);
	});

	test("Quiet period off", async () => {
		const h = await proseDefine({ config: QUIET_OFF });
		await approveGateByReaction(h, "define", { at: new Date().toISOString() });
		expect((await gateLedger(h, "gate-result"))[0]).toMatchObject({ outcome: "approved" });
	});

	test("Forge approval completes", async () => {
		const h = await proseDefine();
		const before = (await h.world.forge.listComments(h.n)).length;
		await approveGateByReaction(h, "define");
		const [result] = await gateLedger(h, "gate-result");
		expect(result).toMatchObject({ phase: "define", outcome: "approved", by: "alice", adapter: "forge" });
		expect(result).not.toHaveProperty("superseded");
		expect(await gateTitle(h, "define")).toBe("## ✅ Define gate — approved");
		expect(await phaseLabelsOf(h, h.n)).toEqual(["livespec:phase/plan"]);
		expect((await h.world.forge.listComments(h.n)).length).toBe(before);
	});

	test("the quiet period text names the time of a writer's vote, not a non-writer's earlier one", async () => {
		const h = await proseDefine();
		const gate = await latestGateRequest(h, "define");
		vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-01T10:00:30.000Z") });
		await h.world.seedReaction(gate.comment, { content: "+1", author: "stranger", createdAt: "2030-01-01T09:00:00.000Z" });
		await h.world.seedReaction(gate.comment, { content: "+1", author: "alice", createdAt: "2030-01-01T10:00:00.000Z" });
		await pollNow(h);
		expect(h.session.commandWarnings.join("\n")).toContain("(at about 10:02 UTC)");
	});

	test("a reply alone stays pending and the card says it waits for a reaction", async () => {
		const h = await proseDefine();
		await h.world.postComment(h.n, "alice", "tighten C1");
		await pollNow(h);
		expect(await gateLedger(h, "gate-answer")).toEqual([]);
		expect(h.session.commandWarnings.join("\n")).toContain("waits for 👍 or 👎");
	});

	test("HEAD moved while pending", async () => {
		let reactionReads = 0;
		const h = await proseDefine({ forge: (world) => new Proxy(world.forge, { get: (target, prop, receiver) => (prop === "listReactions" && reactionReads++, Reflect.get(target, prop, receiver)) }) });
		await writeIn(h.root, "src/x.ts", "x\n");
		commitAll(h.root, "move HEAD");
		reactionReads = 0;
		await approveGateByReaction(h, "define");
		expect(reactionReads).toBe(0);
		const [result] = await gateLedger(h, "gate-result");
		expect(result).toMatchObject({ superseded: true });
		expect(String(result?.reason)).toContain("HEAD moved");
		expect(await gateTitle(h, "define")).toBe("## ⚪ Define gate — superseded");
		expect(await phaseLabelsOf(h, h.n)).toEqual(["livespec:phase/define"]);
		expect(textOf(await h.call("spec_next"))).toContain("request the gate again");
	});

	test("Replies on a superseded gate", async () => {
		const h = await proseDefine();
		const reply = await h.world.postComment(h.n, "alice", "tighten C1");
		await writeIn(h.root, "src/x.ts", "x\n");
		commitAll(h.root, "move HEAD");
		await pollNow(h);
		expect(h.session.commandWarnings.join("\n")).toContain(`reply ${reply} by alice on the superseded define gate was not applied`);
	});

	test("a deleted gate comment supersedes the request, warns, and allows a new gate", async () => {
		const h = await proseDefine();
		const gate = await latestGateRequest(h, "define");
		await h.world.deleteCommentBehindBack(gate.comment);
		await h.session.comments?.invalidate(h.n);
		await pollNow(h);
		expect(h.session.commandWarnings.join("\n")).toContain("gate comment of define is missing or no longer a gate comment");
		const [answer] = await gateLedger(h, "gate-answer");
		expect(answer).toMatchObject({ verdict: "superseded" });
		expect(await phaseLabelsOf(h, h.n)).toEqual(["livespec:phase/define"]);
		const again = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(again.isError, textOf(again)).toBe(false);
		expect(await gateLedger(h, "gate-request")).toHaveLength(2);
	});

	test("a gate comment no longer own or no longer a gate comment is not read: no effects run from it", async () => {
		const h = await proseDefine();
		const gate = await latestGateRequest(h, "define");
		await h.world.editCommentBehindBack(gate.comment, "plain text now");
		await h.world.seedReaction(gate.comment, { content: "+1", author: "alice", createdAt: "2000-01-01T00:00:00.000Z" });
		await h.session.comments?.invalidate(h.n);
		await pollNow(h);
		expect((await gateLedger(h, "gate-answer"))[0]).toMatchObject({ verdict: "superseded" });
		expect(await phaseLabelsOf(h, h.n)).toEqual(["livespec:phase/define"]);
	});

	test("a gate comment already settled is invalid: superseded by livespec, its reactions never read", async () => {
		let reactionReads = 0;
		const h = await proseDefine({ forge: (world) => new Proxy(world.forge, { get: (target, prop, receiver) => (prop === "listReactions" && reactionReads++, Reflect.get(target, prop, receiver)) }) });
		const gate = await latestGateRequest(h, "define");
		const body = await h.world.commentBodyOf(gate.comment);
		await h.world.editCommentBehindBack(gate.comment, body.replace("## 🚦 Define gate — waiting for you", "## ✅ Define gate — approved"));
		await h.world.seedReaction(gate.comment, { content: "+1", author: "alice", createdAt: "2000-01-01T00:00:00.000Z" });
		await h.session.comments?.invalidate(h.n);
		reactionReads = 0;
		await pollNow(h);
		expect(reactionReads).toBe(0);
		expect((await gateLedger(h, "gate-answer"))[0]).toMatchObject({ verdict: "superseded", answer: { by: "livespec", outcome: "dismissed" } });
		expect(await phaseLabelsOf(h, h.n)).toEqual(["livespec:phase/define"]);
		expect(h.session.commandWarnings.join("\n")).toContain("missing or no longer a gate comment");
	});

	test("an unreadable surface waits with a warning and records nothing", async () => {
		let failing = false;
		const h = await proseDefine({ forge: (world) => new Proxy(world.forge, { get: (target, prop, receiver) => (prop === "listComments" && failing ? async () => { throw new Error("comments reset"); } : Reflect.get(target, prop, receiver)) }) });
		failing = true;
		await pollNow(h);
		expect(await gateLedger(h, "gate-answer")).toEqual([]);
		expect(await gateLedger(h, "gate-result")).toEqual([]);
	});

	test("listReactions transport error is recorded and the tool answers", async () => {
		let failing = false;
		const h = await proseDefine({ forge: (world) => new Proxy(world.forge, { get: (target, prop, receiver) => (prop === "listReactions" && failing ? async () => { throw new Error("reactions reset"); } : Reflect.get(target, prop, receiver)) }) });
		failing = true;
		const out = await h.call("spec_status");
		expect(out.isError).toBe(false);
		expect(h.session.errors.join("\n")).toContain("reactions reset");
	});
});

/** The fixture body without its `Base:`, `Branch:` and `PR:` lines, which the tool harness writes itself. */
const FIXTURE_TAIL = FIXTURE_BODY.replace(/^Base: .*\n/m, "").replace(/^Branch: .*\n/m, "").replace(/^PR: .*\n/m, "").replace("- [ ] Q1 (blocking)", "- [x] Q1 (blocking)");

describe("prose gate poll on the pull request", () => {
	/** A ship change with an open draft pull request on its `PR` line and a ship prose gate posted there at HEAD. */
	async function shipOnPull() {
		const h = await toolHarness({ branch: CHANGE_BRANCH, change: { body: allDone(FIXTURE_TAIL), phase: "ship", draft: true } });
		if (h.session.card.kind !== "change") throw new Error("no change card");
		const state = h.session.card.state;
		const record = request("gate", "gate:ship", { target: "ship", failingWaivable: [] }, await h.world.bodyOf(h.n), h.git("rev-parse", "HEAD"), 5);
		const posted = await postGate(h.forge, h.session.ledger, state, { id: record.id, kind: "gate", subject: "gate:ship", record, change: h.n, phase: "ship", summary: record.summary, links: [], files: [], mode: "blocking", ...(record.briefing ? { briefing: record.briefing } : {}) });
		await h.session.refresh();
		return { ...h, posted };
	}

	test("Ship gate read on the pull request", async () => {
		const h = await shipOnPull();
		expect(h.posted.surface.kind).toBe("pull");
		await approveGateByReaction(h, "ship", { reply: "F2: rename the flag", down: true });
		const [answer] = await gateLedger(h, "gate-answer");
		expect(answer?.answer).toMatchObject({ outcome: "changes_requested", notes: "F2: rename the flag", adapter: "forge" });
		expect(answer?.replies).toEqual([expect.objectContaining({ author: "alice" })]);
	});

	test("Phase moved while pending", async () => {
		const h = await shipOnPull();
		await h.world.forge.removeLabels(h.n, ["livespec:phase/ship"]);
		await h.world.forge.addLabels(h.n, ["livespec:phase/review"]);
		await pollNow(h);
		const [result] = await gateLedger(h, "gate-result");
		expect(result).toMatchObject({ superseded: true });
		expect(String(result?.reason)).toContain("from ship to review");
		expect((await h.world.commentBodyOf(h.posted.commentId)).split("\n")[1]).toBe("## ⚪ Ship gate — superseded");
	});
});

describe("commands on a pull request prose gate", () => {
	test("a /livespec command on the pull request of a pending gate gets the reaction warning", async () => {
		const h = await toolHarness({ branch: CHANGE_BRANCH });
		const n = await seedChange(h, { title: "per-ip-cap", body: resumeBody(h.head), labels: DEFINE_LABELS });
		const pull = await h.world.seedPullRequest({ head: CHANGE_BRANCH });
		const gate = await h.world.forge.createComment(pull, "<!-- livespec:gate:define.fffffff -->\n## 🚦 Define gate — waiting for you");
		const request = { id: "gate-define.1", kind: "gate", subject: "gate:define", mode: "blocking", head_sha: h.head, snapshot: { target: "define", failingWaivable: [] }, summary: "s" };
		await h.session.ledger.append(n, { kind: "gate-request", id: `define.${request.id}`, data: { request, surface: { kind: "pull", number: pull }, comment: gate.id } });
		await h.world.setPermission("alice", "write");
		const command = await h.world.postComment(pull, "alice", "/livespec approve");
		await h.session.refresh();
		await pollApprovals(h.session);
		expect(h.session.commandWarnings.join("\n")).toContain(`ignored /livespec comment ${command} by alice: answer with 👍 or 👎 on the gate comment`);
		expect(await gateLedger({ ...h, n }, "gate-answer")).toEqual([]);
	});
});
