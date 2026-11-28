// `subagent_abort <id> <reason>`: stops a child that waits on a question and records `ABORTED` (not an attempt, never respawned).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ChangeState } from "../engine/state-types.ts";
import { basisFacts } from "../subagents/answer-basis.ts";
import { findExecutor, knows } from "../subagents/executor.ts";
import { claim, release, targetKey, update } from "../subagents/in-flight.ts";
import { dispatchComment, type DispatchQuestionData, latestQuestionIndex, pendingQuestionOf, questionsAsked } from "../subagents/records.ts";
import { isDispatchData } from "../subagents/validate.ts";
import { prepareWrite, requireChange, type ToolResult, toolResult, type WriteContext } from "./guard.ts";
import { registerLivespecTool } from "./register.ts";
import { withStep } from "./request-flow.ts";
import { questionBudget } from "./subagent-outcome.ts";
import { defaultSubagentDeps, recordDeps, type SubagentToolDeps } from "./subagent-request.ts";
import { argsOf, childRefusal, refusal, type Target, type ToolCtx } from "./subagent-target.ts";

const TOOL = "subagent_abort";

export type AbortParams = { id: string; reason: string };

type Question = Extract<DispatchQuestionData, { status: "QUESTION" }>;

const targetOf = (q: Question): Target => ({ role: q.role, ...(q.unit === undefined ? {} : { unit: q.unit }), ...(q.subject === undefined ? {} : { subject: q.subject }), ...(q.finding === undefined ? {} : { finding: q.finding }) });

type Aborted = Extract<DispatchQuestionData, { status: "ABORTED" }>;
const isAborted = (d: DispatchQuestionData): boolean => d.status === "ABORTED";

const sameTarget = (d: Aborted, t: Target): boolean => d.role === t.role && d.unit === t.unit && d.subject === t.subject && d.finding === t.finding;

export async function runSubagentAbort(p: AbortParams, ctx: ToolCtx): Promise<ToolResult<undefined>> {
	const child = childRefusal(TOOL, ctx);
	if (child) return child;
	if (typeof p.reason !== "string" || p.reason.trim() === "") return refusal(TOOL, "the reason is empty.");
	const first = await changeOf(p);
	if ("refusal" in first) return first.refusal;
	const t = targetOf(first.q);
	const key = targetKey(first.state.issue.number, t);
	const running = claim(key);
	if (running !== undefined) return refusal(TOOL, `${argsOf(t)} is already running as child ${running}; wait for it.`);
	try {
		update(key, p.id);
		// Read again under the claim: a call that finished meanwhile may have answered or aborted this question.
		const fresh = await changeOf(p);
		if ("refusal" in fresh) return fresh.refusal;
		const bound = loopBound(fresh.state, fresh.w, fresh.q, p.id);
		if (bound !== undefined) return refusal(TOOL, bound);
		return await abortRun(fresh.w, fresh.state, fresh.q, p);
	} finally {
		release(key);
	}
}

/** The writable change with the child's pending question, from a refreshed session. */
async function changeOf(p: AbortParams): Promise<{ w: WriteContext; state: ChangeState; q: Question } | { refusal: ToolResult<undefined> }> {
	const w = await prepareWrite();
	if (!w.ok) return { refusal: refusal(TOOL, w.message) };
	const change = requireChange(w.session);
	if (!change.ok) return { refusal: refusal(TOOL, change.message) };
	const q = pendingQuestionOf(change.state.marked, p.id);
	if (q === undefined) return { refusal: refusal(TOOL, `no child ${p.id} has a pending question in this change.`) };
	return { w, state: change.state, q };
}

/**
 * Why the abort needs a stuck report first; undefined when it may go on. The stuck report must follow the anchor: the latest
 * `ABORTED` of the same target, and, when the child is over budget, the latest `QUESTION` of its RETRY chain.
 */
function loopBound(state: ChangeState, w: WriteContext, q: Question, id: string): string | undefined {
	const t = targetOf(q);
	const overBudget = questionsAsked(state.marked, id) > questionBudget(w.pack);
	const abortedAt = state.marked.map((m, i) => (m.kind === "dispatch" && isDispatchData(m.data) && isAborted(m.data as DispatchQuestionData) && sameTarget(m.data as Aborted, t) ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
	if (!overBudget && abortedAt < 0) return undefined;
	const anchor = Math.max(abortedAt, overBudget ? latestQuestionIndex(state.marked, id) : -1);
	if (basisFacts(state).stuckSince(anchor)) return undefined;
	return overBudget
		? `child ${id} is past the question budget; send a stuck report with spec_stuck first.`
		: `${argsOf(t)} was aborted before; send a stuck report with spec_stuck instead of aborting again.`;
}

/** Stops the child when the executor still knows it and records `ABORTED` either way. */
async function abortRun(w: WriteContext, state: ChangeState, q: Question, p: AbortParams): Promise<ToolResult<undefined>> {
	const found = findExecutor();
	let note = "";
	if (found.ok && knows(found.service, p.id)) {
		try {
			found.service.abort(p.id);
		} catch (e) {
			note = ` The abort call failed (${e instanceof Error ? e.message : String(e)}); the child may still run.`;
		}
	}
	const t = targetOf(q);
	await recordDeps(w, state.issue.number).record(dispatchComment({ status: "ABORTED", role: q.role, ...(q.unit === undefined ? {} : { unit: q.unit }), ...(q.subject === undefined ? {} : { subject: q.subject }), ...(q.finding === undefined ? {} : { finding: q.finding }), agentId: p.id, ...(q.attempt === undefined ? {} : { attempt: q.attempt }), reason: p.reason }));
	return toolResult(withStep(w.session, `${TOOL}: child ${p.id} (${argsOf(t)}) is aborted and recorded; this is not an attempt. Dispatch ${argsOf(t)} again when ready.${note}`), undefined, false);
}

export function registerSubagentAbort(pi: ExtensionAPI, _deps: SubagentToolDeps = defaultSubagentDeps): void {
	registerLivespecTool(pi, {
		name: TOOL,
		label: "Abort a livespec subagent",
		description:
			"Stop a child that waits on a question and record ABORTED with the reason. An abort is not an attempt and the child is never respawned. A second abort of the same target, or of a child past the question budget, needs a stuck report (spec_stuck) first.",
		// Plain JSON-schema literal; cast avoids a typebox dependency.
		parameters: { type: "object", properties: { id: { type: "string", description: "Agent id of the child" }, reason: { type: "string" } }, required: ["id", "reason"] } as never,
		execute: (_id, params, _signal, _update, ctx) => runSubagentAbort(params as AbortParams, ctx as never),
	});
}
