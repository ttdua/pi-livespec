// Done units whose latest receipt is not yet on the pushed head (flow-engine "Change state from issue and git").

import type { Change } from "../core/change.ts";
import type { UnitEvidence } from "../evidence/unit-state.ts";
import { type Git, GitError } from "./git.ts";

export type UnpushedFacts = { units: string[]; /** Why the unpushed units cannot be told; `units` is then not an answer. */ unknown?: string; warnings: string[] };

/**
 * Done units whose latest receipt `post.sha` is not an ancestor of `pushedHead`, in body order. When there is a done
 * unit with a receipt and the pushed head is unknown, or git cannot check a receipt commit, the answer is `unknown`,
 * never an empty list (flow-engine "Change state from issue and git").
 */
export async function unpushedUnits(git: Git, change: Change, evidence: UnitEvidence, pushedHead: string | undefined): Promise<UnpushedFacts> {
	const facts: UnpushedFacts = { units: [], warnings: [] };
	const receipted = change.units.filter((u) => u.done && evidence.receipts[u.id]?.at(-1)?.post.sha !== undefined);
	if (receipted.length === 0) return facts;
	if (pushedHead === undefined) return { ...facts, unknown: "the pushed head is not known: origin/<branch> does not exist" };
	for (const unit of receipted) {
		const sha = evidence.receipts[unit.id]?.at(-1)?.post.sha as string;
		try {
			if (!(await git.isAncestor(sha, pushedHead))) facts.units.push(unit.id);
		} catch (error) {
			if (!(error instanceof GitError)) throw error;
			const why = `cannot tell whether ${unit.id} is pushed: ${error.stderr.trim() || error.message}`;
			facts.warnings.push(why);
			facts.unknown ??= why;
		}
	}
	return facts;
}
