// Card warnings for comments that arrived after a prose gate settled (approver-adapters "Gate answer read":
// the state at read time counts, later comments are reported, never applied). Pure over what the snapshot read.

import { type MarkedComment, parseGateComment, parseMarked, parseSurface } from "../forge/markers.ts";
import type { Comment } from "../forge/types.ts";
import type { GateCommentRef } from "../ledger/gate-records.ts";

const isMarker = (body: string): boolean => parseMarked(body) !== null || parseSurface(body) !== null || parseGateComment(body) !== null;

/** `at` of the projected `gate` record that settled gate comment `id`. */
function resultAt(marked: MarkedComment[], id: string): string | undefined {
	const result = marked.find((m) => m.kind === "gate" && m.stored === "gate-result" && (m.data as { comment?: unknown } | null)?.comment === id);
	const at = (result?.data as { at?: unknown } | null)?.at;
	return typeof at === "string" ? at : undefined;
}

/** Unmarked comments created after the result of `gate` and before the next gate comment of its surface. */
function lateAfter(gate: GateCommentRef, at: string, comments: Comment[], next: GateCommentRef | undefined): Comment[] {
	const end = next === undefined ? -1 : comments.findIndex((c) => c.id === next.id);
	const bounded = end === -1 ? comments : comments.slice(0, end);
	return bounded.filter((c) => c.id !== gate.id && !isMarker(c.body) && Date.parse(c.createdAt) > Date.parse(at));
}

/**
 * One warning per late comment of every settled gate comment. `surfaces` maps a surface number to the comments
 * read for it; a surface that was not read (cache miss, forge error) has no entry and gives no warning.
 */
export function lateCommentWarnings(marked: MarkedComment[], gateComments: GateCommentRef[], surfaces: ReadonlyMap<number, Comment[]>): string[] {
	const warnings: string[] = [];
	for (const gate of gateComments) {
		const at = gate.state === "pending" ? undefined : resultAt(marked, gate.id);
		const comments = surfaces.get(gate.surface.number);
		if (at === undefined || comments === undefined) continue;
		const later = gateComments.filter((g) => g.surface.number === gate.surface.number && Date.parse(g.createdAt) > Date.parse(gate.createdAt)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
		for (const c of lateAfter(gate, at, comments, later)) warnings.push(`comment ${c.id} came after the ${gate.target} gate settled and was not applied`);
	}
	return warnings;
}
