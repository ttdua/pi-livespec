// Card warnings for comments that arrived after a prose gate settled (approver-adapters "Gate answer read":
// the state at read time counts, later comments are reported, never applied). Pure over what the snapshot read.

import type { MarkedComment } from "../forge/markers.ts";
import type { Comment } from "../forge/types.ts";
import type { GateCommentRef } from "../ledger/gate-records.ts";
import { lateComments } from "../interaction/gate-answer.ts";
import type { GateSurface } from "../interaction/gate-surface.ts";

/** When the `gate-result` that settled gate comment `id` was written (the ledger entry's `at`, not the answer time in its data). */
function writtenAt(marked: MarkedComment[], id: string): string | undefined {
	const result = marked.find((m) => m.kind === "gate" && m.stored === "gate-result" && (m.data as { comment?: unknown } | null)?.comment === id);
	return result?.createdAt;
}

/** The next own gate comment after `gate` in the surface's comment list (by position); undefined when it is the last. */
function nextGate(gate: GateCommentRef, comments: Comment[], gateComments: GateCommentRef[]): Comment | undefined {
	const own = new Set(gateComments.map((g) => g.id));
	const at = comments.findIndex((c) => c.id === gate.id);
	return at === -1 ? undefined : comments.slice(at + 1).find((c) => own.has(c.id));
}

/**
 * One warning per late comment of every settled gate comment, with a link built for its surface. `surfaces` maps a surface
 * number to the comments read for it; a surface that was not read (cache miss, forge error) has no entry and gives no warning.
 */
export function lateCommentWarnings(marked: MarkedComment[], gateComments: GateCommentRef[], surfaces: ReadonlyMap<number, Comment[]>, link: (surface: GateSurface, id: string) => string = (_s, id) => `comment ${id}`): string[] {
	const warnings: string[] = [];
	for (const gate of gateComments) {
		const resultAt = gate.state === "pending" ? undefined : writtenAt(marked, gate.id);
		const comments = surfaces.get(gate.surface.number);
		const at = comments?.find((c) => c.id === gate.id);
		if (resultAt === undefined || comments === undefined || at === undefined) continue;
		const next = nextGate(gate, comments, gateComments);
		for (const c of lateComments({ gate: at, resultAt, ...(next === undefined ? {} : { next }), comments })) warnings.push(`${link(gate.surface, c.id)} came after the ${gate.target} gate settled and was not applied`);
	}
	return warnings;
}
