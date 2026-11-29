// `change_push` on a draft pull request (ship-phase "Push tool", design D5): the reviewed HEAD, Files and
// durable-docs conditions do not apply (`change_ship` checks them before the draft becomes ready); no `ship` record.

import { messageOf } from "../core/messages.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { pushBranch } from "../tools/push-branch.ts";
import { afterForgeWrite, type ToolResult, type WriteContext } from "../tools/guard.ts";
import { publishSurface } from "./publish-surface.ts";
import { closingRefusal, okPush, refusePush, REMOTE } from "./push-common.ts";
import { renderSurfaces, surfaceNote } from "./render-surface.ts";

/** HEAD must descend from the pushed head, and no commit to publish holds a closing reference. */
async function draftRefusal(w: WriteContext, state: ChangeState, pushedHead: string): Promise<string | undefined> {
	let descends: boolean;
	try {
		descends = await w.session.git.isAncestor(pushedHead, state.git.head);
	} catch (error) {
		return `cannot check whether HEAD descends from the pushed head ${pushedHead.slice(0, 7)}: ${untrusted(messageOf(error))}.`;
	}
	if (!descends) return `the pushed head ${pushedHead.slice(0, 7)} is not an ancestor of HEAD ${state.git.head.slice(0, 7)}: ${REMOTE}/${state.git.branch} diverged from this branch; reconcile it before pushing.`;
	return closingRefusal(w, `${pushedHead}..HEAD`);
}

export async function pushDraftMode(w: WriteContext, state: ChangeState): Promise<ToolResult<undefined>> {
	const { branch, head } = state.git;
	const pr = state.pr;
	if (pr?.pushedHead === undefined) return refusePush(`the pushed head of ${branch} is unknown: ${REMOTE}/${branch} does not exist; fetch it, or check the Branch line.`);
	const refusal = await draftRefusal(w, state, pr.pushedHead);
	if (refusal !== undefined) return refusePush(refusal);
	const unchanged = pr.pushedHead === head;
	if (!unchanged) {
		const pushFailure = await pushBranch(w, branch);
		if (pushFailure !== undefined) return refusePush(pushFailure);
	}
	const published = await publishSurface(w.forge, pr.number, await renderSurfaces(w.forge, state), (await w.forge.whoami()).login);
	await afterForgeWrite(w.session, state.issue.number);
	const lead = unchanged ? `There is nothing to push: ${branch} is already at ${head.slice(0, 7)} on ${REMOTE}.` : `Pushed ${branch} at ${head.slice(0, 7)} to draft pull request #${pr.number}.`;
	return okPush(w, `${lead} Rendered the body and status comment.${surfaceNote(published)}`);
}
