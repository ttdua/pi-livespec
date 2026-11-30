// Conversation comments that belong to a prose gate (design D9c, D10): replies a gate recorded and comments written
// while a gate waits. They are answers to the gate, not pull request feedback.

import { type MarkedComment, parseGateComment } from "../forge/markers.ts";
import type { LedgerEntry } from "../ledger/entry.ts";
import { gateRequests } from "../ledger/gate-records.ts";

/**
 * What the feedback poll skips among conversation comments: the replies a gate recorded, and the comments listed after a
 * pending gate comment that a `gate-request` named (`requested`). Position in the listed comments decides, never time.
 */
export type GateChatter = { replies: ReadonlySet<string>; requested: ReadonlySet<string> };

export const NO_CHATTER: GateChatter = { replies: new Set(), requested: new Set() };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Reply comment ids recorded by a `gate-answer` (objects) or a `gate-result` (plain ids). */
export function recordedReplies(marked: MarkedComment[]): string[] {
	return marked.flatMap((m) => {
		if (!isObject(m.data) || !Array.isArray(m.data.replies)) return [];
		if (m.stored !== "gate-answer" && m.stored !== "gate-result") return [];
		return m.data.replies.flatMap((r: unknown) => (typeof r === "string" ? [r] : isObject(r) && typeof r.id === "string" ? [r.id] : []));
	});
}

/** The recorded replies and the gate comments of pull request `pr` that the ledger's `gate-request` entries name. */
export function gateChatter(marked: MarkedComment[], entries: LedgerEntry[], pr: number): GateChatter {
	const requested = gateRequests(entries).filter((r) => r.surface.kind === "pull" && r.surface.number === pr).map((r) => r.comment);
	return { replies: new Set(recordedReplies(marked)), requested: new Set(requested) };
}

/** The ids of the conversation comments that are gate chatter: recorded replies, and those listed after the first pending requested gate comment. */
export function chatterIds(comments: { id: string; body: string }[], chatter: GateChatter): Set<string> {
	const ids = new Set(chatter.replies);
	const first = comments.findIndex((c) => chatter.requested.has(c.id) && parseGateComment(c.body)?.state === "pending");
	if (first !== -1) for (const c of comments.slice(first + 1)) ids.add(c.id);
	return ids;
}
