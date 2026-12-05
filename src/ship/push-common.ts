// The pieces `change_push` modes share (ship-phase "Push tool"): the refusal and result wording, the commit
// message check.

import { messageOf } from "../core/messages.ts";
import type { Session } from "../hooks/session.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { type ToolResult, toolResult, type WriteContext } from "../tools/guard.ts";
import { withStep, withWarning } from "../tools/request-flow.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { closingCommitsRefusal } from "./ship-refusals.ts";

/** The branch push, handed in by the tool layer (only `src/tools/` reaches the guarded push path): the refusal text, or undefined on success. */
export type PushBranch = (branch: string) => Promise<string | undefined>;

export const PUSH_TOOL = "change_push";
export const REMOTE = "origin";

export const refusePush = (message: string): ToolResult<undefined> => toolResult(`${PUSH_TOOL} refused: ${message} Nothing was pushed.`, undefined, true);
export const failPush = (message: string, session?: Session): ToolResult<undefined> => toolResult(session === undefined ? `${PUSH_TOOL} failed: ${message}` : withWarning(session, `${PUSH_TOOL} failed: ${message}`), undefined, true);
export const okPush = (w: WriteContext, text: string): ToolResult<undefined> => toolResult(withStep(w.session, text), undefined);

/** The refusal when HEAD does not descend from the pushed head (or that cannot be checked); undefined when it does. */
export async function descendsRefusal(w: WriteContext, state: ChangeState, pushedHead: string): Promise<string | undefined> {
	let descends: boolean;
	try {
		descends = await w.session.git.isAncestor(pushedHead, state.git.head);
	} catch (error) {
		return `cannot check whether HEAD descends from the pushed head ${pushedHead.slice(0, 7)}: ${untrusted(messageOf(error))}.`;
	}
	if (descends) return undefined;
	return `the pushed head ${pushedHead.slice(0, 7)} is not an ancestor of HEAD ${state.git.head.slice(0, 7)}: ${REMOTE}/${state.git.branch} diverged from this branch; reconcile it before pushing.`;
}

/** A refusal when a commit message of `range` holds a closing reference; undefined when none does. */
export async function closingRefusal(w: WriteContext, range: string): Promise<string | undefined> {
	return closingCommitsRefusal(await w.session.git.messages(range));
}
