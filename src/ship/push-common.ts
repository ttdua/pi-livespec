// The pieces `change_push` modes share (ship-phase "Push tool"): the refusal and result wording, the commit
// message check.

import { type ToolResult, toolResult, type WriteContext } from "../tools/guard.ts";
import { withStep } from "../tools/request-flow.ts";
import { closingCommitsRefusal } from "./ship-refusals.ts";

export const PUSH_TOOL = "change_push";
export const REMOTE = "origin";

export const refusePush = (message: string): ToolResult<undefined> => toolResult(`${PUSH_TOOL} refused: ${message} Nothing was pushed.`, undefined, true);
export const failPush = (message: string): ToolResult<undefined> => toolResult(`${PUSH_TOOL} failed: ${message}`, undefined, true);
export const okPush = (w: WriteContext, text: string): ToolResult<undefined> => toolResult(withStep(w.session, text), undefined);

/** A refusal when a commit message of `range` holds a closing reference; undefined when none does. */
export async function closingRefusal(w: WriteContext, range: string): Promise<string | undefined> {
	return closingCommitsRefusal(await w.session.git.messages(range));
}
