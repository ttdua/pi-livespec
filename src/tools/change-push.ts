// `change_push` (ship-phase "Push tool", design D5): polls pull request feedback, then acts by the state of the
// pull request — open the draft (no `PR` line, `build`), push a draft, or push reviewed fixes to a ready pull request
// (`ship`). The mode handlers live in `src/ship/`; this file holds the order of the refusals. The whole call runs under
// the evidence lock.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { messageOf } from "../core/messages.ts";
import { guardedPush } from "../guard/push.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { withEvidenceLock } from "../evidence/lock.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { Session } from "../hooks/session.ts";
import { baseOf, linkedPullRequest } from "../ship/linked-pull-request.ts";
import { type Pin, pinOf, pinRefusal } from "../ship/push-pin.ts";
import { settleLedger } from "../ship/ledger-settle.ts";
import { pollFeedback } from "../ship/feedback-poll.ts";
import { ingestedRefusal, runPoll, type ShipPoll } from "../ship/poll-gate.ts";
import { SHIP_PHASE } from "../ship/phase.ts";
import { openDraftMode } from "../ship/push-open.ts";
import { pushDraftMode } from "../ship/push-draft.ts";
import { pushReadyMode } from "../ship/push-ready.ts";
import { PUSH_TOOL, type PushBranch, refusePush, REMOTE } from "../ship/push-common.ts";
import { freshLegacyRefusal } from "../ship/ship-writes.ts";
import { cleanBranchRefusal, shipPhaseRefusal } from "../ship/ship-refusals.ts";
import { prepareWrite, requireChange, type ToolResult, type WriteContext } from "./guard.ts";
import { registerLivespecTool } from "./register.ts";
import { childRefusal, type ToolCtx } from "./subagent-target.ts";

const PUSH_PHASES: readonly string[] = ["build", "review", SHIP_PHASE];

/** Only in `ship` does ingested feedback stop the push: in `build` it becomes findings and the fix push must go through. */
function ingestedPushRefusal(ingested: number, phase: string): string | undefined {
	return phase === SHIP_PHASE ? ingestedRefusal(ingested) : undefined;
}

/** The phase must be `build`, `review` or `ship`. */
function phaseRefusal(state: ChangeState): string | undefined {
	const phase = state.phase.kind === "ok" ? state.phase.id : undefined;
	if (phase !== undefined && PUSH_PHASES.includes(phase)) return undefined;
	return `the change is in ${phase ?? "no phase"}; ${PUSH_TOOL} runs in build, review or ${SHIP_PHASE}.`;
}

/** The phase of the current change card before the poll (a poll in `ship` may move the change to `review`). */
function phaseOf(session: Session): string {
	const { card } = session;
	return card.kind === "change" && card.state.phase.kind === "ok" ? card.state.phase.id : "";
}

type Mode = "open" | "draft" | "ready";

/** The mode the `PR` line and the pull request decide, or the refusal. */
function modeOf(state: ChangeState, phase: string): Mode | string {
	if (state.change.header.pr === undefined) return phase === "build" ? "open" : `the issue has no PR line: ${PUSH_TOOL} opens the draft in build only; run change_ship in ${SHIP_PHASE}.`;
	const { pr } = state;
	if (pr === undefined) return `the pull request ${untrusted(state.change.header.pr)} cannot be read (see the warnings): run spec_next again once the forge answers.`;
	if (pr.state !== "open" || pr.merged) return `pull request #${pr.number} is ${pr.merged ? "merged" : "closed"}, not open.`;
	if (pr.draft) return "draft";
	return shipPhaseRefusal(state, PUSH_TOOL) ?? "ready";
}

/** The one branch push of `change_push` (every mode): the checked commit to `refs/heads/<branch>` (pinned refspec) through `guardedPush`; the refusal text on failure. */
const branchPusher = (w: WriteContext, n: number, pin: Pin): PushBranch => async (branch) => {
	const moved = await pinRefusal(w, n, pin);
	if (moved !== undefined) return moved;
	const legacy = await freshLegacyRefusal(w.forge, n, PUSH_TOOL);
	if (legacy) return legacy;
	try {
		await guardedPush(w.session.exec, w.session.cwd, REMOTE, `${pin.head}:refs/heads/${branch}`);
		return undefined;
	} catch (error) {
		return `pushing ${branch} failed: ${untrusted(messageOf(error))}.`;
	}
};

async function push(deps: { poll: ShipPoll }): Promise<ToolResult<undefined>> {
	const w = await prepareWrite();
	if (!w.ok) return refusePush(w.message);
	const before = requireChange(w.session);
	if (before.ok) {
		const legacy = await freshLegacyRefusal(w.forge, before.state.issue.number, PUSH_TOOL);
		if (legacy) return refusePush(legacy);
	}
	const phaseBefore = phaseOf(w.session);
	const polled = await runPoll(deps.poll, w.session);
	if ("refusal" in polled) return refusePush(polled.refusal);
	const ingested = ingestedPushRefusal(polled.ingested, phaseBefore);
	if (ingested !== undefined) return refusePush(ingested);
	const change = requireChange(w.session);
	if (!change.ok) return refusePush(change.message);
	const early = phaseRefusal(change.state);
	if (early !== undefined) return refusePush(early);
	const phase = change.state.phase.kind === "ok" ? change.state.phase.id : "";
	const local = cleanBranchRefusal(change.state);
	if (local !== undefined) return refusePush(local);
	const first = modeOf(change.state, phase);
	if (first !== "open" && first !== "draft" && first !== "ready") return refusePush(first);
	const settled = await settleLedger(w, change.state.issue.number);
	if (settled !== undefined) return refusePush(settled);
	const fresh = requireChange(w.session);
	if (!fresh.ok) return refusePush(fresh.message);
	const synced = phaseRefusal(fresh.state);
	if (synced !== undefined) return refusePush(synced);
	const mode = modeOf(fresh.state, fresh.state.phase.kind === "ok" ? fresh.state.phase.id : "");
	const pusher = branchPusher(w, fresh.state.issue.number, await pinOf(w, fresh.state));
	if (mode === "draft" || mode === "ready") {
		const linked = await linkedPullRequest(w.forge, fresh.state, { login: (await w.forge.whoami()).login, base: await baseOf(w.session), need: mode });
		if ("refused" in linked) return refusePush(linked.refused);
	}
	if (mode === "open") return openDraftMode(w, fresh.state, pusher);
	if (mode === "draft") return pushDraftMode(w, fresh.state, pusher);
	if (mode === "ready") return pushReadyMode(w, fresh.state, pusher);
	return refusePush(mode);
}

export type { ShipPoll };

export function runChangePush(_params: Record<string, never>, deps: { poll: ShipPoll }, ctx?: ToolCtx): Promise<ToolResult<undefined>> {
	const child = ctx === undefined ? undefined : childRefusal(PUSH_TOOL, ctx);
	if (child) return Promise.resolve(child);
	return withEvidenceLock(() => push(deps));
}

export function registerChangePush(pi: ExtensionAPI): void {
	registerLivespecTool(pi, {
		name: PUSH_TOOL,
		label: "Push the change branch",
		description:
			"Push the change branch to its pull request. In build, the first call opens the draft pull request; later calls push milestones and re-render the body and status. In ship, push reviewed fix commits to the ready pull request. Polls pull request feedback first; refuses (pushing nothing) on any unmet condition.",
		// Plain JSON-schema literal; cast avoids a typebox dependency.
		parameters: { type: "object", properties: {} } as never,
		execute: (_id, params, _signal, _update, ctx) => runChangePush(params as Record<string, never>, { poll: pollFeedback }, ctx as ToolCtx),
	});
}
