// Gate ledger entries and their projection as legacy records, for tests of readers of `request`, `answer` and `gate`.

import type { MarkedComment, GateTitleState } from "../../src/forge/markers.ts";
import type { Version } from "../../src/forge/types.ts";
import type { LedgerEntry } from "../../src/ledger/entry.ts";
import { type GateCommentRef, projectGateEntry } from "../../src/ledger/gate-records.ts";
import { mergeRecords } from "../../src/ledger/merge.ts";

let n = 0;
const nextRef = (id: string): string => `${id}~${(++n).toString(16).padStart(8, "0")}`;

type Kind = LedgerEntry["kind"];

/** A gate ledger entry; `at` defaults to the epoch plus the call count, so entries keep creation order. */
export function gateEntry(kind: "gate-request" | "gate-answer" | "gate-result", id: string, data: unknown, o: { at?: string; after?: string } = {}): LedgerEntry {
	return { ref: nextRef(id), kind: kind as Kind, id, seq: n, at: o.at ?? new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), ...(o.after === undefined ? {} : { after: o.after }), data };
}

export const gateRef = (id: string, state: GateTitleState, o: { target?: string; number?: number; kind?: "issue" | "pull" } = {}): GateCommentRef => ({
	id,
	surface: { kind: o.kind ?? "issue", number: o.number ?? 7 },
	state,
	target: o.target ?? "define",
	head7: "a1b2c3d",
	createdAt: "2026-01-01T00:00:00.000Z",
	version: "v" as Version,
});

/** The records the entries read as, through the same per-entry projection `readOwnRecords` uses. */
export function projectedRecords(entries: LedgerEntry[], gateComments: GateCommentRef[] = [], comments: MarkedComment[] = []): MarkedComment[] {
	return mergeRecords(comments, entries, (e) => projectGateEntry(e, gateComments, new Set()).record);
}

/** The three entries of one answered human gate: request, answer, result (settled comment `c1`). */
export function answeredGate(request: Record<string, unknown> & { id: string }, result: Record<string, unknown>): { entries: LedgerEntry[]; refs: GateCommentRef[] } {
	const target = String(result.phase ?? result.gate);
	const id = `${target}.${request.id}`;
	const outcome: GateTitleState = result.superseded === true || result.outcome === "dismissed" ? "superseded" : result.outcome === "changes_requested" ? "changes" : "approved";
	return {
		entries: [
			gateEntry("gate-request", id, { request, surface: { kind: "issue", number: 7 }, comment: "c1" }),
			gateEntry("gate-answer", id, { request, answer: { status: "answered", outcome: result.outcome, notes: "", by: "alice", at: "t", adapter: "forge" }, verdict: "valid" }),
			gateEntry("gate-result", id, { request: request.id, outcome: "approved", notes: "", by: "alice", at: "t", adapter: "forge", head_sha: "h", waivers: [], comment: "c1", ...result }),
		],
		refs: [gateRef("c1", outcome, { target })],
	};
}

let gateSeq = 0;

/**
 * The records one answered human gate reads as: `request`, `answer` and `gate`, all projected from ledger entries.
 * `request` extends the request record, `result` the `gate-result` data (e.g. `locked`, `choice`, `notes`).
 */
export function projectedGate(target: string, o: { phase?: boolean; request?: Record<string, unknown>; result?: Record<string, unknown> } = {}): MarkedComment[] {
	gateSeq += 1;
	const id = `gate-${target}.${gateSeq}`;
	const request = { id, kind: "gate", subject: `gate:${target}`, mode: "blocking", head_sha: "f".repeat(40), snapshot: { target, failingWaivable: [] }, summary: "s", ...o.request } as Record<string, unknown> & { id: string };
	const { entries, refs } = answeredGate(request, { [o.phase === false ? "gate" : "phase"]: target, request: id, ...o.result });
	return projectedRecords(entries, refs);
}
