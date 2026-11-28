// Seam for the facts the answer guard reads. `basisFacts(state)` is the only reader of forge-backed facts for the
// guard; LS-12 #61/#62 (answers by reaction, units and questions out of the issue body) repoint this one file, and
// the guard does not change.

import { isStuckReport } from "../engine/iterations.ts";
import { validApproval } from "../engine/locks.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { MarkedComment } from "../forge/markers.ts";
import { ANSWER_KIND, type Outcome } from "../interaction/approver.ts";
import { allRequests } from "../interaction/requests.ts";

export type BasisFacts = {
	/** Question ids (`Q<n>`) checked as answered in the change. */
	answeredQuestions: ReadonlySet<string>;
	/** Approved amendment ids (`amend:<n>`) mapped to the unit they amend. */
	approvedAmends: ReadonlyMap<string, string>;
	/** The unit's `Files` entries; `undefined` when the unit is unknown. */
	unitFiles(unit: string): string[] | undefined;
	/** Whether an own stuck report follows the record at `index` in `state.marked`. */
	stuckSince(index: number): boolean;
};

const AMEND_PREFIX = "amend:";
const AMENDMENT_KIND = "amendment";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export function basisFacts(state: ChangeState): BasisFacts {
	const answeredQuestions = new Set(state.change.questions.filter((q) => q.checked).map((q) => q.id));
	const files = new Map(state.change.units.map((u) => [u.id, u.files]));
	return {
		answeredQuestions,
		approvedAmends: approvedAmends(state.marked),
		unitFiles: (unit) => files.get(unit),
		stuckSince: (index) => state.marked.some((m, j) => j > index && isStuckReport(m)),
	};
}

/** Approved, not superseded `amendment` results, by their request's `amend:<n>` subject, mapped to the amended unit. */
function approvedAmends(marked: MarkedComment[]): Map<string, string> {
	const subjects = amendSubjects(marked);
	const out = new Map<string, string>();
	for (const m of marked) {
		if (m.kind !== AMENDMENT_KIND || !isObj(m.data)) continue;
		const { request, unit, outcome, superseded } = m.data;
		const subject = typeof request === "string" ? subjects.get(request) : undefined;
		if (subject === undefined || typeof unit !== "string" || typeof outcome !== "string") continue;
		if (validApproval({ outcome: outcome as Outcome, superseded: superseded === true })) out.set(subject, unit);
		else out.delete(subject);
	}
	return out;
}

/** Request id → `amend:<n>` subject, from request comments and `answer` comments (the lookup `amendSubject` uses). */
function amendSubjects(marked: MarkedComment[]): Map<string, string> {
	const subjects = new Map<string, string>();
	for (const r of allRequests(marked)) if (r.subject.startsWith(AMEND_PREFIX)) subjects.set(r.id, r.subject);
	for (const m of marked) {
		const subject = m.kind === ANSWER_KIND && isObj(m.data) && isObj(m.data.request) ? m.data.request.subject : undefined;
		if (typeof subject === "string" && subject.startsWith(AMEND_PREFIX)) subjects.set(m.id, subject);
	}
	return subjects;
}
