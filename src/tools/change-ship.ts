// `change_ship` (ship-phase "Ship tool", design D5, D15): thin over `src/ship/`: check (poll, ledger, refusals, linked
// pull request, freshness), push (the checked commit through `guardedPush`) and a resumable publish. A stale ship approval
// writes only a `stale` comment listing `ship`. The whole call runs under the evidence lock, so two parallel calls cannot
// open two pull requests: the second sees the `PR:` line and refuses.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { messageOf } from "../core/messages.ts";
import { withEvidenceLock } from "../evidence/lock.ts";
import { guardedPush } from "../guard/push.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { pollFeedback } from "../ship/feedback-poll.ts";
import type { ShipPoll } from "../ship/poll-gate.ts";
import { SHIP_PHASE } from "../ship/phase.ts";
import { checkShip } from "../ship/ship-check.ts";
import { publishShip, shipRefuse } from "../ship/ship-publish.ts";
import { type PushChecked, pushShip } from "../ship/ship-push.ts";
import { type ToolResult, toolResult } from "./guard.ts";
import { registerLivespecTool } from "./register.ts";
import { withStep } from "./request-flow.ts";
import { childRefusal, type ToolCtx } from "./subagent-target.ts";

const TOOL = "change_ship";
const REMOTE = "origin";

/** The one push of `change_ship`: the checked commit to `refs/heads/<branch>`; the refusal text on failure. */
const checkedPush = (cwd: string, exec: Parameters<typeof guardedPush>[0]): PushChecked => async (branch, sha) => {
	try {
		await guardedPush(exec, cwd, REMOTE, `${sha}:refs/heads/${branch}`);
		return undefined;
	} catch (error) {
		return `pushing ${branch} failed: ${untrusted(messageOf(error))}.`;
	}
};

async function ship(poll: ShipPoll): Promise<ToolResult<undefined>> {
	const checked = await checkShip(poll);
	if ("refused" in checked) return shipRefuse(checked.refused);
	if ("stale" in checked) {
		return toolResult(withStep(checked.session, `${TOOL} refused as stale: ${untrusted(checked.stale)}. A stale comment lists ${SHIP_PHASE}; request the ship gate again. Nothing was pushed or opened.`), undefined, true);
	}
	const { ship: s, linked } = checked;
	const refused = await pushShip(s, checkedPush(s.w.session.cwd, s.w.session.exec));
	if (refused !== undefined) return shipRefuse(refused);
	return publishShip(s, linked);
}

export function runChangeShip(ctx: ToolCtx, deps: { poll: ShipPoll } = { poll: pollFeedback }): Promise<ToolResult<undefined>> {
	const child = childRefusal(TOOL, ctx);
	if (child) return Promise.resolve(child);
	return withEvidenceLock(() => ship(deps.poll));
}

export function registerChangeShip(pi: ExtensionAPI): void {
	registerLivespecTool(pi, {
		name: TOOL,
		label: "Ship the change",
		description:
			"Push the change branch and make its one pull request ready for review (opening it when the issue has no PR line), then record the ship record on the change issue. Polls pull request feedback first. Runs in ship once the ship gate is approved at HEAD; refuses (pushing nothing) on any unmet condition, and on new human input since the ship gate it marks the ship gate stale.",
		// Plain JSON-schema literal; cast avoids a typebox dependency. No parameter reaches the remote or the refspec.
		parameters: { type: "object", properties: {} } as never,
		execute: (_id, _params, _signal, _update, ctx) => runChangeShip(ctx as ToolCtx),
	});
}
