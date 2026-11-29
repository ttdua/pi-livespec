// A unit's commits and their `Livespec-Unit` trailer (design D8).

import type { Git } from "../engine/git.ts";
import type { ChangeState } from "../engine/state-types.ts";

export type UnitCommit = { sha: string; unit?: string };

const TRAILER = /^Livespec-Unit:[ \t]*(U\d+)[ \t]*$/m;

/** The unit named by the trailer in the last paragraph of `message`. */
function trailerOf(message: string): string | undefined {
	const paragraphs = message.trim().split(/\n[ \t]*\n/);
	return TRAILER.exec(paragraphs.at(-1) ?? "")?.[1];
}

/**
 * The tip of a unit's commits: the lane head that the unit's recorded lane merge brought in, else HEAD.
 * Never derived from a merge's parent count: a `change_sync` merge at HEAD also has two parents.
 */
export function unitTip(state: ChangeState, unit: string): string {
	return state.subagents.mergedLaneHeads?.[unit] ?? state.git.head;
}

/** The unit's commits in `pre..tip`: first-parent, no merges, oldest first, each with the unit its trailer names. */
export async function unitCommits(git: Git, pre: string, tip: string): Promise<UnitCommit[]> {
	const commits = await git.unitRangeCommits(`${pre}..${tip}`);
	return commits.map(({ sha, message }) => {
		const unit = trailerOf(message);
		return unit === undefined ? { sha } : { sha, unit };
	});
}
