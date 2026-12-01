// Applying an amendment answer (design D9a, unit-planning "Unit amendments"):
// on approval, the `unit-plan` entry, one Changelog line, the decision records of
// the edited or added unit, any overrides, then the `amendment` result comment, written last.

import { unitDigest } from "../core/digest.ts";
import { currentDecision, decisionComment, type DecisionRecord } from "../decide/records.ts";
import { validApproval } from "../engine/locks.ts";
import { writeMarked } from "../forge/markers.ts";
import { appendChangelog } from "../core/status-note.ts";
import { appendUnitPlan } from "../ledger/unit-entries.ts";
import { lastForgeRef } from "../ledger/merge.ts";
import { amendPlanData } from "./amend-body.ts";
import type { AmendSnapshot } from "./approver.ts";
import { snapshotOf } from "./requests.ts";
import { type ApplyFn, appendRecord, currentChange, editBody, type Run } from "./complete-effects.ts";
import { applyOverrides } from "./complete-overrides.ts";

/** Same point, subject, digest, outcome and source: posting `r` again would change nothing. */
function sameRecord(d: Partial<DecisionRecord> | undefined, r: DecisionRecord): boolean {
	return d?.point === r.point && d.subject === r.subject && d.digest === r.digest && d.source === r.source && JSON.stringify(d.outcome) === JSON.stringify(r.outcome);
}

/** Whether `r` is already U's effective decision for its digest. */
function isCurrent(run: Run, r: DecisionRecord): boolean {
	return r.digest !== undefined && sameRecord(currentDecision(run.marked, r.point, r.subject, r.digest), r);
}

/** Whether a retry of this completion already posted `r`: a matching record after the request's `answer` comment. */
function postedByThisAnswer(run: Run, requestId: string, r: DecisionRecord): boolean {
	const answer = run.marked.findIndex((m) => m.kind === "answer" && m.id === requestId);
	if (answer === -1) return false;
	return run.marked.slice(answer + 1).some((m) => m.kind === "decision" && sameRecord(m.data as Partial<DecisionRecord> | undefined, r));
}

/**
 * The snapshot's records (rule decisions and the amendment's human answers, now effective), each once; like
 * overrides they carry no `request` (see `readRequests`) and no `proposal`.
 */
async function postRecords(run: Run, requestId: string, records: DecisionRecord[]): Promise<void> {
	for (const { request: _request, proposal: _proposal, ...r } of records) {
		if (!isCurrent(run, r) && !postedByThisAnswer(run, requestId, r)) await appendRecord(run, decisionComment(r));
	}
}

async function newDigest(run: Run, unit: string): Promise<string | undefined> {
	const u = (await currentChange(run)).units.find((x) => x.id === unit);
	return u ? unitDigest(u) : undefined;
}

const VERB = { edit: "amended", add: "added", drop: "dropped" } as const;

/** The Changelog line of an approved amendment: it names the unit and the request. */
const changelogText = (s: AmendSnapshot, request: string): string => `${s.unit} ${VERB[s.action]} by the approved amendment ${request}`;

/** `YYYY-MM-DD` of `at`, or of now when `at` is not a date. */
function dayOf(at: string, now: Date): string {
	const d = new Date(at);
	return (Number.isNaN(d.getTime()) ? now : d).toISOString().slice(0, 10);
}

/**
 * The `unit-plan` entry (skipped when the latest entry already holds it), then one Changelog line, skipped when the
 * body already names this request, so a retried completion adds neither twice.
 */
async function applyPlan(run: Run, s: AmendSnapshot, request: string, at: string): Promise<void> {
	const current = (await currentChange(run)).units.find((u) => u.id === s.unit);
	const after = lastForgeRef(run.marked);
	await appendUnitPlan(run.ctx.ledger, run.ctx.issue, amendPlanData(s, request, current), after === undefined ? {} : { after });
	const line = changelogText(s, request);
	await editBody(run, (body) => (body.includes(line) ? body : appendChangelog(body, dayOf(at, run.ctx.now()), line)));
}

export const applyAmend: ApplyFn = async (run, record) => {
	const { request, answer } = record;
	const typed = snapshotOf(request);
	if (typed.kind !== "amend") throw new Error(`${request.subject} is not an amendment request`);
	const s = typed.snapshot;
	const apply = validApproval({ outcome: answer.outcome, superseded: record.verdict === "superseded" });
	if (apply) {
		await applyPlan(run, s, request.id, answer.at);
		await postRecords(run, request.id, s.records ?? []);
		await applyOverrides(run, answer, request.id);
	}
	const data: Record<string, unknown> = { request: request.id, action: s.action, unit: s.unit };
	if (s.oldDigest !== undefined) data.old = s.oldDigest;
	const digest = apply && s.action !== "drop" ? await newDigest(run, s.unit) : undefined;
	if (digest !== undefined) data.new = digest;
	Object.assign(data, { outcome: answer.outcome, by: answer.by, at: answer.at, adapter: answer.adapter });
	if (record.verdict === "superseded") data.superseded = true;
	return { comment: writeMarked("amendment", request.id, data) };
};
