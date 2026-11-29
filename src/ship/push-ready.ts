// `change_push` on a ready pull request, `ship` phase only (ship-phase "Push tool", design D5): the reviewed fix
// commits are pushed, the surfaces re-rendered and an own `ship` record posted for the new pushed head.

import { messageOf } from "../core/messages.ts";
import { validApproval } from "../engine/locks.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { Session } from "../hooks/session.ts";
import { pushBranch } from "../tools/push-branch.ts";
import { afterForgeWrite, type ToolResult, type WriteContext } from "../tools/guard.ts";
import { type ShipContext, shipContext } from "./context.ts";
import { durableDocsRule } from "./durable-docs.ts";
import { SHIP_PHASE } from "./phase.ts";
import { publishSurface } from "./publish-surface.ts";
import { closingRefusal, failPush, okPush, PUSH_TOOL, refusePush, REMOTE } from "./push-common.ts";
import { renderSurfaces, surfaceNote } from "./render-surface.ts";
import { latestShipRecord } from "./records.ts";
import { filesRefusal } from "./ship-refusals.ts";
import { postShipRecord } from "./ship-writes.ts";

/** The ship gate is required when `needsShipGate` and no approved ship gate was given at HEAD. */
function reconfirmRefusal(state: ChangeState, context: ShipContext): string | undefined {
	if (!context.needsShipGate) return undefined;
	const gate = state.lock.gates[SHIP_PHASE];
	if (validApproval(gate) && gate?.headSha === state.git.head) return undefined;
	return `the commits since the pushed head change specs/ or the durable-docs confirmation items; the ship gate needs a valid approved result at ${state.git.head.slice(0, 7)}: request it with spec_gate ${SHIP_PHASE}.`;
}

/** The refusals that need the ship context: reviewed HEAD, Files, the pushed head as ancestor, closing messages, durable-docs, re-confirmation. */
async function gitRefusal(w: WriteContext, state: ChangeState, context: ShipContext, pushedHead: string): Promise<string | undefined> {
	const session: Session = w.session;
	if (!context.reviewed.ok) return `HEAD is not reviewed: ${context.reviewed.reason}.`;
	const files = filesRefusal(context.diff.files, state.change.units);
	if (files !== undefined) return files;
	let descends: boolean;
	try {
		descends = await session.git.isAncestor(pushedHead, state.git.head);
	} catch (error) {
		return `cannot check whether HEAD descends from the pushed head ${pushedHead.slice(0, 7)}: ${untrusted(messageOf(error))}.`;
	}
	if (!descends) return `the pushed head ${pushedHead.slice(0, 7)} is not an ancestor of HEAD ${state.git.head.slice(0, 7)}: ${REMOTE}/${state.git.branch} diverged from this branch; reconcile it before pushing.`;
	const closing = await closingRefusal(w, `${pushedHead}..HEAD`);
	if (closing !== undefined) return closing;
	const errors = durableDocsRule(context.facts).errors;
	if (errors.length > 0) return `durable-docs reports: ${untrusted(errors.join("; "))}.`;
	return reconfirmRefusal(state, context);
}

/** Renders the surfaces and posts the `ship` record of HEAD. */
async function renderAndRecord(w: WriteContext, state: ChangeState, context: ShipContext, pr: number, lead: string, withRecord: boolean): Promise<ToolResult<undefined>> {
	const n = state.issue.number;
	const rendered = await renderSurfaces(w.forge, state);
	const published = await publishSurface(w.forge, pr, rendered, rendered.login);
	const record = withRecord
		? await postShipRecord(w.forge, n, { pr, pushedHead: state.git.head, confirmed: durableDocsRule(context.facts).confirm }, lead.replace(/\.$/, ""), `run ${PUSH_TOOL} again to record it`)
		: { ok: true as const };
	await afterForgeWrite(w.session, n);
	if (!record.ok) return failPush(record.message);
	return okPush(w, `${lead}${withRecord ? ` Posted the ship record on #${n}; it is recorded.` : ""}${surfaceNote(published)}`);
}

export async function pushReadyMode(w: WriteContext, state: ChangeState): Promise<ToolResult<undefined>> {
	const pr = state.pr;
	const { branch, head } = state.git;
	if (pr?.pushedHead === undefined) return refusePush(`the pushed head of ${branch} is unknown: ${REMOTE}/${branch} does not exist; fetch it, or check the Branch line.`);
	const context = await shipContext(w.session, state);
	if ("refused" in context) return refusePush(context.refused);
	const refusal = await gitRefusal(w, state, context, pr.pushedHead);
	if (refusal !== undefined) return refusePush(refusal);
	const short = head.slice(0, 7);
	if (pr.pushedHead === head) {
		const recorded = latestShipRecord(state.marked)?.pushedHead === head;
		const lead = recorded ? `There is nothing to push: ${branch} is already at ${short} on ${REMOTE}.` : `${branch} was already pushed at ${short}.`;
		return renderAndRecord(w, state, context, pr.number, lead, !recorded);
	}
	const pushFailure = await pushBranch(w, branch);
	if (pushFailure !== undefined) return refusePush(pushFailure);
	return renderAndRecord(w, state, context, pr.number, `Pushed ${branch} at ${short} to pull request #${pr.number}.`, true);
}

