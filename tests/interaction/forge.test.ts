import { afterEach, describe, expect, test } from "vitest";
import { defaultGitExec } from "../../src/engine/git-exec.ts";
import type { ChangeState } from "../../src/engine/state-types.ts";
import { createLedger } from "../../src/ledger/index.ts";
import { readOwnRecords } from "../../src/ledger/records.ts";
import { stateFor } from "../helpers/change-state.ts";
import { makeRepo } from "../helpers/repo.ts";
import { cleanupDirs } from "../tools/helpers.ts";
import { filterMarked, parseMarked } from "../../src/forge/markers.ts";
import type { Comment, Forge } from "../../src/forge/types.ts";
import type { ApprovalRequest, RequestKind, RequestMode, RequestOption, RequestSnapshot, Subject } from "../../src/interaction/approver.ts";
import { runChain } from "../../src/interaction/chain.ts";
import { commandAuthors, createForgeApprover, DuplicateRequestError, matchCommands, postGate, type Permission, readPermissions } from "../../src/interaction/forge.ts";
import { commandRequests } from "../../src/interaction/forge-match.ts";
import { contractFields } from "../helpers/briefing.ts";
import { answerComment, type PendingRequest, prepareRequest, readRequests, requestComment } from "../../src/interaction/requests.ts";
import { emptyLedger } from "../helpers/ledger.ts";
import { matchedAnswer } from "../helpers/matched-answer.ts";
import { MemoryWorld } from "../forge/memory-forge.ts";
import { BOT_LOGIN } from "../forge/world.ts";

const DEFINE_LABELS = ["livespec", "livespec:phase/define"];
const HEAD = "f".repeat(40);
const NOW = new Date("2026-01-01T00:00:00.000Z");

type Spec = { kind?: RequestKind; subject: Subject; mode?: RequestMode; options?: RequestOption[]; snapshot?: RequestSnapshot; now?: Date };

function approval(s: Spec): ApprovalRequest {
	const kind = s.kind ?? "gate";
	const snapshot = s.snapshot ?? { target: s.subject.slice(5), failingWaivable: [] };
	const fields = contractFields(kind, s.subject, snapshot, s.options);
	const record = prepareRequest({
		kind,
		subject: s.subject,
		mode: s.mode ?? "blocking",
		...fields,
		head: HEAD,
		body: "body",
		snapshot,
		summary: `Review ${s.subject}`,
		now: s.now ?? NOW,
	});
	return { id: record.id, kind, subject: s.subject, record, change: 1, phase: "define", summary: record.summary, links: [], files: [], mode: record.mode, ...(fields.options ? { options: fields.options } : {}), briefing: fields.briefing };
}

async function setup() {
	const world = new MemoryWorld();
	const n = await world.seedIssue({ title: "per-ip-cap", body: "body", labels: DEFINE_LABELS });
	const approver = createForgeApprover(world.forge, emptyLedger(), n);
	return { world, n, approver };
}

async function pendingOf(world: MemoryWorld, n: number): Promise<PendingRequest[]> {
	return readRequests(filterMarked(await world.forge.listComments(n), BOT_LOGIN).comments).pending;
}

function comment(id: string, author: string, body: string, createdAt: string): Comment {
	return { id, author, body, createdAt, updatedAt: createdAt, version: "cv:1" as Comment["version"] };
}

function pending(subject: Subject, extra: Partial<PendingRequest["data"]> = {}, kind: RequestKind = "gate"): PendingRequest {
	const r = approval({ subject, kind, ...(extra.options ? { options: extra.options } : {}) });
	const data = { ...r.record, ...extra };
	return { id: data.id, subject, kind, mode: data.mode, createdAt: NOW.toISOString(), data };
}

const LATER = "2026-01-01T00:01:00.000Z";
const writers = (...logins: string[]): Map<string, Permission> => new Map(logins.map((l) => [l, "write" as Permission]));

/** The own request comment of `r`, posted when the request was made. */
function posted(r: PendingRequest, i: number): Comment {
	return comment(`r${i}`, BOT_LOGIN, requestComment(r.id, r.data, "instructions"), r.createdAt);
}

/** Matches `thread` (request comments then commands, unless given in another order) with its own marked comments. */
function matchThread(pending: PendingRequest[], commands: Comment[], perms: ReadonlyMap<string, Permission>, thread = [...pending.map(posted), ...commands]) {
	return matchCommands(pending, thread, perms, { marked: filterMarked(thread, BOT_LOGIN).comments });
}

describe("forge adapter", () => {
	test("Pending gate request", async () => {
		const { world, n, approver } = await setup();
		const result = await runChain(["forge"], { forge: approver }, approval({ subject: "gate:plan" }), { onDeferred: async () => {} });
		expect(result).toMatchObject({ status: "pending" });
		const requests = await pendingOf(world, n);
		expect(requests.map((r) => r.subject)).toEqual(["gate:plan"]);
		expect((await world.forge.getIssue(n)).labels).toEqual(DEFINE_LABELS);
	});

	test("Duplicate request refused", async () => {
		const { world, n, approver } = await setup();
		const first = approval({ subject: "gate:plan" });
		await approver.request(first);
		const before = (await world.forge.listComments(n)).length;
		const second = approval({ subject: "gate:plan", now: new Date(NOW.getTime() + 5000) });
		const refusal = approver.request(second);
		await expect(refusal).rejects.toBeInstanceOf(DuplicateRequestError);
		await expect(refusal).rejects.toThrow(first.record.id);
		expect((await world.forge.listComments(n)).length).toBe(before);
	});

	test("Approve by a writer", async () => {
		const { world, n, approver } = await setup();
		const r = approval({ subject: "gate:define" });
		await approver.request(r);
		await world.setPermission("alice", "write");
		await world.postComment(n, "alice", "/livespec approve looks good");
		const answer = await matchedAnswer(world.forge, n, r.record.id);
		expect(answer).toMatchObject({ status: "answered", outcome: "approved_with_notes", notes: "looks good", by: "alice", adapter: "forge" });
	});

	test("Command without write access ignored", () => {
		const out = matchThread([pending("gate:define")], [comment("9", "bob", "/livespec approve", LATER)], new Map([["bob", "read"]]));
		expect(out.matches).toEqual([]);
		expect(out.warnings).toHaveLength(1);
		expect(out.warnings[0]).toContain("lacks write access");
	});

	test("Command before the request ignored", () => {
		const gate = pending("gate:define");
		const early = comment("9", "alice", "/livespec approve", "2025-12-31T23:59:00.000Z");
		const out = matchThread([gate], [early], writers("alice"), [early, posted(gate, 0)]);
		expect(out.matches).toEqual([]);
		expect(out.warnings).toEqual([`ignored /livespec comment 9 by alice: it was created before the request ${gate.id}`]);
	});

	test("a command before an older closed request is not warned", async () => {
		const { world, n, approver } = await setup();
		await world.setPermission("alice", "write");
		await world.postComment(n, "alice", "/livespec changes too early");
		const define = approval({ subject: "gate:define" });
		await approver.request(define);
		await world.postComment(n, "alice", "/livespec approve");
		const polled = await matchedAnswer(world.forge, n, define.record.id);
		if (!polled) throw new Error("not answered");
		await world.postComment(n, BOT_LOGIN, answerComment(define.record.id, { request: define.record, answer: polled, verdict: "valid" }));
		const late = await world.postComment(n, "alice", "/livespec approve");
		await approver.request(approval({ subject: "gate:plan", now: new Date(NOW.getTime() + 5000) }));

		const all = await world.forge.listComments(n);
		const marked = filterMarked(all, BOT_LOGIN).comments;
		const out = matchCommands(readRequests(marked).pending, all, writers("alice"), { marked });
		expect(out.matches).toEqual([]);
		// Only the command after the closed define request is warned; the historical ones stay silent.
		expect(out.warnings).toEqual([expect.stringContaining(`ignored /livespec comment ${late} by alice: it was created before the request`)]);
	});

	test("command between two pending requests, before its target, is warned", () => {
		const question = pending("question:Q3", { mode: "async", snapshot: { id: "Q3", text: "x" } }, "question");
		const gate = { ...pending("gate:define"), id: "gate-define.later" };
		gate.data = { ...gate.data, id: gate.id };
		const early = comment("9", "alice", "/livespec approve", LATER);
		const out = matchThread([question, gate], [early], writers("alice"), [posted(question, 0), early, posted(gate, 1)]);
		expect(out.matches).toEqual([]);
		expect(out.warnings[0]).toContain("created before the request gate-define.later");
	});

	test("choose on a pending question with candidates is ignored", () => {
		const options = [{ id: "A", label: "redis" }, { id: "B", label: "memory" }];
		const q = pending("question:Q3", { options, snapshot: { id: "Q3", text: "which store?" } }, "question");
		const out = matchThread([q], [comment("9", "alice", "/livespec choose A", LATER)], writers("alice"));
		expect(out.matches).toEqual([]);
		expect(out.warnings).toEqual([expect.stringContaining("no pending request it can answer")]);
	});

	test("A --changes answer is not matched and warns with the removal message", () => {
		const q = pending("question:Q2", { snapshot: { id: "Q2", text: "limits?" } }, "question");
		const body = "/livespec answer Q2 use per-user limits --changes rate-limit/Requirement: Per-IP cap";
		const out = matchThread([q], [comment("9", "alice", body, LATER)], writers("alice"));
		expect(out.matches).toEqual([]);
		expect(out.warnings).toEqual([expect.stringContaining("--changes was removed")]);
	});

	test("approve with a pending stuck and an async question is ambiguous only between gate-like requests", () => {
		const stuck = pending("stuck:S1", { options: [{ id: "A", label: "a" }, { id: "B", label: "b" }] }, "stuck");
		const question = pending("question:Q3", { mode: "async", snapshot: { id: "Q3", text: "x" } }, "question");
		const gate = pending("gate:plan");
		const approve = [comment("9", "alice", "/livespec approve", LATER)];

		const one = matchThread([stuck, question, gate], approve, writers("alice"));
		expect(one.matches.map((m) => m.request.subject)).toEqual(["gate:plan"]);
		expect(one.warnings).toEqual([]);

		const amend = pending("amend:1");
		const two = matchThread([stuck, question, gate, amend], approve, writers("alice"));
		expect(two.matches).toEqual([]);
		expect(two.warnings[0]).toContain("ambiguous between gate:plan, amend:1");

		const none = matchThread([stuck, question], approve, writers("alice"));
		expect(none.matches).toEqual([]);
		expect(none.warnings[0]).toContain("approve cannot answer stuck:S1");
	});

	test("approve with failing waivable checks is ignored with a waive hint", () => {
		const gate = pending("gate:plan", { options: [{ id: "waive", label: "waive size-limits" }], snapshot: { target: "plan", failingWaivable: ["size-limits"] } });
		const out = matchThread([gate], [comment("9", "alice", "/livespec approve", LATER)], writers("alice"));
		expect(out.matches).toEqual([]);
		expect(out.warnings[0]).toContain("choose waive");
		const waived = matchThread([gate], [comment("10", "alice", "/livespec choose waive", LATER)], writers("alice"));
		expect(waived.matches[0]?.answer).toMatchObject({ outcome: "approved", choice: "waive" });
	});

	test("choose of a named gate option with failing waivable checks is ignored with a waive hint", () => {
		const options = [{ id: "waive", label: "waive size-limits" }, { id: "accept", label: "accept the dependency" }];
		const gate = pending("gate:new-dependency", { options, snapshot: { target: "new-dependency", failingWaivable: ["size-limits"] } });
		const out = matchThread([gate], [comment("9", "alice", "/livespec choose accept", LATER)], writers("alice"));
		expect(out.matches).toEqual([]);
		expect(out.warnings[0]).toContain("choose waive");
	});

	test("set on an amendment applies only to the amended unit", () => {
		const amend = pending("amend:1", { snapshot: { action: "edit", unit: "U2", records: [] } });
		const thread = [
			comment("9", "alice", "/livespec set U1 difficulty high", LATER),
			comment("10", "alice", "/livespec set U2 difficulty low", LATER),
			comment("11", "alice", "/livespec approve", LATER),
		];
		const out = matchThread([amend], thread, writers("alice"));
		expect(out.matches[0]?.answer.overrides).toEqual([{ unit: "U2", difficulty: "low" }]);
		expect(out.warnings).toEqual([expect.stringContaining("U1 is not in amend:1")]);
	});

	test("set on a drop amendment is ignored with a warning", () => {
		const amend = pending("amend:1", { snapshot: { action: "drop", unit: "U2", records: [] } });
		const out = matchThread([amend], [comment("9", "alice", "/livespec set U2 tags a", LATER), comment("10", "alice", "/livespec approve", LATER)], writers("alice"));
		expect(out.matches[0]?.answer.overrides).toBeUndefined();
		expect(out.warnings).toEqual([expect.stringContaining("U2 is not in amend:1")]);
	});

	test("getPermission is called once per author", async () => {
		const { world, n } = await setup();
		const calls: string[] = [];
		const counting: Forge = new Proxy(world.forge, {
			get(target, prop, receiver) {
				if (prop === "getPermission") return async (login: string) => (calls.push(login), target.getPermission(login));
				return Reflect.get(target, prop, receiver);
			},
		});
		const approver = createForgeApprover(counting, emptyLedger(), n);
		const r = approval({ subject: "gate:define" });
		await approver.request(r);
		await world.setPermission("alice", "read");
		await world.postComment(n, "alice", "/livespec approve");
		await world.postComment(n, "alice", "/livespec approve again");
		await world.postComment(n, "bob", "/livespec dismiss");
		await matchedAnswer(counting, n, r.record.id);
		expect(calls).toEqual(["alice", "bob"]);
	});

	test("the matched answer is returned", async () => {
		const { world, n, approver } = await setup();
		const r = approval({ subject: "gate:define" });
		await approver.request(r);
		expect(await matchedAnswer(world.forge, n, r.record.id)).toBeUndefined();
		await world.setPermission("alice", "admin");
		const id = await world.postComment(n, "alice", "/livespec changes tighten the proposal");
		const answer = await matchedAnswer(world.forge, n, r.record.id);
		expect(answer).toMatchObject({ status: "answered", outcome: "changes_requested", notes: "tighten the proposal", answerComment: { id, author: "alice" } });
	});

	test("request comment round-trips the prepared record", async () => {
		const { world, n, approver } = await setup();
		const r = approval({ subject: "gate:plan", options: [{ id: "waive", label: "waive size-limits" }], snapshot: { target: "plan", failingWaivable: ["size-limits"] } });
		await approver.request(r);
		const [posted] = await world.forge.listComments(n);
		const parsed = parseMarked(posted?.body ?? "");
		expect(parsed?.kind).toBe("request");
		expect(parsed?.id).toBe(r.record.id);
		expect({ ...(parsed?.data as object), id: parsed?.id }).toEqual(r.record);
		expect(posted?.body).toContain("/livespec choose <option-id> [notes]");
		expect(posted?.body).toContain("`/livespec choose waive [notes]`");
		expect(posted?.body).toContain("## Decision needed: approve the plan gate on #1");
		expect(posted?.body).toContain("Review gate:plan");
	});

	test("Briefing stored with the request", async () => {
		const { world, n, approver } = await setup();
		const briefing = { summary: "Units are small.", recommended: "waive", rationale: "The size check is noisy.", author: "agent" as const };
		const base = approval({ subject: "gate:plan", options: [{ id: "waive", label: "waive size-limits" }], snapshot: { target: "plan", failingWaivable: ["size-limits"] } });
		const record = { ...base.record, briefing };
		const r = { ...base, record, briefing };
		await approver.request(r);
		const [posted] = await world.forge.listComments(n);
		const parsed = parseMarked(posted?.body ?? "");
		expect(parsed?.kind).toBe("request");
		expect(parsed?.id).toBe(r.record.id);
		expect({ ...(parsed?.data as object), id: parsed?.id }).toEqual(r.record);
		expect((parsed?.data as { briefing?: unknown }).briefing).toEqual(briefing);
		expect(posted?.body).toContain("> Units are small.");
		// Exactly one marker, livespec's own.
		expect(posted?.body.match(/<!--/g)).toHaveLength(1);
	});

	test("an ambiguous command stays ignored after one of its targets is answered", async () => {
		const { world, n, approver } = await setup();
		const plan = approval({ subject: "gate:plan" });
		const amend = approval({ subject: "amend:1", now: new Date(NOW.getTime() + 1000) });
		await approver.request(plan);
		await approver.request(amend);
		await world.setPermission("alice", "write");
		await world.postComment(n, "alice", "/livespec approve");
		const answered = { status: "answered" as const, outcome: "approved" as const, notes: "", by: "alice", at: "t", adapter: "in-session" as const };
		await world.postComment(n, BOT_LOGIN, answerComment(amend.record.id, { request: amend.record, answer: answered, verdict: "valid" }));

		const all = await world.forge.listComments(n);
		const marked = filterMarked(all, BOT_LOGIN).comments;
		const out = matchCommands(readRequests(marked).pending, all, writers("alice"), { marked });
		expect(out.matches).toEqual([]);
		expect(out.warnings[0]).toContain("ambiguous between gate:plan, amend:1");
		expect(await matchedAnswer(world.forge, n, plan.record.id)).toBeUndefined();
	});

	test("a command after its target was answered in the same pass is warned", () => {
		const gate = pending("gate:define");
		const out = matchThread([gate], [comment("9", "alice", "/livespec approve", LATER), comment("10", "bob", "/livespec changes no", LATER)], writers("alice", "bob"));
		expect(out.matches).toHaveLength(1);
		expect(out.warnings).toEqual([expect.stringContaining("already answered by 9")]);
	});

	test("a command for a request answered by an earlier poll is warned", async () => {
		const { world, n, approver } = await setup();
		const r = approval({ subject: "gate:define" });
		await approver.request(r);
		await world.setPermission("alice", "write");
		await world.setPermission("bob", "write");
		const first = await world.postComment(n, "alice", "/livespec approve");
		await world.postComment(n, "bob", "/livespec changes no");
		const polled = await matchedAnswer(world.forge, n, r.record.id);
		if (!polled) throw new Error("not answered");
		await world.postComment(n, BOT_LOGIN, answerComment(r.record.id, { request: r.record, answer: polled, verdict: "valid" }));
		const all = await world.forge.listComments(n);
		const marked = filterMarked(all, BOT_LOGIN).comments;
		const out = matchCommands(readRequests(marked).pending, all, writers("alice", "bob"), { marked });
		expect(out.matches).toEqual([]);
		expect(out.warnings).toEqual([expect.stringContaining(`already answered by ${first}`)]);
	});

	test("a command before the earliest pending request is not warned again", async () => {
		const { world, n, approver } = await setup();
		const define = approval({ subject: "gate:define" });
		await approver.request(define);
		await world.setPermission("alice", "write");
		await world.setPermission("bob", "write");
		const first = await world.postComment(n, "alice", "/livespec approve");
		const late = await world.postComment(n, "bob", "/livespec approve");
		const polled = await matchedAnswer(world.forge, n, define.record.id);
		if (!polled) throw new Error("not answered");
		await world.postComment(n, BOT_LOGIN, answerComment(define.record.id, { request: define.record, answer: polled, verdict: "valid" }));
		await approver.request(approval({ subject: "gate:plan", now: new Date(NOW.getTime() + 5000) }));

		const all = await world.forge.listComments(n);
		const marked = filterMarked(all, BOT_LOGIN).comments;
		const pendingNow = readRequests(marked).pending;
		const { perms } = await readPermissions(world.forge, commandAuthors(all, pendingNow));
		const out = matchCommands(pendingNow, all, perms, { marked });
		expect(out.matches).toEqual([]);
		// Outside the window the poll reads (after the earliest pending request), so it is not re-warned on every poll.
		expect(out.warnings).toEqual([]);
		expect([first, late]).toHaveLength(2);
	});

	test("command warnings are capped at five lines plus a count of the rest", () => {
		const gate = pending("gate:define");
		const bad = Array.from({ length: 8 }, (_, i) => comment(`${10 + i}`, "bob", "/livespec approve", LATER));
		const out = matchThread([gate], bad, new Map([["bob", "read"]]));
		expect(out.warnings).toHaveLength(6);
		expect(out.warnings.slice(0, 5).every((w) => w.includes("lacks write access"))).toBe(true);
		expect(out.warnings[5]).toBe("+3 more ignored /livespec comments");
	});

	test("command authors are read only after the earliest pending request", async () => {
		const { world, n, approver } = await setup();
		await world.postComment(n, "carol", "/livespec approve");
		const r = approval({ subject: "gate:define" });
		await approver.request(r);
		await world.postComment(n, "alice", "/livespec approve");
		const all = await world.forge.listComments(n);
		const marked = filterMarked(all, BOT_LOGIN).comments;
		expect(commandAuthors(all, readRequests(marked).pending)).toEqual(["alice"]);
	});

	test("a failing permission lookup counts as no access and spares other authors", async () => {
		const failing = { getPermission: async (login: string): Promise<Permission> => {
			if (login === "eve") throw new Error("boom");
			return "write";
		} };
		const read = await readPermissions(failing, ["eve", "alice"]);
		expect(read.perms.get("eve")).toBe("none");
		expect(read.perms.get("alice")).toBe("write");
		expect(read.warnings).toEqual([expect.stringContaining("eve")]);
		const gate = pending("gate:define");
		const out = matchThread([gate], [comment("9", "eve", "/livespec changes x", LATER), comment("10", "alice", "/livespec approve", LATER)], read.perms);
		expect(out.matches[0]?.answer).toMatchObject({ by: "alice", outcome: "approved" });
	});

	test("Duplicate request refused while the subject is applying", async () => {
		const { world, n, approver } = await setup();
		const first = approval({ subject: "gate:plan" });
		await approver.request(first);
		const answered = { status: "answered" as const, outcome: "approved" as const, notes: "", by: "alice", at: "t", adapter: "in-session" as const };
		await world.postComment(n, BOT_LOGIN, answerComment(first.record.id, { request: first.record, answer: answered, verdict: "valid" }));
		const before = (await world.forge.listComments(n)).length;
		const second = approval({ subject: "gate:plan", now: new Date(NOW.getTime() + 5000) });
		await expect(approver.request(second)).rejects.toThrow(first.record.id);
		expect((await world.forge.listComments(n)).length).toBe(before);
	});
});

describe("class commands", () => {
	test("a class command is warned as unparseable and answers nothing", () => {
		const q = pending("question:Q2", {}, "question");
		const thread = [posted(q, 0), comment("c1", "alice", "/livespec class Q2 non-blocking", LATER)];
		const out = matchCommands([q], thread, new Map([["alice", "write" as Permission]]), { marked: filterMarked(thread, BOT_LOGIN).comments });
		expect(out.matches).toEqual([]);
		expect(out.warnings).toEqual([expect.stringContaining('cannot be parsed (unknown command "class")')]);
	});

	test("an answer with --class answers nothing", () => {
		const q = pending("question:Q2", {}, "question");
		const thread = [posted(q, 0), comment("c1", "alice", "/livespec answer Q2 per-user --class blocking", LATER)];
		const out = matchCommands([q], thread, new Map([["alice", "write" as Permission]]), { marked: filterMarked(thread, BOT_LOGIN).comments });
		expect(out.matches).toEqual([]);
		expect(out.warnings).toEqual([expect.stringContaining("--class was removed")]);
	});

	test("a forge answer carries no questionClass", () => {
		const q = pending("question:Q2", {}, "question");
		const thread = [posted(q, 0), comment("c1", "alice", "/livespec answer Q2 per-user", LATER)];
		const out = matchCommands([q], thread, new Map([["alice", "write" as Permission]]), { marked: filterMarked(thread, BOT_LOGIN).comments });
		expect(out.matches[0]?.answer).toMatchObject({ answer: "per-user" });
		expect(out.matches[0]?.answer).not.toHaveProperty("questionClass");
	});
});

describe("postGate", () => {
	async function gateSetup() {
		const root = await makeRepo();
		const world = new MemoryWorld();
		const n = await world.seedIssue({ title: "per-ip-cap", body: "body", labels: DEFINE_LABELS });
		const ledger = createLedger(defaultGitExec, root);
		return { root, world, n, ledger };
	}

	type Setup = Awaited<ReturnType<typeof gateSetup>>;

	/** The change state the snapshot would read now: records, requests and own gate comments. */
	async function stateOf(g: Setup, overrides: Partial<ChangeState> = {}): Promise<ChangeState> {
		const read = await readOwnRecords(g.world.forge, g.ledger, g.n, { login: BOT_LOGIN });
		const base = stateFor("define", { marked: read.records, requests: readRequests(read.records), gateComments: read.gateComments });
		return { ...base, issue: { ...base.issue, number: g.n }, ...overrides };
	}

	afterEach(async () => {
		await cleanupDirs();
	});

	test("posts one gate comment and one gate-request, no request comment", async () => {
		const g = await gateSetup();
		const request = approval({ subject: "gate:define" });
		const posted = await postGate(g.world.forge, g.ledger, await stateOf(g), request);
		expect(posted.surface).toEqual({ kind: "issue", number: g.n });
		const comments = await g.world.forge.listComments(g.n);
		expect(comments).toHaveLength(1);
		expect(comments[0]?.id).toBe(posted.commentId);
		expect(comments[0]?.body.startsWith("<!-- livespec:gate:define.fffffff -->\n## 🚦 Define gate — waiting for you")).toBe(true);
		const entries = (await g.ledger.read(g.n)).entries.filter((e) => e.kind === "gate-request");
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ id: `define.${request.id}`, data: { request: request.record, surface: posted.surface, comment: posted.commentId } });
		const read = await readOwnRecords(g.world.forge, g.ledger, g.n, { login: BOT_LOGIN });
		expect(readRequests(read.records).pending.map((r) => r.id)).toEqual([request.id]);
		expect(read.records.some((r) => r.kind === "request" && r.source === "forge")).toBe(false);
	});

	test("an orphan gate comment is settled superseded before the new one is posted", async () => {
		const g = await gateSetup();
		const orphan = await g.world.forge.createComment(g.n, "<!-- livespec:gate:define.1234567 -->\n## 🚦 Define gate — waiting for you\nbody");
		const posted = await postGate(g.world.forge, g.ledger, await stateOf(g), approval({ subject: "gate:define" }));
		const body = await g.world.commentBodyOf(orphan.id);
		expect(body.split("\n").slice(0, 2)).toEqual(["<!-- livespec:gate:define.1234567 -->", "## ⚪ Define gate — superseded"]);
		expect(body).toContain("Superseded: no request record");
		expect(posted.commentId).not.toBe(orphan.id);
		expect((await g.world.forge.listComments(g.n)).map((c) => c.id)).toEqual([orphan.id, posted.commentId]);
	});

	test("an own gate comment of another target that no gate-request names is an orphan: settled, then the new gate posts", async () => {
		const g = await gateSetup();
		const other = await g.world.forge.createComment(g.n, "<!-- livespec:gate:plan.1234567 -->\n## 🚦 Plan gate — waiting for you\nbody");
		const posted = await postGate(g.world.forge, g.ledger, await stateOf(g), approval({ subject: "gate:define" }));
		expect(await g.world.commentBodyOf(other.id)).toContain("## ⚪ Plan gate — superseded");
		expect((await g.world.forge.listComments(g.n)).map((c) => c.id)).toEqual([other.id, posted.commentId]);
	});

	test("the ledger is fetched before the pending gate is decided", async () => {
		const g = await gateSetup();
		const calls: string[] = [];
		const watched = { ...g.ledger, sync: async (n: number) => (calls.push("sync"), g.ledger.sync(n)), read: async (n: number) => (calls.push("read"), g.ledger.read(n)) };
		await postGate(g.world.forge, watched, await stateOf(g), approval({ subject: "gate:define" }));
		expect(calls.slice(0, 2)).toEqual(["sync", "read"]);
	});

	test("a gate already answered in the ledger no longer holds the surface, even for a stale state", async () => {
		const g = await gateSetup();
		const stale = await stateOf(g);
		const first = approval({ subject: "gate:define", now: new Date("2026-01-01T00:00:00.000Z") });
		await postGate(g.world.forge, g.ledger, stale, first);
		const answered = { status: "answered", outcome: "approved", notes: "", by: "alice", at: "t", adapter: "forge" };
		await g.ledger.append(g.n, { kind: "gate-answer", id: `define.${first.id}`, data: { request: first.record, answer: answered, verdict: "valid" } });
		const second = approval({ subject: "gate:new-dependency", now: new Date("2026-01-01T00:00:05.000Z") });
		await expect(postGate(g.world.forge, g.ledger, stale, second)).resolves.toMatchObject({ surface: { kind: "issue", number: g.n } });
	});

	test("a pending prose gate on the surface refuses and names it", async () => {
		const g = await gateSetup();
		const first = approval({ subject: "gate:new-dependency", now: new Date("2026-01-01T00:00:00.000Z") });
		await postGate(g.world.forge, g.ledger, await stateOf(g), first);
		const before = (await g.world.forge.listComments(g.n)).length;
		const refusal = postGate(g.world.forge, g.ledger, await stateOf(g), approval({ subject: "gate:define", now: new Date("2026-01-01T00:00:05.000Z") }));
		await expect(refusal).rejects.toBeInstanceOf(DuplicateRequestError);
		await expect(refusal).rejects.toThrow(first.id);
		await expect(refusal).rejects.toThrow(/gate comment/);
		expect((await g.world.forge.listComments(g.n)).length).toBe(before);
		expect((await g.ledger.read(g.n)).entries.filter((e) => e.kind === "gate-request")).toHaveLength(1);
	});

	test("two sessions posting at once: the later comment is settled superseded and refused", async () => {
		const g = await gateSetup();
		const stale = await stateOf(g);
		const first = approval({ subject: "gate:define", now: new Date("2026-01-01T00:00:00.000Z") });
		const second = approval({ subject: "gate:define", now: new Date("2026-01-01T00:00:05.000Z") });
		// Session B has decided to post (ledger empty, no orphan) when session A posts and records its gate, right before B writes its comment.
		let posted: { commentId: string } | undefined;
		const sessionB = new Proxy(g.world.forge, {
			get: (target, prop, receiver) =>
				prop === "createComment"
					? async (...args: Parameters<Forge["createComment"]>) => {
							posted ??= await postGate(g.world.forge, g.ledger, stale, first);
							return target.createComment(...args);
						}
					: Reflect.get(target, prop, receiver),
		});
		const refusal = postGate(sessionB, g.ledger, stale, second);
		await expect(refusal).rejects.toBeInstanceOf(DuplicateRequestError);
		await expect(refusal).rejects.toThrow(first.id);
		await expect(refusal).rejects.toThrow(/at the same time/);
		const comments = await g.world.forge.listComments(g.n);
		expect(comments).toHaveLength(2);
		expect(comments[0]?.id).toBe(posted?.commentId);
		expect(comments[0]?.body).toContain("🚦");
		expect(comments[1]?.body).toContain("Superseded: another gate is pending");
		expect((await g.ledger.read(g.n)).entries.filter((e) => e.kind === "gate-request")).toHaveLength(1);
	});

	test("a ship gate goes on the open pull request", async () => {
		const g = await gateSetup();
		const pull = await g.world.seedPullRequest({ head: "livespec/per-ip-cap" });
		const state = await stateOf(g, { pr: { number: pull, state: "open", merged: false, draft: false } });
		const posted = await postGate(g.world.forge, g.ledger, state, approval({ subject: "gate:ship" }));
		expect(posted.surface).toEqual({ kind: "pull", number: pull });
		expect(await g.world.forge.listComments(g.n)).toEqual([]);
		expect((await g.world.forge.listComments(pull)).map((c) => c.id)).toEqual([posted.commentId]);
		expect((await g.ledger.read(g.n)).entries[0]).toMatchObject({ kind: "gate-request", data: { surface: { kind: "pull", number: pull } } });
	});
});

describe("commands and prose gates (approver-adapters \"Forge command comments\")", () => {
	afterEach(async () => {
		await cleanupDirs();
	});

	/** A define prose gate posted through `postGate`, then `commands` by writers; the records as the poll reads them. */
	async function proseThread(commands: [author: string, body: string][], before: [author: string, body: string][] = []) {
		const root = await makeRepo();
		const world = new MemoryWorld();
		const n = await world.seedIssue({ title: "per-ip-cap", body: "body", labels: DEFINE_LABELS });
		const ledger = createLedger(defaultGitExec, root);
		for (const [author, body] of before) await world.postComment(n, author, body);
		const read = await readOwnRecords(world.forge, ledger, n, { login: BOT_LOGIN });
		const base = stateFor("define", { marked: read.records, requests: readRequests(read.records), gateComments: read.gateComments });
		await postGate(world.forge, ledger, { ...base, issue: { ...base.issue, number: n } }, approval({ subject: "gate:define" }));
		for (const [author, body] of commands) await world.postComment(n, author, body);
		const all = await world.forge.listComments(n);
		const { records } = await readOwnRecords(world.forge, ledger, n, { login: BOT_LOGIN, comments: all });
		return { world, all, marked: records, pending: readRequests(records).pending };
	}

	test("Command on a prose gate", async () => {
		const t = await proseThread([["alice", "/livespec approve"]]);
		expect(t.pending.map((p) => p.subject)).toEqual(["gate:define"]);
		const out = matchCommands(t.pending, t.all, writers("alice"), { marked: t.marked });
		expect(out.matches).toEqual([]);
		expect(out.warnings).toEqual([expect.stringContaining("answer with 👍 or 👎 on the gate comment")]);
	});

	test("commandAuthors reads no permission for commands while only a prose gate is pending", async () => {
		const t = await proseThread([["carol", "/livespec approve"]], [["bob", "/livespec approve"]]);
		const commandable = commandRequests(t.pending, t.marked);
		expect(commandable).toEqual([]);
		let calls = 0;
		const counting: Pick<Forge, "getPermission"> = { getPermission: async () => (calls++, "write") };
		await readPermissions(counting, commandAuthors(t.all, commandable));
		expect(calls).toBe(0);
	});

	test("Approve by a writer (legacy request gate)", async () => {
		const { world, n, approver } = await setup();
		const r = approval({ subject: "gate:define" });
		await approver.request(r);
		await world.setPermission("alice", "write");
		await world.postComment(n, "alice", "/livespec approve looks good");
		const polled = await matchedAnswer(world.forge, n, r.record.id);
		expect(polled).toMatchObject({ outcome: "approved_with_notes", notes: "looks good", by: "alice" });
	});
});
