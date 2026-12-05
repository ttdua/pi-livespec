// Idempotent route effects (design D6, D7): a `unit` finding posts its `rebuild` marker and then unticks the unit,
// a `question` finding raises one non-blocking question, and every non-`DISPUTED` finding but `record` becomes
// one pull request review comment when a pull request is open. Each effect is skipped when already applied.

import { legacyBodyRefusal } from "../core/legacy-body.ts";
import { readChange } from "../core/read-change.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { asReceiptRecord, asStartRecord, rebuildComment } from "../evidence/records.ts";
import { isSubject } from "../interaction/approver.ts";
import { openRequestFor } from "../interaction/requests.ts";
import type { Forge } from "../forge/types.ts";
import type { Ledger } from "../ledger/index.ts";
import { lastForgeRef } from "../ledger/merge.ts";
import { appendUnitDone } from "../ledger/unit-entries.ts";
import { type AggregateFinding, type FindingSummaryData, findingKey } from "../subagents/records.ts";
import type { Finding } from "../subagents/roles.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { SpecQuestionParams } from "../tools/spec-question.ts";
import { CHECK_PREFIX, normalizeLocation } from "./route.ts";
import { findingState } from "./status.ts";

export type Aggregate = { commentId: string; data: FindingSummaryData };

export type EffectDeps = {
	forge: Pick<Forge, "getIssue" | "createComment" | "listPullRequests" | "listReviewComments" | "createReviewComment">;
	/** The change ledger: units and questions are read from it, a rebuild's `unit-done` is appended to it. */
	ledger: Pick<Ledger, "read" | "append">;
	issue: number;
	/** The change branch, whose open pull request gets the review comments. */
	branch: string | undefined;
	/** Raises `{ text, ...candidates }` as a non-blocking question (`spec_question`); returns the tool's error text, if any. */
	ask(p: SpecQuestionParams): Promise<string | undefined>;
	/** Sends the open question again (`spec_question { reask, ...candidates }`); returns the tool's error text, if any. */
	reask(p: SpecQuestionParams): Promise<string | undefined>;
	/** Called after each own write, so later reads see it. */
	afterWrite(): Promise<void>;
};

/**
 * `posted`: one entry per effect applied now (`rebuild.<unit>.<round>`, `untick <unit>`, `question <key>`,
 * `pr <key>`); `rejected`: the keys the forge refused as pull request comments.
 */
export type RouteEffects = { posted: string[]; rejected: string[] };

/** The hidden marker a pull request comment carries, so a retried stage finds it. */
export const prMarker = (key: string): string => `<!-- livespec:finding ${key} -->`;

async function postOnce(deps: EffectDeps, state: ChangeState, id: string, body: string, out: RouteEffects): Promise<void> {
	if (out.posted.includes(id) || state.marked.some((m) => m.kind === "rebuild" && m.id === id)) return;
	await deps.forge.createComment(deps.issue, body);
	await deps.afterWrite();
	out.posted.push(id);
}

/** A `unit-done` entry with `done: false` for a unit that is done; skipped when the ledger already reads it not done. */
async function untick(deps: EffectDeps, state: ChangeState, unit: string, out: RouteEffects): Promise<void> {
	const [issue, ledger] = await Promise.all([deps.forge.getIssue(deps.issue), deps.ledger.read(deps.issue)]);
	const legacy = legacyBodyRefusal("spec_review", issue.body, deps.issue);
	if (legacy) throw new Error(legacy);
	if (readChange(issue.body, ledger.entries, state.marked).units.find((u) => u.id === unit)?.done !== true) return;
	const after = lastForgeRef(state.marked);
	if (!(await appendUnitDone(deps.ledger, deps.issue, unit, false, after === undefined ? {} : { after }))) return;
	await deps.afterWrite();
	out.posted.push(`untick ${unit}`);
}

/** True when `unit` was started or receipted after its `rebuild.<unit>.<round>` marker: it was rebuilt already. */
function rebuiltSince(state: ChangeState, unit: string, round: number): boolean {
	const at = state.marked.findIndex((m) => m.kind === "rebuild" && m.id === `rebuild.${unit}.${round}`);
	if (at < 0) return false;
	return state.marked.some((m, i) => i > at && (asStartRecord(m, i)?.unit === unit || asReceiptRecord(m, i)?.unit === unit));
}

/** The rebuild marker first, then the untick: a crash between them leaves a marker the next call completes. */
async function routeToUnit(deps: EffectDeps, state: ChangeState, round: number, key: string, f: AggregateFinding, out: RouteEffects): Promise<void> {
	if (f.routeUnit === undefined) return;
	await postOnce(deps, state, `rebuild.${f.routeUnit}.${round}`, rebuildComment({ unit: f.routeUnit, round, finding: key }), out);
	if (!rebuiltSince(state, f.routeUnit, round)) await untick(deps, state, f.routeUnit, out);
}

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `finding:<key>` as a whole token, so `c9:1` never matches `finding:c9:10`. */
export const namesFinding = (text: string, key: string): boolean => new RegExp(`finding:${escapeRegExp(key)}(?!\\d)`).test(text);

const hasOpenRequest = (state: ChangeState, id: string): boolean => {
	const subject = `question:${id}`;
	return isSubject(subject) && openRequestFor(state.requests, subject) !== undefined;
};

/** The fixed candidates of every routing question (finding-routing "Route effects"). */
export const ROUTING_CANDIDATES = {
	candidates: [
		{ label: "apply the proposed fix", description: "The agent applies the reviewer's proposed fix in this change." },
		{ label: "leave it out of this change", description: "The finding is not fixed in this change." },
	],
	recommended: "A",
	rationale: "The reviewer proposed a fix; applying it keeps the change consistent.",
} as const satisfies SpecQuestionParams;

/** What raising one routing question needs: the issue, and the `spec_question` calls. */
export type QuestionDeps = Pick<EffectDeps, "forge" | "ledger" | "issue" | "ask" | "reask">;

/**
 * Raises the routing question of finding `key` (finding-routing "Route effects"): once per key; a question already
 * added for it is sent again unless it is answered or has an open request. Returns the tool's error text, if any.
 */
export async function raiseQuestion(deps: QuestionDeps, state: ChangeState, key: string, f: Finding, out: RouteEffects): Promise<string | undefined> {
	const [issue, ledger] = await Promise.all([deps.forge.getIssue(deps.issue), deps.ledger.read(deps.issue)]);
	const asked = readChange(issue.body, ledger.entries, state.marked).questions.find((q) => namesFinding(q.text, key));
	if (asked !== undefined) {
		if (asked.checked || hasOpenRequest(state, asked.id)) return undefined;
		const again = await deps.reask({ reask: asked.id, ...ROUTING_CANDIDATES });
		if (again === undefined) out.posted.push(`question ${key}`);
		return again;
	}
	const text = oneLine(`Review finding:${key} needs a decision: ${f.severity} ${f.kind} at ${locationText(f.location)}. Evidence: ${f.evidence}. Proposed fix: ${f.fix}`);
	const error = await deps.ask({ text, ...ROUTING_CANDIDATES });
	if (error === undefined) out.posted.push(`question ${key}`);
	return error;
}

/** A `check:<name>` location carries a CI check name from the forge; only the name is wrapped. */
const locationText = (location: string): string =>
	location.startsWith(CHECK_PREFIX) ? `${CHECK_PREFIX}${untrusted(location.slice(CHECK_PREFIX.length))}` : location;

/** A route question was added to the change but not sent; `effects` holds what the stage did apply. */
export class QuestionNotSent extends Error {
	constructor(readonly errors: string[], readonly effects: RouteEffects) {
		super(`a review question was added but not sent: ${errors.join("; ")}`);
		this.name = "QuestionNotSent";
	}
}

function prBody(key: string, f: AggregateFinding): string {
	return `${prMarker(key)}\n**${f.severity} ${f.kind}** (${f.route}${f.routeUnit === undefined ? "" : ` ${f.routeUnit}`})\n\n${f.evidence}\n\nFix: ${f.fix}`;
}

/** Pull request comments for `items`, skipping keys whose marker is present; a refused comment is reported. */
async function postPrComments(deps: EffectDeps, items: { key: string; finding: AggregateFinding }[], out: RouteEffects): Promise<void> {
	if (deps.branch === undefined || items.length === 0) return;
	const pr = (await deps.forge.listPullRequests({ state: "open", head: deps.branch }))[0];
	if (pr === undefined) return;
	const existing = (await deps.forge.listReviewComments(pr.number)).map((c) => c.body);
	for (const { key, finding } of items) {
		if (existing.some((b) => b.includes(prMarker(key)))) continue;
		const { path, line } = normalizeLocation(finding.location);
		try {
			await deps.forge.createReviewComment(pr.number, { path, line, body: prBody(key, finding) });
			out.posted.push(`pr ${key}`);
		} catch (error) {
			out.rejected.push(`${key} (${error instanceof Error ? error.message : String(error)})`);
		}
	}
}

/** Applies the route effects of every non-`DISPUTED` finding of `aggregate` (no pull request comments for a feedback round: the human wrote them); question errors are thrown after the rest. */
export async function applyRoutes(deps: EffectDeps, state: ChangeState, aggregate: Aggregate, opts: { postReviewComments: boolean } = { postReviewComments: true }): Promise<RouteEffects> {
	const legacy = legacyBodyRefusal("spec_review", (await deps.forge.getIssue(deps.issue)).body, deps.issue);
	if (legacy) throw new Error(legacy);
	const out: RouteEffects = { posted: [], rejected: [] };
	const round = aggregate.data.round;
	const live = (aggregate.data.findings as AggregateFinding[])
		.map((finding, index) => ({ key: findingKey(aggregate.commentId, index), index, finding }))
		.filter((x) => findingState(state.marked, aggregate.commentId, x.index, state.change.questions) !== "disputed");
	const errors: string[] = [];
	for (const { key, finding } of live) {
		if (finding.route === "unit") await routeToUnit(deps, state, round, key, finding, out);
		if (finding.route === "question") {
			const error = await raiseQuestion(deps, state, key, finding, out);
			if (error !== undefined) errors.push(error);
		}
	}
	if (opts.postReviewComments) await postPrComments(deps, live.filter((x) => x.finding.route !== "record"), out);
	if (errors.length > 0) throw new QuestionNotSent(errors, out);
	return out;
}
