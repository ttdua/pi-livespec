// Done units whose latest receipt is not yet on the pushed head (flow-engine "Change state from issue and git").

import type { Change } from "../core/change.ts";
import type { UnitEvidence } from "../evidence/unit-state.ts";
import { type Git, GitError } from "./git.ts";

export type UnpushedFacts = { units: string[]; warnings: string[] };

/**
 * Done units whose latest receipt `post.sha` is not an ancestor of `pushedHead`, in body order. Without a pushed head
 * nothing is unpushed. A commit git cannot check leaves its unit out and adds a warning.
 */
export async function unpushedUnits(git: Git, change: Change, evidence: UnitEvidence, pushedHead: string | undefined): Promise<UnpushedFacts> {
	const facts: UnpushedFacts = { units: [], warnings: [] };
	if (pushedHead === undefined) return facts;
	for (const unit of change.units.filter((u) => u.done)) {
		const sha = evidence.receipts[unit.id]?.at(-1)?.post.sha;
		if (sha === undefined) continue;
		try {
			if (!(await git.isAncestor(sha, pushedHead))) facts.units.push(unit.id);
		} catch (error) {
			if (!(error instanceof GitError)) throw error;
			facts.warnings.push(`cannot tell whether ${unit.id} is pushed: ${error.stderr.trim() || error.message}`);
		}
	}
	return facts;
}
