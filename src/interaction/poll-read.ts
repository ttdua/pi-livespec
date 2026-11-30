// The fresh read of a polled change (design D6, D7): the issue's comments and every gate surface listed past the
// comments cache, merged with the ledger. Shared by the command poll, the prose gate poll and the forge pick.

import type { Pack } from "../engine/pack-types.ts";
import { selfPhases } from "../engine/gates.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { CachedForge } from "../forge/cache.ts";
import type { MarkedComment } from "../forge/markers.ts";
import type { Comment } from "../forge/types.ts";
import type { Session } from "../hooks/session.ts";
import type { GateCommentRef } from "../ledger/gate-records.ts";
import { readOwnRecords } from "../ledger/records.ts";
import type { CompletionCtx } from "./complete.ts";
import { sessionCompletionCtx } from "./session-ctx.ts";

/** A connected, writable change to poll: the session, its forge and pack, and the change state the card shows. */
export type PollTarget = { session: Session; forge: CachedForge; pack: Pack; state: ChangeState };

/** What one fresh read saw; `surfaces` holds the comments of the issue and of every pull request read, by number. */
export type Fresh = { comments: Comment[]; marked: MarkedComment[]; gateComments: GateCommentRef[]; surfaces: Map<number, Comment[]> };

/** Lists the comments of `n` past the comments cache, dropping its cache entry first. */
export async function listFresh(t: PollTarget, n: number): Promise<Comment[]> {
	await t.session.comments?.invalidate(n);
	return t.forge.listComments(n);
}

/** Drops the comments cache, reads the issue's and the gate surfaces' comments from the forge and merges the own ones with the ledger. */
export async function readFresh(t: PollTarget): Promise<Fresh> {
	const n = t.state.issue.number;
	await t.session.comments?.invalidate(n);
	const [{ login }, comments] = await Promise.all([t.forge.whoami(), t.forge.listComments(n)]);
	const surfaces = new Map<number, Comment[]>([[n, comments]]);
	const surfaceComments = async (pull: number): Promise<Comment[]> => {
		const listed = await listFresh(t, pull);
		surfaces.set(pull, listed);
		return listed;
	};
	const own = await readOwnRecords(t.forge, t.session.ledger, n, { comments, login, surfaceComments, selfPhases: selfPhases(t.pack) });
	return { comments, marked: own.records, gateComments: own.gateComments, surfaces };
}

export function completionCtx(t: PollTarget, fresh: Pick<Fresh, "marked" | "gateComments">): CompletionCtx {
	return sessionCompletionCtx(t.session, t.forge, t.pack, t.state.issue.number, fresh.marked, fresh.gateComments);
}
