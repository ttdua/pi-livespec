// Ledger fixtures for tests without a repository: an empty in-memory ledger, and ledger records
// built the way `mergeRecords` maps entries, for pure readers of `MarkedComment[]`.

import { LEDGER_KINDS, type LedgerKind } from "../../src/core/record-kinds.ts";
import { filterMarked, type MarkedComment } from "../../src/forge/markers.ts";
import type { Forge } from "../../src/forge/types.ts";
import type { Session } from "../../src/hooks/session.ts";
import { lastForgeRef } from "../../src/ledger/merge.ts";
import { appendEntry } from "../../src/ledger/store.ts";
import { BOT_LOGIN } from "../forge/world.ts";
import { type AppendInput, type LedgerEntry, LedgerError } from "../../src/ledger/entry.ts";
import type { Ledger } from "../../src/ledger/index.ts";

/** A ledger with no entries that is always fetched and never pending; `append` refuses. */
export function emptyLedger(): Ledger {
	return {
		read: async () => ({ entries: [], warnings: [] }),
		append: async () => {
			throw new Error("emptyLedger does not take appends");
		},
		appendMigrated: async () => {
			throw new Error("emptyLedger does not take appends");
		},
		ensureFetched: async () => "fetched",
		sync: async () => ({ status: "synced" }),
		pending: async () => false,
		remove: async () => ({ remote: "gone" }),
		background: async () => {},
	};
}

let refCounter = 0;

/** A `source: "ledger"` record for `input`; `ref` defaults to `<id>~<8 hex>`, unique per call. */
export function ledgerRecord(input: AppendInput & { kind: LedgerKind }, opts: { ref?: string; at?: string; from?: string } = {}): MarkedComment {
	const ref = opts.ref ?? `${input.id}~${(++refCounter).toString(16).padStart(8, "0")}`;
	return {
		ref,
		source: "ledger",
		kind: input.kind,
		id: input.id,
		author: "",
		data: input.data,
		createdAt: opts.at ?? new Date(0).toISOString(),
		...(opts.from === undefined ? {} : { from: opts.from }),
	};
}

/** What `appendSeed` needs from a tool harness. */
type SeedTarget = { root: string; n: number; world: { forge: Forge }; session: Session };

/**
 * Appends `input` to the change's ledger, anchored after the last own comment, then refreshes the session.
 * Local write only: no fetch and no background sync per entry.
 */
export async function appendSeed(h: SeedTarget, input: AppendInput, o: { refresh?: boolean } = {}): Promise<void> {
	const after = lastForgeRef(filterMarked(await h.world.forge.listComments(h.n), BOT_LOGIN).comments);
	await appendEntry(h.session.exec, h.root, h.n, { ...input, ...(after === undefined ? {} : { after }) });
	if (o.refresh === false) return;
	await h.session.comments?.invalidate(h.n);
	await h.session.refresh();
}

/** Bodies of the change's forge comments that carry a ledger-kind marker; empty once nothing writes them as comments. */
export async function ledgerKindComments(h: { n: number; world: { forge: Forge } }): Promise<string[]> {
	const bodies = (await h.world.forge.listComments(h.n)).map((c) => c.body);
	return bodies.filter((b) => LEDGER_KINDS.some((k) => b.startsWith(`<!-- livespec:${k}:`)));
}

/** An in-memory ledger: appends keep order and honour `refuseIf` (a refused append throws `LedgerError("refused")`). */
export function memoryLedger(seed: AppendInput[] = []): Ledger & { entries: LedgerEntry[] } {
	const entries: LedgerEntry[] = [];
	let seq = 0;
	const add = (input: AppendInput): LedgerEntry => {
		if (input.refuseIf?.(entries)) throw new LedgerError("refused", `the append of \`${input.kind}\` ${input.id} was refused`);
		seq += 1;
		const entry: LedgerEntry = { ref: `${input.id}~${seq.toString(16).padStart(8, "0")}`, kind: input.kind, id: input.id, seq, at: new Date(Date.UTC(2026, 10, 20, 10, 0, seq)).toISOString(), data: input.data, ...(input.after === undefined ? {} : { after: input.after }) };
		entries.push(entry);
		return entry;
	};
	for (const s of seed) add(s);
	return {
		...emptyLedger(),
		entries,
		read: async () => ({ entries: [...entries], warnings: [] }),
		append: async (_n, input) => add(input),
	};
}
