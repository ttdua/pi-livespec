// Ship freshness (design D4): human input newer than the ship gate comment, or an issue that no longer matches
// the ship request, makes the ship approval stale.

import { digestUnder } from "../engine/locks.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { isOwnMarked } from "../forge/markers.ts";
import type { Comment } from "../forge/types.ts";
import { SHIP_PHASE } from "./phase.ts";
import { writerLookup } from "./writers.ts";


const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const time = (iso: string): number => new Date(iso).getTime();

/** The comments that are not the account's own marked ones (livespec or surface marker, written by `login`). */
export function humanVoices(comments: Comment[], login: string): Comment[] {
	return comments.filter((c) => !isOwnMarked(c.body, c.author, login));
}

/**
 * The human voices that count for freshness: those of authors with `write`/`admin` permission. A failed permission
 * read rejects (fail closed: the caller refuses rather than ship on an unknown voice).
 */
export async function writerVoices(comments: Comment[], login: string, permission: (login: string) => Promise<string>, gateComment?: Comment): Promise<Comment[]> {
	const isWriter = writerLookup(permission);
	// Only voices newer than the gate comment matter, so old commenters' permissions are never read (and never block).
	const since = gateComment === undefined ? undefined : time(gateComment.createdAt);
	const humans = humanVoices(comments, login).filter((c) => since === undefined || time(c.createdAt) > since || time(c.updatedAt) > since);
	const writers = await Promise.all(humans.map((c) => isWriter(c.author)));
	return humans.filter((_, i) => writers[i]);
}

/**
 * Why the ship approval is stale: `missing` when freshness cannot be checked, `comment` for a human comment newer
 * than the gate comment, `digest` (with the issue's current gate digest) for an issue that no longer matches.
 */
export type ShipStaleness =
	| { kind: "missing"; reason: string }
	| { kind: "comment"; reason: string; comment: Comment }
	| { kind: "digest"; reason: string; digest: string };

/**
 * The `gate_digest` the ship request recorded: from the forge `request` comment, else from the `answer` comment,
 * which holds the full request (an in-session answer never posts a `request` comment).
 */
function requestDigest(state: ChangeState, request: string): { digest: unknown; version: number | undefined } {
	const posted = state.marked.find((m) => m.kind === "request" && m.id === request);
	const answer = state.marked.find((m) => m.kind === "answer" && m.id === request);
	const record = isObject(posted?.data) ? posted.data : isObject(answer?.data) && isObject(answer.data.request) ? answer.data.request : undefined;
	return { digest: record?.gate_digest, version: typeof record?.digest_version === "number" ? record.digest_version : undefined };
}

/**
 * The ship approval's staleness, or undefined when fresh. `gateComment` is the forge comment of the ship gate
 * (found by `GateResult.commentId`); `humans` is the output of `writerVoices`.
 */
export function shipStaleness(state: ChangeState, gateComment: Comment | undefined, humans: Comment[]): ShipStaleness | undefined {
	const gate = state.lock.gates[SHIP_PHASE];
	if (gate === undefined) return { kind: "missing", reason: "the ship gate has no approval" };
	const stored = gate.request === undefined ? undefined : requestDigest(state, gate.request);
	const digest = stored?.digest;
	const rules = { digest_version: stored?.version } as { digest_version?: number };
	if (gateComment === undefined || typeof digest !== "string") {
		return { kind: "missing", reason: "the ship gate's comment or request record is missing, so freshness cannot be checked" };
	}
	const since = time(gateComment.createdAt);
	const newer = humans.find((c) => time(c.createdAt) > since || time(c.updatedAt) > since);
	if (newer !== undefined) return { kind: "comment", reason: `a human comment (${newer.id}) was added or edited after the ship gate`, comment: newer };
	const body = state.change.lines.map((l) => l.text).join("\n");
	// The request recorded the issue with or without a `PR:` line; the one `change_ship` wrote itself is not an edit (ship-phase "Ship tool"), every other change is.
	const current = digestUnder(rules, body);
	if (current !== digest && digestUnder(rules, body, { ignorePr: true }) !== digest) return { kind: "digest", reason: "the issue changed since the ship gate request", digest: current };
	return undefined;
}

/** The ship gate's baseline: a comment standing for it (`createdAt` = the baseline), and the comment ids that never count. */
export type ShipBaseline = { gateComment: Comment; exclude: ReadonlySet<string> };

/** The prose ship gate's `gate-result` record (`stored` set); undefined for a legacy gate. */
export function proseShipResult(state: ChangeState): { at: string; comment: string | undefined; request: string | undefined; replies: string[] } | undefined {
	const gate = state.lock.gates[SHIP_PHASE];
	const result = state.marked.find((m) => m.kind === "gate" && m.stored === "gate-result" && m.ref === gate?.commentId);
	if (result === undefined || !isObject(result.data)) return undefined;
	const { comment, replies, request } = result.data;
	// The baseline is when the result was written (the entry's `at`), not the answer time its data names.
	const at = result.createdAt;
	if (typeof at !== "string") return undefined;
	return { at, comment: typeof comment === "string" ? comment : undefined, request: typeof request === "string" ? request : undefined, replies: Array.isArray(replies) ? replies.filter((r): r is string => typeof r === "string") : [] };
}

/**
 * Design D9c for a prose ship gate: the baseline is the result's `at` (not the gate comment's creation), and the gate
 * comment and the replies the result recorded are not human input. Undefined for a legacy gate.
 */
export function proseShipBaseline(state: ChangeState): ShipBaseline | undefined {
	const result = proseShipResult(state);
	if (result === undefined) return undefined;
	// Only `createdAt`/`updatedAt` of the baseline are read, so it stands in for the gate comment even when the result names none (an in-session answer).
	const gateComment: Comment = { id: result.comment ?? "", author: "", body: "", createdAt: result.at, updatedAt: result.at, version: "" as Comment["version"] };
	return { gateComment, exclude: new Set([...(result.comment === undefined ? [] : [result.comment]), ...result.replies]) };
}
