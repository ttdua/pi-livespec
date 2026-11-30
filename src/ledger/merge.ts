// One causally ordered list of own records: forge comments in forge order, each ledger entry
// placed after the comment its `after` anchor names (design D3).

import type { MarkedComment } from "../forge/markers.ts";
import type { LedgerEntry } from "./entry.ts";

/** The slot of entries placed before every comment. */
const BEFORE_ALL = -1;

/**
 * The own comments and entries (in ledger read order) as one list; `project` maps an entry to its record (dropped when
 * undefined, the slot is the entry's either way). Every "latest"/"newer" comparison uses positions in it. */
export function mergeRecords(comments: MarkedComment[], entries: LedgerEntry[], project: (e: LedgerEntry) => MarkedComment | undefined = ledgerAsRecord): MarkedComment[] {
	const slots = new Map<number, MarkedComment[]>();
	for (const entry of entries) {
		const record = project(entry);
		if (record === undefined) continue;
		const slot = slotOf(comments, entry);
		const placed = slots.get(slot);
		if (placed) placed.push(record);
		else slots.set(slot, [record]);
	}
	return [...(slots.get(BEFORE_ALL) ?? []), ...comments.flatMap((c, i) => [c, ...(slots.get(i) ?? [])])];
}

/** True when `ref` names `m`: its own reference, or the forge comment a migrated entry was copied from. */
export function matchesRef(m: MarkedComment, ref: string): boolean {
	return m.ref === ref || m.from === ref;
}

/** The reference of the last forge record, the `after` anchor of an entry appended now. */
export function lastForgeRef(marked: MarkedComment[]): string | undefined {
	for (let i = marked.length - 1; i >= 0; i--) if (marked[i]?.source === "forge") return marked[i]?.ref;
	return undefined;
}

/** The comment index the entry follows: its anchor, else the last comment created at or before it. */
function slotOf(comments: MarkedComment[], entry: LedgerEntry): number {
	const anchor = entry.after === undefined ? -1 : comments.findIndex((c) => c.ref === entry.after);
	if (anchor !== -1) return anchor;
	const at = Date.parse(entry.at);
	let last = BEFORE_ALL;
	comments.forEach((c, i) => {
		if (c.createdAt !== undefined && Date.parse(c.createdAt) <= at) last = i;
	});
	return last;
}

/** The own record a ledger entry reads as once placed in the merged list (`source: "ledger"`, no forge author). */
export function ledgerAsRecord(e: LedgerEntry): MarkedComment {
	return { ref: e.ref, source: "ledger", kind: e.kind, id: e.id, author: "", data: e.data, createdAt: e.at, ...(e.from === undefined ? {} : { from: e.from }), ...(e.after === undefined ? {} : { after: e.after }) };
}
