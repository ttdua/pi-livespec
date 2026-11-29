// The one branch push of `change_push` (every mode): HEAD to `refs/heads/<Branch line>` through `guardedPush`.
// Lives in `src/tools/` because only the tool layer may reach the push path (command-guards "Guarded push").

import { messageOf } from "../core/messages.ts";
import { guardedPush } from "../guard/push.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { WriteContext } from "./guard.ts";

const REMOTE = "origin";

/** Pushes HEAD to the change branch; the refusal text on failure, undefined on success. */
export async function pushBranch(w: WriteContext, branch: string): Promise<string | undefined> {
	try {
		await guardedPush(w.session.exec, w.session.cwd, REMOTE, `HEAD:refs/heads/${branch}`);
		return undefined;
	} catch (error) {
		return `pushing ${branch} failed: ${untrusted(messageOf(error))}.`;
	}
}
