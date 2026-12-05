import { messageOf } from "../core/messages.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { Ledger } from "../ledger/index.ts";

export class ProposalLedgerUnreadable extends Error {}

/** Even a tombstone is a unit-plan entry; absence can only be established from a complete, fetched ledger. */
export async function hasPlanHistory(ledger: Pick<Ledger, "ensureFetched" | "read">, n: number): Promise<boolean> {
	try {
		if (await ledger.ensureFetched(n) !== "fetched") throw new Error("the current ledger could not be fetched");
		const read = await ledger.read(n);
		if (read.unreadable?.length) throw new Error(read.unreadable.join("; "));
		return read.entries.some((entry) => entry.kind === "unit-plan");
	} catch (error) {
		throw new ProposalLedgerUnreadable(`the ledger of #${n} cannot be read completely (${untrusted(messageOf(error))}); retry once it is readable`);
	}
}
