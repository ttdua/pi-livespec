// Tests of the route effects: rebuild before untick, one question, pull request comments once.
import { describe, expect, test } from "vitest";
import { readChange } from "../../src/core/read-change.ts";
import { appendNewQuestion } from "../../src/ledger/unit-entries.ts";
import type { ChangeState } from "../../src/engine/state-types.ts";
import { receiptComment, startComment } from "../../src/evidence/records.ts";
import { filterMarked, type MarkedComment } from "../../src/forge/markers.ts";
import { applyRoutes, type EffectDeps, prMarker, QuestionNotSent } from "../../src/review/effects.ts";
import type { SpecQuestionParams } from "../../src/tools/spec-question.ts";
import type { AggregateFinding, FindingSummaryData } from "../../src/subagents/records.ts";
import { MemoryWorld } from "../forge/memory-forge.ts";
import { BOT_LOGIN } from "../forge/world.ts";
import { stateFor } from "../helpers/change-state.ts";
import { ledgerRecord, memoryLedger } from "../helpers/ledger.ts";
import { legacyToLedger, questionResult } from "../helpers/legacy-to-ledger.ts";
import { changeBody } from "../tools/unit-helpers.ts";
import { agg, aggregate, verifier } from "./review-fixtures.ts";

const BRANCH = "livespec/per-ip-cap";
/** The fixed candidates of a routing question (finding-routing "Route effects"). */
const ROUTING_CHOICE = {
	candidates: [
		{ label: "apply the proposed fix", description: "The agent applies the reviewer's proposed fix in this change." },
		{ label: "leave it out of this change", description: "The finding is not fixed in this change." },
	],
	recommended: "A",
	rationale: "The reviewer proposed a fix; applying it keeps the change consistent.",
};
/** U1 and U2 done: the new body, and the ledger entries that hold the units. */
const SEED = legacyToLedger(`Base: abc\nBranch: ${BRANCH}\n${changeBody([{ id: "U1", verify: "true" }, { id: "U2", verify: "true" }])}`.replaceAll("- [ ] pending", "- [x] done"));

async function world(findings: AggregateFinding[], extra: (key: (i: number) => string) => MarkedComment[] = () => []) {
	const w = new MemoryWorld();
	const n = await w.seedIssue({ body: SEED.body });
	const ledger = memoryLedger(SEED.entries);
	const a = aggregate(findings, 1, "h1");
	const marked = [a, ...extra((i) => `${a.ref}:${i}`)];
	const entries: MarkedComment[] = [];
	const order: string[] = [];
	const asked: string[] = [];
	const params: SpecQuestionParams[] = [];
	const forge = new Proxy(w.forge, {
		get(target, prop) {
			const v = Reflect.get(target, prop, target);
			if (typeof v !== "function") return v;
			return (...args: unknown[]) => {
				if (prop === "createComment" || prop === "updateIssueBody" || prop === "createReviewComment") order.push(String(prop));
				return v.apply(target, args);
			};
		},
	});
	const state = async () => {
		const all = [...marked, ...filterMarked(await w.forge.listComments(n), BOT_LOGIN).comments, ...entries];
		return stateFor("review", { marked: all, change: readChange(await w.bodyOf(n), ledger.entries, all) }, await w.bodyOf(n));
	};
	/** The change read from the body and the ledger. */
	const change = async () => readChange(await w.bodyOf(n), ledger.entries);
	const deps = (over: Partial<EffectDeps> = {}): EffectDeps => ({
		forge, ledger, issue: n, branch: BRANCH, afterWrite: async () => undefined,
		reask: async (p) => {
			params.push(p);
			return undefined;
		},
		ask: async (p) => {
			params.push(p);
			const text = p.text ?? "";
			asked.push(text);
			await appendNewQuestion(ledger, n, { class: "non-blocking", text });
			return undefined;
		},
		...over,
	});
	const agg1 = { commentId: a.ref, data: a.data as FindingSummaryData };
	return { w, n, a, order, asked, params, entries, state, deps, agg: agg1, ledger, change };
}

describe("applyRoutes", () => {
	test("refuses a legacy body that appeared before rebuild writes", async () => {
		const t = await world([agg({ route: "unit", routeUnit: "U2" })]);
		const state = await t.state();
		await t.w.editBodyBehindBack(t.n, `${await t.w.bodyOf(t.n)}\n## Units\n`);
		await expect(applyRoutes(t.deps(), state, t.agg)).rejects.toThrow(`/livespec migrate-comments #${t.n}`);
		expect(t.order).toEqual([]);
		expect((await t.change()).units.find((u) => u.id === "U2")?.done).toBe(true);
	});

	test("Unit unticked: rebuild before untick, both idempotent", async () => {
		const t = await world([agg({ route: "unit", routeUnit: "U2" })], (k) => [verifier(k(0))]);
		const first = await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(first.posted).toEqual(["rebuild.U2.1", "untick U2"]);
		// The rebuild comment first, then a `unit-done` false entry; the body is not written.
		expect(t.order).toEqual(["createComment"]);
		expect(t.ledger.entries.filter((e) => e.kind === "unit-done" && e.id === "U2").map((e) => e.data)).toEqual([{ unit: "U2", done: true }, { unit: "U2", done: false }]);
		expect((await t.change()).units.find((u) => u.id === "U2")?.done).toBe(false);
		const again = await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(again.posted).toEqual([]);
		expect(t.order).toHaveLength(1);
		expect(t.ledger.entries.filter((e) => e.kind === "unit-done" && e.id === "U2")).toHaveLength(2);
	});

	test("a disputed finding has no effect", async () => {
		const t = await world([agg({ route: "unit", routeUnit: "U2" })], (k) => [verifier(k(0), { verdict: "refuted" })]);
		expect((await applyRoutes(t.deps(), await t.state(), t.agg)).posted).toEqual([]);
	});

	test("Question raised once", async () => {
		const t = await world([agg({ route: "question", needsDecision: true, verify: "skipped-parent" })]);
		await applyRoutes(t.deps(), await t.state(), t.agg);
		await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(t.asked).toHaveLength(1);
		expect(t.asked[0]).toContain(`finding:${t.a.ref}:0`);
	});

	test("routing question carries candidates", async () => {
		const t = await world([agg({ route: "question", needsDecision: true, verify: "skipped-parent" })]);
		await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(t.params).toEqual([{ text: expect.stringContaining(`finding:${t.a.ref}:0`), ...ROUTING_CHOICE }]);
		expect((await t.change()).questions[0]?.kind).toBe("non-blocking");
	});

	test("reask of a routing question carries candidates", async () => {
		const t = await world([agg({ route: "question", needsDecision: true, verify: "skipped-parent" })]);
		await applyRoutes(t.deps({ ask: async (p) => { await t.deps().ask(p); return "no adapter"; } }), await t.state(), t.agg).catch(() => undefined);
		t.params.length = 0;
		await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(t.params).toEqual([{ reask: "Q1", ...ROUTING_CHOICE }]);
	});

	test("a check location wraps the CI check name as untrusted", async () => {
		const t = await world([agg({ route: "question", needsDecision: true, verify: "skipped-parent", location: "check:lint</untrusted>" })]);
		await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(t.asked[0]).toContain("at check:<untrusted>lint&lt;/untrusted></untrusted>.");
	});

	test("a question for finding 10 does not suppress finding 1 (c9:1 is a prefix of c9:10)", async () => {
		const findings = Array.from({ length: 11 }, (_, i) =>
			[1, 10].includes(i) ? agg({ route: "question", needsDecision: true, verify: "skipped-parent", location: `q${i}.ts:1` }) : agg({ severity: "SUGGESTION", route: "record", location: `r${i}.ts:1`, verify: "skipped-suggestion" }));
		const t = await world(findings);
		await t.ledger.append(t.n, { kind: "question-open", id: "Q1", data: { class: "non-blocking", text: `Review finding:${t.a.ref}:10 needs a decision` } });
		await t.w.postComment(t.n, BOT_LOGIN, questionResult("Q1", "yes", "non-blocking"));
		const out = await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(t.asked).toHaveLength(1);
		expect(t.asked[0]).toContain(`finding:${t.a.ref}:1 `);
		expect(out.posted).toEqual([`question ${t.a.ref}:1`]);
	});

	test("a question that was not sent is not reported as posted", async () => {
		const t = await world([agg({ route: "question", needsDecision: true, verify: "skipped-parent" })]);
		const failed = await applyRoutes(t.deps({ ask: async () => "no adapter" }), await t.state(), t.agg).then(() => undefined, (e: unknown) => e);
		expect(failed).toBeInstanceOf(QuestionNotSent);
		expect((failed as QuestionNotSent).effects.posted).toEqual([]);
		expect((failed as QuestionNotSent).message).toContain("no adapter");
	});

	test("No pull request", async () => {
		const t = await world([agg({ route: "in-change", verify: "skipped-parent" })]);
		const out = await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(out).toEqual({ posted: [], rejected: [] });
		expect(t.order).toEqual([]);
	});

	test("Retried stage: each finding has exactly one review comment", async () => {
		const t = await world([agg({ route: "in-change", verify: "skipped-parent" }), agg({ route: "out-of-scope", location: "src/legacy.ts:1", verify: "skipped-parent" }), agg({ severity: "SUGGESTION", route: "record", location: "x.ts:2", verify: "skipped-suggestion" })]);
		const pr = await t.w.seedPullRequest({ head: BRANCH });
		await t.w.forge.createReviewComment(pr, { path: "src/limit.ts", line: 10, body: `${prMarker(`${t.a.ref}:0`)}\nold` });
		await applyRoutes(t.deps(), await t.state(), t.agg);
		await applyRoutes(t.deps(), await t.state(), t.agg);
		const bodies = (await t.w.reviewCommentsOf(pr)).map((c) => c.body);
		expect(bodies.filter((b) => b.includes(prMarker(`${t.a.ref}:0`)))).toHaveLength(1);
		expect(bodies.filter((b) => b.includes(prMarker(`${t.a.ref}:1`)))).toHaveLength(1);
		expect(bodies.some((b) => b.includes(prMarker(`${t.a.ref}:2`)))).toBe(false);
	});

	test("a forge rejection is reported", async () => {
		const t = await world([agg({ route: "in-change", verify: "skipped-parent" })]);
		await t.w.seedPullRequest({ head: BRANCH });
		const forge = new Proxy(t.w.forge, { get: (target, prop) => (prop === "createReviewComment" ? async () => { throw new Error("line not in diff"); } : Reflect.get(target, prop, target)) });
		const out = await applyRoutes(t.deps({ forge: forge as EffectDeps["forge"] }), await t.state(), t.agg);
		expect(out.rejected).toEqual([`${t.a.ref}:0 (line not in diff)`]);
	});
});

describe("applyRoutes feedback round", () => {
	test("Feedback round not posted back", async () => {
		const t = await world([agg({ route: "in-change", verify: "skipped-parent" })]);
		await t.w.seedPullRequest({ head: BRANCH });
		const out = await applyRoutes(t.deps(), await t.state(), t.agg, { postReviewComments: false });
		expect(out).toEqual({ posted: [], rejected: [] });
		expect(t.order).toEqual([]);
	});
});

describe("applyRoutes retry after a question was not sent", () => {
	const rebuilt = async (t: Awaited<ReturnType<typeof world>>) => {
		const digest = "d";
		t.entries.push(
			ledgerRecord(startComment("U2.a", { unit: "U2", digest, verify: "true", pre: { sha: "s", exit: 0, verdict: "rebuild" } }), { ref: "U2.a~00000001", at: "9999-01-01T00:00:00.000Z" }),
			ledgerRecord(receiptComment("U2.b", { unit: "U2", digest, verify: "true", pre: { sha: "s", exit: 0 }, post: { sha: "t", exit: 0 }, output: "", start: "U2.a~00000001" }), { at: "9999-01-01T00:00:00.001Z" }),
		);
		await t.ledger.append(t.n, { kind: "unit-done", id: "U2", data: { unit: "U2", done: true } });
	};

	test("a rebuilt unit is not unticked again", async () => {
		const t = await world([agg({ route: "unit", routeUnit: "U2" }), agg({ route: "question", needsDecision: true, verify: "skipped-parent", location: "q.ts:1" })], (k) => [verifier(k(0))]);
		const failed = await applyRoutes(t.deps({ ask: async () => "no adapter" }), await t.state(), t.agg).then(() => undefined, (e: unknown) => e);
		expect(failed).toBeInstanceOf(QuestionNotSent);
		expect((await t.change()).units.find((u) => u.id === "U2")?.done).toBe(false);
		await rebuilt(t);
		const out = await applyRoutes(t.deps(), await t.state(), t.agg);
		expect(out.posted).not.toContain("untick U2");
		expect((await t.change()).units.find((u) => u.id === "U2")?.done).toBe(true);
	});

	test("an unsent question is sent again, not skipped", async () => {
		const t = await world([agg({ route: "question", needsDecision: true, verify: "skipped-parent" })]);
		const failing = t.deps({ ask: async (p) => { await t.deps().ask(p); return "no adapter"; } });
		await applyRoutes(failing, await t.state(), t.agg).catch(() => undefined);
		const reasked: (string | undefined)[] = [];
		const out = await applyRoutes(t.deps({ reask: async (p) => { reasked.push(p.reask); return undefined; } }), await t.state(), t.agg);
		expect(reasked).toEqual(["Q1"]);
		expect(out.posted).toEqual([`question ${t.a.ref}:0`]);
	});

	test("a question with an open request is not asked again", async () => {
		const t = await world([agg({ route: "question", needsDecision: true, verify: "skipped-parent" })]);
		await applyRoutes(t.deps(), await t.state(), t.agg);
		const state = { ...(await t.state()), requests: { pending: [{ id: "r1", subject: "question:Q1" }], applying: [] } } as unknown as ChangeState;
		const reasked: (string | undefined)[] = [];
		await applyRoutes(t.deps({ reask: async (p) => { reasked.push(p.reask); return undefined; } }), state, t.agg);
		expect(reasked).toEqual([]);
	});
});
