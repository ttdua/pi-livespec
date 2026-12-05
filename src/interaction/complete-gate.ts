// Applying a gate answer (design D7): overrides on an approved plan gate, a
// `stale` comment on changes requested, then the gate result, which the
// dispatcher's record writer writes last. The phase advance is derived by `nextStep`.

import { unitDigest } from "../core/digest.ts";
import { gateEffects } from "../engine/gates.ts";
import { validApproval } from "../engine/locks.ts";
import type { AdapterName, Answered, GateSnapshot, RequestRecord } from "./approver.ts";
import { type ApplyFn, currentChange, phasesAfter, postOnce, readIssue, type Run } from "./complete-effects.ts";
import { applyOverrides } from "./complete-overrides.ts";
import { type AnswerData, snapshotOf } from "./requests.ts";
import { staleComment } from "./stale.ts";
import { WAIVE } from "./waive-rule.ts";

const PLAN = "plan";

/** The gate data of design D2's `gate` marker; `adapter` may be `livespec` for a self gate. */
export type GateCommentInput = {
	request?: string;
	target: string;
	isPhase: boolean;
	answer: Omit<Answered, "status" | "adapter"> & { adapter: AdapterName | "livespec" };
	headSha: string;
	waivers: string[];
	superseded?: boolean;
	locked?: Record<string, string>;
	agentSkills?: string;
	/** Keys of the subagent findings the gate payload listed. */
	findings?: string[];
	/** Approved plan gate: the requirement digests and scope of the cascade baseline. */
	requirements?: Record<string, string>;
	requirementScope?: string[];
};

/** The data of a gate result, as the `gate` comment and the `gate-result` ledger entry hold it. */
export function gateResultFields(g: GateCommentInput): Record<string, unknown> {
	const a = g.answer;
	const data: Record<string, unknown> = {};
	if (g.request !== undefined) data.request = g.request;
	data[g.isPhase ? "phase" : "gate"] = g.target;
	data.outcome = a.outcome;
	if (a.choice !== undefined) data.choice = a.choice;
	Object.assign(data, { notes: a.notes, by: a.by, at: a.at, adapter: a.adapter, head_sha: g.headSha, waivers: g.waivers });
	if (a.answerComment) data.answer_comment = a.answerComment;
	if (g.superseded) data.superseded = true;
	if (g.locked) data.locked = g.locked;
	if (g.agentSkills !== undefined) data.agent_skills = g.agentSkills;
	if (g.findings !== undefined && g.findings.length > 0) data.findings = g.findings;
	if (g.requirements !== undefined) data.requirements = g.requirements;
	if (g.requirementScope !== undefined) data.requirement_scope = g.requirementScope;
	return data;
}

function gateSnapshotOf(request: RequestRecord): GateSnapshot {
	const typed = snapshotOf(request);
	if (typed.kind !== "gate") throw new Error(`${request.subject} is not a gate request`);
	return typed.snapshot;
}

async function writeStale(run: Run, request: RequestRecord, target: string): Promise<void> {
	const phases = phasesAfter(run.ctx.pack, target);
	if (phases.length === 0) return;
	await postOnce(run, "stale", request.id, staleComment(request.id, { reason: `${request.subject} changes requested`, phases }));
}

/** The digests the plan gate displayed when it recorded them; a request stored before that locks the current units. */
async function lockedDigests(run: Run, shown: Record<string, string> | undefined): Promise<Record<string, string>> {
	if (shown !== undefined) return { ...shown };
	const units = (await currentChange(run)).units;
	return Object.fromEntries(units.map((u) => [u.id, unitDigest(u)]));
}

/** The registered effects of `target`, in order; each one skips itself when already applied. */
async function runEffects(run: Run, record: AnswerData, target: string): Promise<void> {
	for (const effect of gateEffects(target)) await effect(run, record);
}

export const applyGate: ApplyFn = async (run, record: AnswerData) => {
	const { request, answer } = record;
	const snapshot = gateSnapshotOf(request);
	const target = snapshot.target;
	const isPhase = run.ctx.pack.phases.some((p) => p.id === target);
	const superseded = record.verdict === "superseded";
	const approvedPlan = validApproval({ outcome: answer.outcome, superseded }) && target === PLAN;
	if (approvedPlan) await applyOverrides(run, answer, request.id);
	if (validApproval({ outcome: answer.outcome, superseded })) await runEffects(run, record, target);
	if (!superseded && answer.outcome === "changes_requested" && isPhase) await writeStale(run, request, target);
	const input: GateCommentInput = {
		request: request.id,
		target,
		isPhase,
		answer,
		headSha: request.head_sha,
		waivers: !superseded && answer.choice === WAIVE ? [...snapshot.failingWaivable] : [],
	};
	const shown = snapshot.findings;
	if (shown !== undefined) input.findings = shown;
	if (superseded) input.superseded = true;
	if (approvedPlan) {
		input.locked = await lockedDigests(run, snapshot.units);
		if (run.ctx.agentSkills !== undefined) input.agentSkills = run.ctx.agentSkills;
		// Recorded at the request's HEAD by `spec_gate`; a request stored before that release has neither.
		if (snapshot.requirements !== undefined) input.requirements = snapshot.requirements;
		if (snapshot.requirement_scope !== undefined) input.requirementScope = snapshot.requirement_scope;
	}
	// The record writer stores it: an own `gate` comment for a legacy request, a `gate-result` entry for a prose gate.
	return { gate: { id: `${target}.${request.id}`, data: gateResultFields(input) } };
};
