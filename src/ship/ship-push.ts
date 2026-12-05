// The push step of `change_ship` (ship-phase "Ship tool"): the ledger is synced again and HEAD, the branch and the
// ledger tip are compared with the checks, then the checked commit is pushed. The push itself is handed in by the
// tool layer (only `src/tools/` reaches the guarded push path).

import type { Ship } from "./ship-check.ts";
import { pinRefusal } from "./push-pin.ts";
import { freshLegacyRefusal } from "./ship-writes.ts";

/** The branch push of the checked commit: the refusal text on failure, undefined on success. */
export type PushChecked = (branch: string, sha: string) => Promise<string | undefined>;

/** The refusal when the ledger cannot be synced now or any pinned fact moved; undefined once the checked commit is pushed. */
export async function pushShip(s: Ship, push: PushChecked): Promise<string | undefined> {
	const n = s.state.issue.number;
	const ledger = await s.w.ledger.sync(n);
	if (ledger.status !== "synced") return `the ledger could not be pushed: ${ledger.status === "pending" ? ledger.reason : ledger.message}.`;
	const moved = await pinRefusal(s.w, n, { head: s.state.git.head, branch: s.branch, ledgerTip: s.ledgerTip });
	if (moved !== undefined) return moved;
	const legacy = await freshLegacyRefusal(s.w.forge, n, "change_ship");
	if (legacy) return legacy;
	return push(s.branch, s.state.git.head);
}
