// The checks a branch push is pinned to (command-guards "Guarded push", ship-phase "Push tool"): the tool pushes the
// commit it checked, and refuses when HEAD, the branch or the ledger tip changed since.

import { messageOf } from "../core/messages.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { WriteContext } from "../tools/guard.ts";

export type Pin = { head: string; branch: string; ledgerTip: string | undefined };

/** The pin of the commit and ledger tip the checks read. */
export async function pinOf(w: WriteContext, state: ChangeState): Promise<Pin> {
	return { head: state.git.head, branch: state.git.branch, ledgerTip: (await w.ledger.read(state.issue.number)).tip };
}

/** The refusal when HEAD, the current branch or the ledger tip differs from the pin; undefined when they match. */
export async function pinRefusal(w: WriteContext, n: number, pin: Pin): Promise<string | undefined> {
	try {
		const [head, branch, ledger] = await Promise.all([w.session.git.head(), w.session.git.branch(), w.ledger.read(n)]);
		if (head !== pin.head) return `HEAD moved from ${pin.head.slice(0, 7)} to ${head.slice(0, 7)} while the change was being checked; run the tool again.`;
		if (branch !== pin.branch) return `the current branch changed from ${untrusted(pin.branch)} to ${untrusted(branch)} while the change was being checked; run the tool again.`;
		if (ledger.tip !== pin.ledgerTip) return "the ledger changed while the change was being checked; run the tool again.";
		return undefined;
	} catch (error) {
		return `HEAD, the branch and the ledger tip cannot be re-checked before the push (${untrusted(messageOf(error))}).`;
	}
}
