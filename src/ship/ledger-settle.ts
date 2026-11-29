// The ledger sync every branch push starts with (ledger-store "Ledger sync"): origin never holds a branch whose ledger is missing.

import type { WriteContext } from "../tools/guard.ts";
import { afterLedgerWrite } from "../tools/guard.ts";

/**
 * Syncs the ledger before any check reads the state: when the sync moved the local tip (another clone's entries
 * arrived), the state is rebuilt, so the refusals, freshness check and PR body all see the records that get published.
 * Returns the refusal, or undefined once the ledger is pushed and the state is current.
 */
export async function settleLedger(w: WriteContext, n: number): Promise<string | undefined> {
	const before = (await w.ledger.read(n)).tip;
	const ledger = await w.ledger.sync(n);
	if (ledger.status !== "synced") return `the ledger could not be pushed: ${ledger.status === "pending" ? ledger.reason : ledger.message}.`;
	if ((await w.ledger.read(n)).tip !== before) await afterLedgerWrite(w.session, n);
	return undefined;
}
