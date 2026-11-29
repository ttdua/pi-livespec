// `change_push` on a draft pull request (ship-phase "Push tool", design D5): the reviewed HEAD, Files and
// durable-docs conditions do not apply (`change_ship` checks them before the draft becomes ready); no `ship` record.

import type { ChangeState } from "../engine/state-types.ts";
import { afterForgeWrite, type ToolResult, type WriteContext } from "../tools/guard.ts";
import { publishSurface } from "./publish-surface.ts";
import { closingRefusal, descendsRefusal, okPush, type PushBranch, refusePush, REMOTE } from "./push-common.ts";
import { renderSurfaces, surfaceNote } from "./render-surface.ts";

/** HEAD must descend from the pushed head, and no commit to publish holds a closing reference. */
async function draftRefusal(w: WriteContext, state: ChangeState, pushedHead: string): Promise<string | undefined> {
	const diverged = await descendsRefusal(w, state, pushedHead);
	if (diverged !== undefined) return diverged;
	return closingRefusal(w, `${pushedHead}..HEAD`);
}

export async function pushDraftMode(w: WriteContext, state: ChangeState, push: PushBranch): Promise<ToolResult<undefined>> {
	const { branch, head } = state.git;
	const pr = state.pr;
	if (pr?.pushedHead === undefined) return refusePush(`the pushed head of ${branch} is unknown: ${REMOTE}/${branch} does not exist; fetch it, or check the Branch line.`);
	const refusal = await draftRefusal(w, state, pr.pushedHead);
	if (refusal !== undefined) return refusePush(refusal);
	const unchanged = pr.pushedHead === head;
	if (!unchanged) {
		const pushFailure = await push(branch);
		if (pushFailure !== undefined) return refusePush(pushFailure);
	}
	const published = await publishSurface(w.forge, pr.number, await renderSurfaces(w.forge, state), (await w.forge.whoami()).login);
	await afterForgeWrite(w.session, state.issue.number);
	const lead = unchanged ? `There is nothing to push: ${branch} is already at ${head.slice(0, 7)} on ${REMOTE}.` : `Pushed ${branch} at ${head.slice(0, 7)} to draft pull request #${pr.number}.`;
	return okPush(w, `${lead} Rendered the body and status comment.${surfaceNote(published)}`);
}
