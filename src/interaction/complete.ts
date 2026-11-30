// The completion engine (design D2): validate an answer once, record it as an
// own `answer` comment, run the subject's effects (each skipped when already
// applied), and write the result record last. A recorded answer is never
// validated again; `finishApplying` finishes every answer left applying.

import { messageOf } from "../core/messages.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { Answered, RequestRecord } from "./approver.ts";
import { applyAmend } from "./complete-amend.ts";
import { applyDecide } from "./complete-decide.ts";
import { type ApplyFn, type CompletionCtx, type Run, startRun } from "./complete-effects.ts";
import { applyGate } from "./complete-gate.ts";
import { applyQuestion } from "./complete-question.ts";
import { applyStuck } from "./complete-stuck.ts";
import { validateAnswer } from "./complete-validate.ts";
import { ledgerWriter, settleGate, writerFor, writtenResult } from "./complete-writers.ts";
import { type AnswerData, readRequests } from "./requests.ts";

export type { CompletionCtx } from "./complete-effects.ts";
export { validateAnswer } from "./complete-validate.ts";

/**
 * `result` is display text; every part that comes from the forge or the human (by, reason, choice, notes,
 * answer, changed requirement) is wrapped as untrusted.
 */
export type Completion = { status: "completed" | "superseded"; result: string; lost?: true };

const APPLY_BY_PREFIX: [prefix: string, apply: ApplyFn][] = [
	["gate:", applyGate],
	["amend:", applyAmend],
	["question:", applyQuestion],
	["stuck:", applyStuck],
	["decide:", applyDecide],
];

function applyFor(subject: string): ApplyFn {
	const found = APPLY_BY_PREFIX.find(([prefix]) => subject.startsWith(prefix));
	if (!found) throw new Error(`no completion for subject ${subject}`);
	return found[1];
}

/** The recorded answer of `id`, when one exists. */
function recordedAnswer(run: Run, id: string): AnswerData | undefined {
	return readRequests(run.marked).applying.find((a) => a.id === id)?.record;
}

const HUMAN_FIELDS: [label: string, key: "answer" | "notes"][] = [
	["Answer", "answer"],
	["Notes", "notes"],
];

/**
 * The human's own words (question answer, notes), one line each. A recorded answer
 * comes back from comment yaml, so a field that is not a non-empty string is skipped.
 */
function humanLines(answer: Answered): string[] {
	return HUMAN_FIELDS.flatMap(([label, key]) => {
		const value: unknown = answer[key];
		return typeof value === "string" && value !== "" ? [`${label}: ${untrusted(value)}`] : [];
	});
}

/** The reason to show: new reasons are wrapped where they are built, legacy ones (no `reason_wrapped`) as a whole. */
function reasonText(record: AnswerData): string {
	if (record.reason === undefined) return "superseded";
	if (record.reason_wrapped === true) return record.reason;
	// Decision: a legacy reason keeps its pre-#20 rendering, the whole reason wrapped once more (safe, even when it already holds a wrapper).
	return untrusted(record.reason);
}

function summary(record: AnswerData): Completion {
	const { request, answer } = record;
	if (record.verdict === "superseded") {
		return { status: "superseded", result: `${untrusted(request.subject)}: the answer no longer matches the change (${reasonText(record)}); request it again.` };
	}
	const choice = answer.choice === undefined ? "" : ` (choice ${untrusted(answer.choice)})`;
	const head = `${untrusted(request.subject)}: ${answer.outcome}${choice} by ${untrusted(answer.by)} via ${answer.adapter}.`;
	return { status: "completed", result: [head, ...humanLines(answer)].join("\n") };
}

/** The summary of the answer that won, marked `lost`: this session's answer was not recorded. */
const lostTo = (winner: AnswerData): Completion => ({ ...summary(winner), lost: true });

/** A recorded answer and whether this run recorded it; a lost one belongs to another session, which applies it. */
export type Recorded = { record: AnswerData; won: boolean };

/** Records `record` unless another session recorded an answer for the request first; the first answer wins. */
async function recordFirst(run: Run, record: AnswerData): Promise<Recorded> {
	const winner = await writerFor(run, record.request.id).answer(run, record);
	return winner === undefined ? { record, won: true } : { record: winner, won: false };
}

/** Records the validated answer durably, before any effect runs. */
export async function recordAnswer(run: Run, req: RequestRecord, ans: Answered): Promise<Recorded> {
	const verdict = await validateAnswer(run.ctx, req, ans);
	const record: AnswerData = { request: req, answer: ans, verdict: verdict.verdict };
	if (verdict.verdict === "superseded") Object.assign(record, { reason: verdict.reason, reason_wrapped: true });
	return recordFirst(run, record);
}

/**
 * Runs the effects of a recorded answer, then writes its result record last. A prose gate whose result is
 * already written (its settlement failed) is only settled.
 */
export async function applyAnswer(run: Run, record: AnswerData): Promise<Completion> {
	const writer = writerFor(run, record.request.id);
	const written = writer === ledgerWriter ? await writtenResult(run, record.request.id) : undefined;
	if (written !== undefined) await settleGate(run, written);
	else await writer.result(run, await applyFor(record.request.subject)(run, record));
	return summary(record);
}

/**
 * Records `ans` as superseded for `reason` without validating it, then writes the result (phase-gates "Gate supersede
 * while pending"). `reason` is livespec text, so it is stored as already wrapped.
 */
export async function supersedeAnswer(ctx: CompletionCtx, req: RequestRecord, ans: Answered, reason: string): Promise<Completion> {
	const run = startRun(ctx);
	const recorded = recordedAnswer(run, req.id);
	if (recorded !== undefined) return applyAnswer(run, recorded);
	const { record, won } = await recordFirst(run, { request: req, answer: ans, verdict: "superseded", reason, reason_wrapped: true });
	return won ? applyAnswer(run, record) : lostTo(record);
}

/** Completes one answer; an answer already recorded for the request is finished without validation. */
export async function completeAnswer(ctx: CompletionCtx, req: RequestRecord, ans: Answered): Promise<Completion> {
	const run = startRun(ctx);
	const known = recordedAnswer(run, req.id);
	if (known !== undefined) return applyAnswer(run, known);
	const { record, won } = await recordAnswer(run, req, ans);
	return won ? applyAnswer(run, record) : lostTo(record);
}

export type FinishResult = { finished: Completion[]; errors: string[] };

/** Finishes every applying request in comment order; a failure leaves that one applying for the next try. */
export async function finishApplying(ctx: CompletionCtx): Promise<FinishResult> {
	const run = startRun(ctx);
	const out: FinishResult = { finished: [], errors: [] };
	for (const applying of readRequests(run.marked).applying) {
		try {
			out.finished.push(await applyAnswer(run, applying.record));
		} catch (error) {
			out.errors.push(`${applying.subject}: ${messageOf(error)}`);
		}
	}
	return out;
}
