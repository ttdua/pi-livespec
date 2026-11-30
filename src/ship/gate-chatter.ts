// Conversation comments that belong to a prose gate (design D9c, D10): replies a gate recorded and comments written
// while a gate waits. They are answers to the gate, not pull request feedback.

import type { MarkedComment } from "../forge/markers.ts";
import type { GateCommentRef } from "../ledger/gate-records.ts";

/** What the feedback poll skips among conversation comments. */
export type GateChatter = { replies: ReadonlySet<string>; pendingSince?: number };

export const NO_CHATTER: GateChatter = { replies: new Set() };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Reply comment ids recorded by a `gate-answer` (objects) or a `gate-result` (plain ids). */
export function recordedReplies(marked: MarkedComment[]): string[] {
	return marked.flatMap((m) => {
		if (!isObject(m.data) || !Array.isArray(m.data.replies)) return [];
		if (m.stored !== "gate-answer" && m.stored !== "gate-result") return [];
		return m.data.replies.flatMap((r: unknown) => (typeof r === "string" ? [r] : isObject(r) && typeof r.id === "string" ? [r.id] : []));
	});
}

/** The replies recorded in `marked` and the time of the earliest own pending gate comment on pull request `pr`. */
export function gateChatter(marked: MarkedComment[], gateComments: GateCommentRef[], pr: number): GateChatter {
	const pending = gateComments.filter((g) => g.state === "pending" && g.surface.kind === "pull" && g.surface.number === pr).map((g) => Date.parse(g.createdAt));
	return { replies: new Set(recordedReplies(marked)), ...(pending.length === 0 ? {} : { pendingSince: Math.min(...pending) }) };
}

/** True for a conversation comment that is a gate reply or was written while a gate waits. */
export function isGateChatter(c: { id: string; createdAt: string }, chatter: GateChatter): boolean {
	return chatter.replies.has(c.id) || (chatter.pendingSince !== undefined && Date.parse(c.createdAt) > chatter.pendingSince);
}
