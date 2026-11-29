// Milestones of the status comment, derived from records already in the change state (design D2): no record is written for them.

import type { ChangeState } from "../engine/state-types.ts";
import { asReceiptRecord, asStartRecord } from "../evidence/records.ts";
import type { MarkedComment } from "../forge/markers.ts";

export type Milestone = { at: string; text: string };

const MAX_MILESTONES = 15;
const SHORT_SHA = 7;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function feedbackText(m: MarkedComment): string | undefined {
	const d = isObj(m.data) ? m.data : {};
	if (m.kind === "finding-summary" && d.subject === "pull-request") return "pull request feedback ingested";
	if (m.kind === "review-run" && d.source === "pull-request") return "pull request feedback ingested";
	return undefined;
}

function shipText(m: MarkedComment): string | undefined {
	const d = isObj(m.data) ? m.data : {};
	if (m.kind !== "ship" || typeof d.pushedHead !== "string") return undefined;
	return `ready for review at ${d.pushedHead.slice(0, SHORT_SHA)}`;
}

function recordText(m: MarkedComment, index: number): string | undefined {
	const start = asStartRecord(m, index);
	if (start) return `${start.unit} started`;
	const receipt = asReceiptRecord(m, index);
	if (receipt) return `${receipt.unit} done`;
	return feedbackText(m) ?? shipText(m);
}

/** The latest `progress.<unit>` decision of each blocked unit: the record that blocked it. */
function blockingRecords(state: ChangeState): Map<MarkedComment, string> {
	const found = new Map<MarkedComment, string>();
	for (const [unit, reason] of Object.entries(state.evidence.blocked)) {
		const record = state.marked.filter((m) => m.kind === "decision" && m.id === `progress.${unit}`).at(-1);
		if (record) found.set(record, `${unit} blocked (${reason})`);
	}
	return found;
}

/** Newest first, at most 15. */
export function milestones(state: ChangeState): Milestone[] {
	const blocking = blockingRecords(state);
	const all = state.marked.flatMap((m, index) => {
		const text = blocking.get(m) ?? recordText(m, index);
		return text === undefined ? [] : [{ at: m.createdAt ?? "", text, index }];
	});
	return all
		.sort((a, b) => (a.at === b.at ? b.index - a.index : a.at < b.at ? 1 : -1))
		.slice(0, MAX_MILESTONES)
		.map(({ at, text }) => ({ at, text }));
}
