// The forge writes of `change_ship` after the push (design D5): the `PR:` ownership line and the `ship` record.

import { isLegacyBody, legacyBodyRefusal } from "../core/legacy-body.ts";
import { messageOf } from "../core/messages.ts";
import { setHeaderLine } from "../core/sections.ts";
import type { Forge } from "../forge/types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { writeBodyWithRetry } from "./versioned-write.ts";
import { type ShipRecord, shipComment } from "./records.ts";

const PR_KEY = "PR";

/** Read at a side-effect boundary, not from the earlier ship snapshot. */
export async function freshLegacyRefusal(forge: Pick<Forge, "getIssue">, issue: number, tool: string): Promise<string | undefined> {
	return legacyBodyRefusal(tool, (await forge.getIssue(issue)).body, issue)?.replace(/ Nothing was written\.$/, "");
}

class LegacyShipBody extends Error {}

export type WriteOutcome = { ok: true } | { ok: false; message: string };

/** Writes `PR: #<pr>` with a versioned body write; one retry after re-reading when the issue changed. */
export async function writePrLine(forge: Pick<Forge, "getIssue" | "updateIssueBody">, issue: number, pr: number, tool = "change_ship"): Promise<WriteOutcome> {
	const rerun = `the pull request #${pr} is open; run ${tool} again to record it.`;
	try {
		const written = await writeBodyWithRetry(forge, issue, (body) => {
			if (isLegacyBody(body)) throw new LegacyShipBody(`the body of #${issue} is in the old format; run /livespec migrate-comments #${issue} first`);
			return setHeaderLine(body, PR_KEY, `#${pr}`);
		});
		if (written.status !== "conflict") return { ok: true };
		return { ok: false, message: `the issue #${issue} kept changing while PR: #${pr} was written; ${rerun}` };
	} catch (error) {
		if (error instanceof LegacyShipBody) return { ok: false, message: `${error.message}; ${rerun}` };
		return { ok: false, message: `writing PR: #${pr} to #${issue} failed (${untrusted(messageOf(error))}); ${rerun}` };
	}
}

/** Posts the own `ship` record; a failure is reported, since the `PR:` line is already written. */
export async function postShipRecord(forge: Pick<Forge, "getIssue" | "createComment">, issue: number, record: ShipRecord, done = `PR: #${record.pr} is recorded`, next = "change_push records the next pushed head", tool = "change_ship"): Promise<WriteOutcome> {
	try {
		const legacy = await freshLegacyRefusal(forge, issue, tool);
		if (legacy) return { ok: false, message: `${done}, but ${legacy}` };
		await forge.createComment(issue, shipComment(record));
		return { ok: true };
	} catch (error) {
		return { ok: false, message: `${done}, but posting the ship record failed (${untrusted(messageOf(error))}); ${next}.` };
	}
}
