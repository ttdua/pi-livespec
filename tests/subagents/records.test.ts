// Tests of the dispatch and finding-summary records and the queries over them.
import { describe, expect, it } from "vitest";
import type { LedgerKind } from "../../src/core/record-kinds.ts";
import type { AppendInput } from "../../src/ledger/entry.ts";
import { projectedGate } from "../helpers/gate-entries.ts";
import { ledgerRecord } from "../helpers/ledger.ts";
import { agg, aggregate } from "../review/review-fixtures.ts";
import { implemented } from "./helpers.ts";
import { answeredFindingKeys } from "../../src/subagents/records.ts";
import { isDispatchData } from "../../src/subagents/validate.ts";
import { type MarkedComment, parseMarked, writeMarked } from "../../src/forge/markers.ts";
import {
	aggregateFinding,
	changeReviewDoneAt,
	completedReviewAt,
	completedUnitRounds,
	reviewStepDoneAt,
	computeCompleted,
	current,
	dispatchComment,
	type FindingSummaryData,
	findingKey,
	gatesShownKeys,
	findingSummaryComment,
	invalidRecords,
	isFallbackChild,
	pendingQuestionFor,
	pendingQuestionOf,
	questionsAsked,
	latestDispatch,
	pendingQuestion,
	rebuttalComment,
	rebuttalItems,
	rebuttedKeys,
	unresolvedBlocking,
	unshownSystemFindings,
	changeLevelFindings,
	pullRequestFeedbackKeys,
	tickBlocking,
} from "../../src/subagents/records.ts";
import { isSummaryData } from "../../src/subagents/validate.ts";
import { needsContextCount, nextAttempt, nextRound } from "../../src/subagents/run-record.ts";
import type { Finding } from "../../src/subagents/roles.ts";

let counter = 0;
function mark(body: string | AppendInput): MarkedComment {
	if (typeof body !== "string") return ledgerRecord(body as AppendInput & { kind: LedgerKind });
	const p = parseMarked(body);
	if (!p) throw new Error("not marked");
	return { source: "forge", ref: `c${++counter}`, kind: p.kind, id: p.id, author: "me", data: p.data };
}

const finding = (over: Partial<Finding> = {}): Finding => ({
	severity: "WARNING", kind: "defect", location: "a.ts:1", evidence: "e", fix: "f", scope: "unit", ...over,
});

function summary(over: Partial<FindingSummaryData> = {}): MarkedComment {
	return mark(findingSummaryComment({
		role: "reviewer", subject: "unit", unit: "U1", round: 1, status: "DONE", advisory: false, head: "h1", packet: "p",
		sources_used: [], required: [], completed: true, agentSource: "s", requested: { thinking: "low" }, effective: {},
		findings: [], ...over,
	}));
}

describe("records", () => {
	it("dispatch marker kind registered", () => {
		const input = dispatchComment({
			role: "implementer", unit: "U1", attempt: 1, packet: "p", agentSource: "s", requested: { thinking: "low" }, effective: {},
			status: "DONE", commits: ["a"], notes: "n", discoveries: ["d"], sources_used: [],
		});
		expect(input.kind).toBe("dispatch");
		expect(() => writeMarked(input.kind, "dispatch.U1", {})).toThrow(/live in the ledger/);
		expect(latestDispatch([mark(input)], "U1")?.discoveries).toEqual(["d"]);
	});

	it("blocked round resolves nothing", () => {
		const r1 = summary({ findings: [finding()] });
		const r2 = summary({ round: 2, status: "BLOCKED", completed: false });
		expect(unresolvedBlocking([r1, r2], "U1", new Set(), new Set())).toHaveLength(1);
	});

	it("later completed round resolves findings it no longer reports", () => {
		const r1 = summary({ findings: [finding()] });
		const r2 = summary({ round: 2 });
		expect(unresolvedBlocking([r1, r2], "U1", new Set(), new Set())).toEqual([]);
	});

	it("advisory unit review not blocking", () => {
		const r = summary({ advisory: true, findings: [finding({ severity: "CRITICAL" })] });
		expect(unresolvedBlocking([r], "U1", new Set(), new Set())).toEqual([]);
	});

	it("rebutted warning resolved", () => {
		const r = summary({ findings: [finding()] });
		const rebut = mark(rebuttalComment({ rebuts: r.ref, items: [{ index: 0, reason: "r", evidence: "e" }] }));
		expect(unresolvedBlocking([r, rebut], "U1", new Set(), new Set())).toEqual([]);
	});

	it("I4: a rebuttal naming the `from` alias of a migrated summary resolves it", () => {
		const r = { ...summary({ findings: [finding()] }), from: "501" };
		const rebut = mark(rebuttalComment({ rebuts: "501", items: [{ index: 0, reason: "r", evidence: "e" }] }));
		expect(unresolvedBlocking([r, rebut], "U1", new Set(), new Set())).toEqual([]);
		expect([...rebuttedKeys([r, rebut])]).toEqual([`${r.ref}:0`]);
	});

	it("I4: concurrent rebuttals of different indices of one summary both count", () => {
		const r = summary({ findings: [finding(), finding({ location: "b.ts:2" })] });
		const one = mark(rebuttalComment({ rebuts: r.ref, items: [{ index: 0, reason: "r", evidence: "e" }] }));
		const two = mark(rebuttalComment({ rebuts: r.ref, items: [{ index: 1, reason: "r", evidence: "e" }] }));
		expect(unresolvedBlocking([r, one, two], "U1", new Set(), new Set())).toEqual([]);
		expect([...rebuttalItems([r, one, two]).get(r.ref)!.keys()].sort()).toEqual([0, 1]);
	});

	it("missed-context not resolvable by rebuttal", () => {
		const r = summary({ findings: [finding({ kind: "missed-context", severity: "SUGGESTION" })] });
		const rebut = mark(rebuttalComment({ rebuts: r.ref, items: [{ index: 0, reason: "r", evidence: "e" }] }));
		expect(unresolvedBlocking([r, rebut], "U1", new Set(), new Set())).toHaveLength(1);
	});

	it("needs-decision resolved after answer, out-of-scope after a gate", () => {
		const r = summary({ findings: [finding({ scope: "needs-decision" }), finding({ scope: "out-of-scope", location: "b.ts:2" })] });
		expect(unresolvedBlocking([r], "U1", new Set(), new Set())).toHaveLength(2);
		const left = unresolvedBlocking([r], "U1", new Set([findingKey(r.ref, 0)]), new Set([findingKey(r.ref, 1)]));
		expect(left).toEqual([]);
	});

	it("lane head accepted as second parent", () => {
		const r = summary({ head: "lane1" });
		expect(completedReviewAt([r], "U1", ["merge", "lane1"])).toBe(true);
		expect(completedReviewAt([r], "U1", ["merge"])).toBe(false);
	});

	it("incomplete review does not count", () => {
		const r = summary({ status: "NEEDS_CONTEXT", completed: false, head: "h1" });
		expect(completedReviewAt([r], "U1", ["h1"])).toBe(false);
	});

	it("a system summary is no review, no round, and no later review resolves it", () => {
		const v = summary({ system: "files-violation", completed: true, findings: [finding({ scope: "out-of-scope", kind: "files-violation" })] });
		expect(completedReviewAt([v], "U1", ["h1"])).toBe(false);
		expect(reviewStepDoneAt([v], "U1", ["h1"], false)).toBe(false);
		expect(completedUnitRounds([v], "U1")).toBe(0);
		expect(nextRound([v], "reviewer", "U1", "unit")).toBe(1);
		const later = summary({ round: 2, findings: [] });
		expect(unresolvedBlocking([v, later], "U1", new Set(), new Set())).toEqual([]);
		expect(unresolvedBlocking([v], "U1", new Set(), new Set())).toEqual([]);
	});

	it("a malformed system field is invalid and never treated as a system summary", () => {
		for (const bad of [false, true, "other", 1, null]) {
			const m = summary({ system: bad as never, findings: [finding({ severity: "CRITICAL" })] });
			expect(invalidRecords([m])).toHaveLength(1);
			expect(unresolvedBlocking([m], "U1", new Set(), new Set())).toEqual([]);
		}
		const ok = summary({ findings: [finding({ severity: "CRITICAL" })] });
		expect(unresolvedBlocking([ok], "U1", new Set(), new Set())).toHaveLength(1);
	});

	it("a system summary has its own marker identity, so a later review does not supersede it", () => {
		const v = summary({ system: "files-violation", round: 1, findings: [finding({ scope: "out-of-scope", kind: "files-violation" })] });
		const review = summary({ round: 1 });
		expect(v.id).not.toBe(review.id);
		expect(unshownSystemFindings([v, review], new Set())).toHaveLength(1);
	});

	it("computeCompleted needs status and every required source", () => {
		expect(computeCompleted({ status: "DONE", sources_used: ["a", "b"] }, ["a"])).toBe(true);
		expect(computeCompleted({ status: "DONE", sources_used: [] }, ["a"])).toBe(false);
		expect(computeCompleted({ status: "BLOCKED", sources_used: ["a"] }, ["a"])).toBe(false);
	});
});

describe("verifier and aggregate records", () => {
	const aggregateFindings = [{ ...finding({ location: "src/u1.ts:1", severity: "CRITICAL" }), from: ["c9"], needsDecision: false, route: "unit" as const, routeUnit: "U1", verify: "required" as const }];
	const aggregate = (over: Partial<FindingSummaryData> = {}) =>
		mark({ kind: "finding-summary", id: "finding-summary.change.review.1", data: {
			role: "reviewer", subject: "change", round: 1, status: "DONE", advisory: false, head: "h1", packet: "p", sources_used: [], required: [], completed: true,
			agentSource: "s", requested: { thinking: "low" }, effective: {}, findings: aggregateFindings, aggregate: true, reviews: ["c9"], ...over,
		} });
	const verifier = (over: Partial<FindingSummaryData> = {}) =>
		mark(findingSummaryComment({
			role: "verifier", subject: "change", round: 1, status: "DONE", advisory: false, head: "h1", packet: "p", sources_used: [], required: [], completed: true,
			agentSource: "s", requested: { thinking: "low" }, effective: {}, findings: [finding({ location: "src/u1.ts:1", severity: "CRITICAL" })],
			verifies: "c1:0", verdict: "refuted", reason: "guarded by caller", ...over,
		}));

	it("a verifier record has the verify id and valid data", () => {
		const v = verifier();
		expect(v.id).toBe("finding-summary.verify.c1-0.1");
		expect(invalidRecords([v])).toEqual([]);
		expect(invalidRecords([verifier({ verdict: "maybe" as never })])).toHaveLength(1);
	});

	it("unitFindings readers ignore verifier and aggregate records", () => {
		const v = verifier({ unit: "U1" });
		const a = aggregate({ unit: "U1" });
		expect(unresolvedBlocking([v, a], "U1", new Set(), new Set())).toEqual([]);
		expect(completedUnitRounds([v, a], "U1")).toBe(0);
	});

	it("an aggregate alone is no completed change review and uses no round", () => {
		const a = aggregate();
		expect(changeReviewDoneAt([a], "change", "h1")).toBe(false);
		expect(nextRound([a], "reviewer", undefined, "change")).toBe(1);
		const review = summary({ subject: "change", unit: undefined as never });
		expect(changeReviewDoneAt([a, review], "change", "h1")).toBe(true);
	});

	it("aggregateFinding finds the aggregate by comment id and index", () => {
		const a = aggregate();
		expect(aggregateFinding([a], `${a.ref}:0`)).toMatchObject({ commentId: a.ref, index: 0, finding: { location: "src/u1.ts:1", route: "unit" } });
		expect(aggregateFinding([a], `${a.ref}:1`)).toBeUndefined();
		expect(aggregateFinding([a], "nope:0")).toBeUndefined();
		expect(aggregateFinding([a], "garbage")).toBeUndefined();
		const plain = summary({ findings: [finding()] });
		expect(aggregateFinding([plain], `${plain.ref}:0`)).toBeUndefined();
	});
});

describe("pendingQuestion", () => {
	const question = () => mark(dispatchComment({ status: "QUESTION", role: "implementer", unit: "U1", agentId: "a1", question: "Which file?" }));
	const answered = () => mark(dispatchComment({ status: "ANSWERED", role: "implementer", unit: "U1", agentId: "a1", answer: "x" }));

	it("pending question survives a reload", () => {
		expect(pendingQuestion([question()])).toEqual({ unit: "U1", role: "implementer", agentId: "a1", question: "Which file?" });
	});

	it("an ANSWERED record closes it", () => {
		expect(pendingQuestion([question(), answered()])).toBeUndefined();
	});

	it("answered question of a reviewer is closed", () => {
		const q = mark(dispatchComment({ status: "QUESTION", role: "reviewer", unit: "U1", agentId: "r1", question: "?" }));
		const a = mark(dispatchComment({ status: "ANSWERED", role: "reviewer", unit: "U1", agentId: "r1", answer: "!" }));
		expect(pendingQuestion([q])?.agentId).toBe("r1");
		expect(pendingQuestion([q, a])).toBeUndefined();
		expect(pendingQuestion([q, a, summary({ agentId: "r1" })])).toBeUndefined();
		expect(pendingQuestion([q, summary({ agentId: "r1" })])).toBeUndefined();
	});
});

describe("fix round 1", () => {
	const sameId = (m: MarkedComment, over: Partial<MarkedComment>): MarkedComment => ({ ...m, ref: `c${++counter}`, ...over });

	it("superseded summary neither satisfies a review nor resolves a finding", () => {
		const good = summary({ head: "h1" });
		const redo = sameId(good, { data: { ...(good.data as object), completed: false, status: "BLOCKED" } });
		expect(completedReviewAt([good, redo], "U1", ["h1"])).toBe(false);
		const r1 = summary({ findings: [finding()] });
		const r2 = summary({ round: 2 });
		const r2again = sameId(r2, { data: { ...(r2.data as object), completed: false } });
		expect(unresolvedBlocking([r1, r2, r2again], "U1", new Set(), new Set())).toHaveLength(1);
	});

	it("advisory summary does not satisfy completedReviewAt", () => {
		expect(completedReviewAt([summary({ advisory: true, head: "h1" })], "U1", ["h1"])).toBe(false);
	});

	it("advisory round does not resolve findings of a non-advisory review", () => {
		const r1 = summary({ findings: [finding()] });
		const adv = summary({ round: 2, advisory: true });
		expect(unresolvedBlocking([r1, adv], "U1", new Set(), new Set())).toHaveLength(1);
	});

	it("invalid records are skipped, not thrown", () => {
		const bad = (kind: string, id: string, data: unknown): MarkedComment => ({ source: "forge", ref: `c${++counter}`, kind, id, author: "me", data });
		const junk = [
			bad("dispatch", "d1", null),
			bad("dispatch", "d2", { status: "QUESTION", agentId: "a" }),
			bad("dispatch", "d3", { status: "QUESTION", role: "implementer", question: "q" }),
			bad("finding-summary", "f1", null),
			bad("finding-summary", "f2", { unit: "U1", findings: [{ severity: "WARNING" }], completed: true }),
		];
		expect(pendingQuestion(junk)).toBeUndefined();
		expect(latestDispatch(junk, "U1")).toBeUndefined();
		expect(unresolvedBlocking(junk, "U1", new Set(), new Set())).toEqual([]);
		expect(completedReviewAt(junk, "U1", ["h"])).toBe(false);
		expect(invalidRecords(junk)).toHaveLength(5);
	});
});

describe("fix round 2", () => {
	const raw = (kind: string, id: string, data: unknown): MarkedComment => ({ source: "forge", ref: `c${++counter}`, kind, id, author: "me", data });
	const goodDispatch = { role: "implementer", unit: "U1", attempt: 1, status: "DONE", commits: [], notes: "n", discoveries: [], sources_used: [] };

	it.each([
		["bogus status", { ...goodDispatch, status: "bogus" }],
		["bogus role", { ...goodDispatch, role: "boss" }],
		["attempt not a number", { ...goodDispatch, attempt: "1" }],
		["sources_used not strings", { ...goodDispatch, sources_used: [1] }],
		["commits not strings", { ...goodDispatch, commits: "a" }],
		["discoveries missing", { ...goodDispatch, discoveries: undefined }],
		["ANSWERED without answer", { role: "implementer", status: "ANSWERED", agentId: "a" }],
	])("dispatch with %s is skipped and warned", (_l, data) => {
		const m = raw("dispatch", "d", data);
		expect(latestDispatch([m], "U1")).toBeUndefined();
		expect(invalidRecords([m])).toHaveLength(1);
	});

	it("a malformed summary does not resolve a blocker", () => {
		const r1 = summary({ findings: [finding()] });
		const bad = raw("finding-summary", "finding-summary.U1.unit.2", { ...(summary({ round: 2 }).data as object), findings: [{ ...finding(), severity: "bogus" }] });
		const badFlag = raw("finding-summary", "finding-summary.U1.unit.3", { ...(summary({ round: 3 }).data as object), advisory: "no" });
		expect(unresolvedBlocking([r1, bad, badFlag], "U1", new Set(), new Set())).toHaveLength(1);
		expect(invalidRecords([bad, badFlag])).toHaveLength(2);
	});

	it.each([
		["status", { status: "bogus" }],
		["round", { round: "2" }],
		["completed", { completed: "yes" }],
		["required", { required: [3] }],
		["kind enum", { findings: [{ ...finding(), kind: "x" }] }],
		["scope enum", { findings: [{ ...finding(), scope: "x" }] }],
	])("summary with bad %s is invalid", (_l, over) => {
		expect(invalidRecords([raw("finding-summary", "f", { ...(summary().data as object), ...over })])).toHaveLength(1);
	});
});

describe("fix round 3", () => {
	const raw = (kind: string, id: string, data: unknown): MarkedComment => ({ source: "forge", ref: `c${++counter}`, kind, id, author: "me", data });
	const full = {
		role: "implementer", unit: "U1", attempt: 1, packet: "p", agentSource: "s", requested: { thinking: "low" }, effective: { model: "m", thinking: "high" },
		status: "DONE", commits: [], notes: "n", discoveries: [], sources_used: [],
	};

	it("a complete dispatch is valid", () => {
		expect(invalidRecords([raw("dispatch", "d", full)])).toEqual([]);
	});

	it.each(["commits", "notes", "packet", "agentSource", "requested", "effective"])("dispatch missing %s is invalid", (key) => {
		expect(invalidRecords([raw("dispatch", "d", { ...full, [key]: undefined })])).toHaveLength(1);
	});

	it.each([
		["requested.thinking", { requested: { thinking: "max" } }],
		["effective.model", { effective: { model: 3 } }],
		["agentId", { agentId: 4 }],
		["subject", { subject: "bogus" }],
	])("dispatch with wrong-typed %s is invalid", (_l, over) => {
		expect(invalidRecords([raw("dispatch", "d", { ...full, ...over })])).toHaveLength(1);
	});

	it("QUESTION with a non-numeric attempt is invalid", () => {
		const q = { status: "QUESTION", role: "implementer", agentId: "a", question: "q", attempt: "1" };
		expect(invalidRecords([raw("dispatch", "d", q)])).toHaveLength(1);
	});

	it.each(["bogus", "persona:", "persona"])("summary with subject %s is invalid", (subject) => {
		expect(invalidRecords([raw("finding-summary", "f", { ...(summary().data as object), subject })])).toHaveLength(1);
	});

	it.each(["spec", "plan", "unit", "change", "persona:security"])("summary with subject %s is valid", (subject) => {
		expect(invalidRecords([raw("finding-summary", "f", { ...(summary().data as object), subject })])).toEqual([]);
	});
});

describe("finding summary why fields", () => {
	const summary = { role: "reviewer", subject: "unit", round: 1, status: "DONE", advisory: false, head: "h", packet: "p", sources_used: [], required: [], completed: true, agentSource: "s", requested: { thinking: "low" }, effective: {}, findings: [] };
	it("older summary still valid", () => {
		expect(isSummaryData(summary)).toBe(true);
		expect(isSummaryData({ ...summary, notes: "n", reason: "r", evidence: "e" })).toBe(true);
		expect(isSummaryData({ ...summary, notes: 1 })).toBe(false);
		expect(isSummaryData({ ...summary, evidence: 1 })).toBe(false);
	});
});

describe("retry records", () => {
	const retry = { status: "RETRY", role: "implementer", unit: "U1", agentId: "agent-1", newAgentId: "agent-2", attempt: 1, reason: "r" } as const;
	const q = (over: object) => mark(dispatchComment({ status: "QUESTION", role: "implementer", unit: "U1", agentId: "agent-1", question: "?", ...over } as never));

	it("validates RETRY and QUESTION finding", () => {
		expect(isDispatchData(retry)).toBe(true);
		const { newAgentId: _n, ...bare } = retry;
		expect(isDispatchData(bare)).toBe(false);
		expect(isDispatchData({ status: "QUESTION", role: "verifier", agentId: "a", question: "?", finding: 3 })).toBe(false);
		expect(isDispatchData({ status: "QUESTION", role: "verifier", agentId: "a", question: "?", finding: "c1:0" })).toBe(true);
	});

	it("a retry record is not a result", () => {
		const marked = [mark(dispatchComment(retry))];
		expect(nextAttempt(marked, "implementer", "U1")).toBe(1);
		expect(latestDispatch(marked, "U1")).toBeUndefined();
		expect(needsContextCount(marked, "U1", "implementer")).toBe(0);
	});

	it("a retry closes the question of the replaced agent", () => {
		expect(pendingQuestion([q({}), mark(dispatchComment(retry))])).toBeUndefined();
	});

	it("two retries of one unit and attempt both survive current()", () => {
		const marked = [mark(dispatchComment(retry)), mark(dispatchComment({ ...retry, agentId: "agent-2", newAgentId: "agent-3" }))];
		expect(current(marked)).toHaveLength(2);
	});

	it("pendingQuestionFor matches its own target", () => {
		const marked = [q({ agentId: "a1" }), q({ unit: "U2", agentId: "a2", question: "two" })];
		expect(pendingQuestionFor(marked, { role: "implementer", unit: "U2" })?.agentId).toBe("a2");
		const v = [q({ role: "verifier", unit: undefined, finding: "c1:0", agentId: "v0", attempt: 1 }), q({ role: "verifier", unit: undefined, finding: "c1:1", agentId: "v1", attempt: 1 })];
		expect(pendingQuestionFor(v, { role: "verifier", finding: "c1:0" })?.agentId).toBe("v0");
		expect(pendingQuestionFor(v, { role: "verifier", finding: "c1:1" })?.agentId).toBe("v1");
	});

	it("two questions of one role and attempt keep distinct markers (verifiers of other findings, reviewers of other subjects)", () => {
		const v = [q({ role: "verifier", unit: undefined, finding: "c1:0", agentId: "v0", attempt: 1 }), q({ role: "verifier", unit: undefined, finding: "c1:1", agentId: "v1", attempt: 1 })];
		expect(current(v)).toHaveLength(2);
		expect(pendingQuestionOf(v, "v0")?.finding).toBe("c1:0");
		expect(pendingQuestionOf(v, "v1")?.finding).toBe("c1:1");
		const r = [q({ role: "reviewer", unit: undefined, subject: "spec", agentId: "r0", attempt: 1 }), q({ role: "reviewer", unit: undefined, subject: "plan", agentId: "r1", attempt: 1 })];
		expect(pendingQuestion(r)?.agentId).toBe("r1");
		expect(pendingQuestionOf(r, "r0")?.subject).toBe("spec");
	});

	it("an old question marker without the agent still reads", () => {
		const old: MarkedComment = { source: "forge", ref: `c${++counter}`, kind: "dispatch", id: "dispatch.U1.implementer.1.question", author: "me", data: { status: "QUESTION", role: "implementer", unit: "U1", agentId: "agent-1", attempt: 1, question: "?" } };
		expect(pendingQuestionOf([old], "agent-1")?.question).toBe("?");
	});

	it("isFallbackChild", () => {
		const marked = [mark(dispatchComment(retry))];
		expect(isFallbackChild(marked, "agent-2")).toBe(true);
		expect(isFallbackChild(marked, "agent-1")).toBe(false);
	});
});

describe("answeredFindingKeys aliases", () => {
	it("a question naming the from id of a migrated aggregate matches the canonical key", () => {
		const entry = { ...aggregate([agg()]), from: "501" };
		const questions = [{ id: "Q1", checked: true, text: "Review finding:501:0 needs a decision" }] as never;
		expect([...answeredFindingKeys(questions, [entry])]).toEqual([`${entry.ref}:0`]);
	});
});

describe("aborted records and the question budget", () => {
	const aborted = { status: "ABORTED", role: "implementer", unit: "U1", agentId: "a1", attempt: 1, reason: "over budget" } as const;
	const q = (agentId: string, over: object = {}) => mark(dispatchComment({ status: "QUESTION", role: "implementer", unit: "U1", agentId, attempt: 1, question: "?", ...over } as never));
	const retry = (agentId: string, newAgentId: string) => mark(dispatchComment({ status: "RETRY", role: "implementer", unit: "U1", agentId, newAgentId, attempt: 1, reason: "r" }));

	it("validates ABORTED", () => {
		expect(isDispatchData({ status: "ABORTED", role: "implementer", agentId: "a1", reason: "r" })).toBe(true);
		expect(isDispatchData({ status: "ABORTED", role: "implementer", agentId: "a1" })).toBe(false);
		expect(isDispatchData({ status: "ABORTED", role: "implementer", reason: "r" })).toBe(false);
		expect(isDispatchData({ status: "ABORTED", role: "verifier", agentId: "a1", reason: "r", finding: 3 })).toBe(false);
	});

	it("an ABORTED record has its own id, apart from the attempt's run record", () => {
		const id = dispatchComment(aborted).id;
		expect(id).toBe("dispatch.U1.implementer.1.aborted.a1");
		expect(id).not.toBe(implemented("U1").id);
	});

	it("Abort is not an attempt", () => {
		const marked = [q("a1"), mark(dispatchComment(aborted))];
		expect(nextAttempt(marked, "implementer", "U1")).toBe(1);
		expect(latestDispatch(marked, "U1")).toBeUndefined();
	});

	it("an ABORTED record ends the pending question", () => {
		const marked = [q("a1"), mark(dispatchComment(aborted))];
		expect(pendingQuestionOf(marked, "a1")).toBeUndefined();
		expect(pendingQuestion(marked)).toBeUndefined();
	});

	it("questionsAsked counts raw records: a resumed child's questions share one id", () => {
		const marked = [q("a1"), q("a1"), q("a1")];
		expect(current(marked)).toHaveLength(1);
		expect(questionsAsked(marked, "a1")).toBe(3);
	});

	it("questionsAsked follows RETRY links both ways and ignores other dispatches", () => {
		const marked = [q("a1"), retry("a1", "a2"), q("a2"), q("b1"), q("b1")];
		expect(questionsAsked(marked, "a1")).toBe(2);
		expect(questionsAsked(marked, "a2")).toBe(2);
		expect(questionsAsked(marked, "b1")).toBe(2);
	});

	it("questionsAsked follows a RETRY chain transitively", () => {
		const marked = [q("a1"), retry("a1", "a2"), q("a2"), retry("a2", "a3"), q("a3")];
		expect(questionsAsked(marked, "a1")).toBe(3);
		expect(questionsAsked(marked, "a3")).toBe(3);
	});

	it("questionsAsked skips invalid dispatch records", () => {
		const bad: MarkedComment = { source: "forge", ref: "x", kind: "dispatch", id: "dispatch.U1.implementer.1.question.a1", author: "me", data: { status: "QUESTION", role: "implementer", agentId: "a1" } };
		expect(questionsAsked([bad, q("a1")], "a1")).toBe(1);
	});
});

describe("pull request findings during build", () => {
	const prEntry = (over: Partial<FindingSummaryData> = {}): MarkedComment => mark({
		kind: "finding-summary",
		id: `finding-summary.${over.unit ?? "change"}.pull-request.${++counter}`,
		data: { role: "pull-request", subject: "pull-request", round: 1, status: "DONE", advisory: false, head: "p1", sources_used: [], required: [], completed: true, agentSource: "livespec", findings: [], feedback_keys: [], ...over },
	} as AppendInput);
	const check = (name: string): Finding => finding({ severity: "CRITICAL", location: `check:${name}`, scope: "in-change" });
	const located = finding({ location: "src/limit.ts:12", scope: "in-change" });
	const decision = finding({ kind: "other", location: "pr#41", scope: "needs-decision" });
	const recovery = (name: string, over: Partial<FindingSummaryData> = {}) => prEntry({ head: "p2", feedback_keys: [`check-passed:p2:${name}`], ...over });

	it("a pull-request entry is valid without packet, thinking or model, and invalid with them", () => {
		expect(isSummaryData(prEntry().data)).toBe(true);
		expect(isSummaryData({ ...(prEntry().data as object), packet: "h" })).toBe(false);
		expect(isSummaryData({ ...(prEntry().data as object), feedback_keys: undefined })).toBe(false);
	});

	it("Not a unit review: completedReviewAt ignores a pull-request entry of the unit at HEAD", () => {
		expect(completedReviewAt([prEntry({ unit: "U1", head: "h1" })], "U1", ["h1"])).toBe(false);
	});

	it("Failing check blocks its unit until a check recovery of the same unit", () => {
		const failed = prEntry({ unit: "U2", findings: [check("ci/test")] });
		expect(tickBlocking([failed], "U2", new Set()).map((o) => o.finding.location)).toEqual(["check:ci/test"]);
		expect(tickBlocking([failed, recovery("ci/test", { unit: "U2" })], "U2", new Set())).toEqual([]);
		// A recovery of another scope or another check resolves nothing.
		expect(tickBlocking([failed, recovery("ci/test")], "U2", new Set())).toHaveLength(1);
		expect(tickBlocking([failed, recovery("ci/lint", { unit: "U2" })], "U2", new Set())).toHaveLength(1);
	});

	it("a later pull-request entry with other feedback does not resolve an earlier pull-request finding", () => {
		const failed = prEntry({ unit: "U2", findings: [check("ci/test")] });
		const comment = prEntry({ unit: "U2", findings: [located], feedback_keys: ["review-comment:9@t"] });
		expect(tickBlocking([failed, comment], "U2", new Set()).map((o) => o.finding.location)).toEqual(["check:ci/test", "src/limit.ts:12"]);
	});

	it("Located comment fixed and re-reviewed: a later completed unit review at a new HEAD resolves it", () => {
		const fb = prEntry({ unit: "U2", head: "p1", findings: [located] });
		const review = summary({ unit: "U2", head: "h2" });
		expect(tickBlocking([fb, review], "U2", new Set())).toEqual([]);
		expect(tickBlocking([fb, summary({ unit: "U2", head: "h2", findings: [located] })], "U2", new Set()).map((o) => o.comment)).toContain(fb.ref);
		expect(tickBlocking([fb, summary({ unit: "U2", head: "p1" })], "U2", new Set())).toHaveLength(1);
		expect(tickBlocking([fb, summary({ unit: "U2", head: "h2", advisory: true })], "U2", new Set())).toHaveLength(1);
	});

	it("a unit review never resolves a check finding", () => {
		const failed = prEntry({ unit: "U2", findings: [check("ci/test")] });
		expect(tickBlocking([failed, summary({ unit: "U2", head: "h2" })], "U2", new Set())).toHaveLength(1);
	});

	it("a unit-less entry resolves only unit-less findings", () => {
		const unitLess = prEntry({ findings: [check("ci/lint")] });
		const ofUnit = prEntry({ unit: "U1", findings: [check("ci/lint")] });
		expect(changeLevelFindings([unitLess, ofUnit, recovery("ci/lint", { unit: "U1" })], new Set())).toHaveLength(1);
		expect(tickBlocking([unitLess, ofUnit, recovery("ci/lint")], "U1", new Set())).toHaveLength(1);
		expect(changeLevelFindings([unitLess, ofUnit, recovery("ci/lint")], new Set())).toEqual([]);
	});

	it("Unit-less check finding holds build: changeLevelFindings lists it; unit reviews are not change-level", () => {
		const unitLess = prEntry({ findings: [check("ci/lint")] });
		expect(changeLevelFindings([unitLess, summary({ findings: [finding()] })], new Set())).toEqual([{ comment: unitLess.ref, index: 0, finding: check("ci/lint") }]);
	});

	it("Rebutted unit-less finding: resolved", () => {
		const unitLess = prEntry({ findings: [check("ci/lint")] });
		const rebut = mark(rebuttalComment({ rebuts: unitLess.ref, items: [{ index: 0, reason: "flaky", evidence: "re-run green" }] }));
		expect(changeLevelFindings([unitLess, rebut], new Set())).toEqual([]);
	});

	it("Answered comment: a needs-decision change-level finding is resolved by its answered question", () => {
		const unitLess = prEntry({ findings: [decision] });
		expect(changeLevelFindings([unitLess], new Set())).toHaveLength(1);
		expect(changeLevelFindings([unitLess], new Set([findingKey(unitLess.ref, 0)]))).toEqual([]);
	});

	it("Fixed by an added unit: a done unit whose Fixes line names the finding resolves it; a pending one does not", () => {
		const unitLess = prEntry({ findings: [check("ci/lint")] });
		const fixes = [`finding:${unitLess.ref}:0`];
		const unit = (done: boolean, over: string[] = fixes) => [{ done, fixes: over }];
		expect(changeLevelFindings([unitLess], new Set(), unit(false))).toHaveLength(1);
		expect(changeLevelFindings([unitLess], new Set(), unit(true))).toEqual([]);
		expect(changeLevelFindings([unitLess], new Set(), unit(true, [`finding:${unitLess.ref}:1`]))).toHaveLength(1);
	});

	it("New entry does not resolve a failing check: a later entry of the same scope with a new comment leaves it open", () => {
		const failed = prEntry({ findings: [check("ci/test")] });
		const comment = prEntry({ findings: [located], feedback_keys: ["review-comment:9@t"] });
		expect(changeLevelFindings([failed, comment], new Set(), []).map((o) => o.finding.location)).toEqual(["check:ci/test", "src/limit.ts:12"]);
	});

	it("pullRequestFeedbackKeys unions the keys of valid pull-request entries only", () => {
		const a = prEntry({ feedback_keys: ["comment:1@t"] });
		const b = prEntry({ unit: "U1", feedback_keys: ["check:p1:ci/test"] });
		expect([...pullRequestFeedbackKeys([a, b, summary()])].sort()).toEqual(["check:p1:ci/test", "comment:1@t"]);
	});
});

describe("gatesShownKeys on projected gate records", () => {
	it("reads the findings a projected gate result listed", () => {
		const keys = gatesShownKeys(projectedGate("review", { result: { findings: ["c1:0", "c1:1"] } }));
		expect([...keys].sort()).toEqual(["c1:0", "c1:1"]);
	});
});
