// The one read seam of gate records (design D7): gate ledger entries projected as the legacy
// `request`, `answer` and `gate` records, so every reader of those kinds stays unchanged. A human
// result counts only while its own gate comment is settled to the matching state (design D2).

import type { GateSurface } from "../interaction/gate-surface.ts";
import type { GateCommentInput } from "../interaction/complete-gate.ts";
import type { RequestRecord } from "../interaction/approver.ts";
import type { AnswerData } from "../interaction/requests.ts";
import type { GateTitleState, MarkedComment } from "../forge/markers.ts";
import type { Version } from "../forge/types.ts";
import { entryVersion, type LedgerEntry } from "./entry.ts";

/** `gate-request` data: the request, where its gate comment lives and the comment's id. */
export type GateRequestData = { request: RequestRecord; surface: GateSurface; comment: string };

/** `gate-answer` data: today's `answer` data plus, for a forge answer, the replies read and the 👍 authors. */
export type GateAnswerData = AnswerData & { replies?: { id: string; author: string; items: string[] }[]; reactors?: string[] };

/** `gate-result` data: the `gate` comment data (snake-case keys as written) plus the gate comment it settles. */
export type GateResultData = {
	request?: string;
	phase?: string;
	gate?: string;
	outcome: GateCommentInput["answer"]["outcome"];
	choice?: string;
	notes: string;
	by: string;
	at: string;
	adapter: string;
	head_sha: string;
	waivers: string[];
	superseded?: boolean;
	locked?: Record<string, string>;
	agent_skills?: string;
	findings?: string[];
	requirements?: Record<string, string>;
	requirement_scope?: string[];
	comment?: string;
	replies?: string[];
	items?: string[];
};

/** An own prose gate comment as read from a surface. */
export type GateCommentRef = { id: string; surface: GateSurface; state: GateTitleState; target: string; head7: string; createdAt: string; version: Version };

export type Projected = { record?: MarkedComment; warning?: string };

const SELF = "livespec";
export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `gate-request` data decoded at the ledger boundary: a request with a string id, a `issue`|`pull` surface with an integer number, a comment id. Undefined for anything else. */
export function decodeGateRequest(data: unknown): GateRequestData | undefined {
	if (!isObject(data) || !isObject(data.request) || typeof data.request.id !== "string" || typeof data.comment !== "string") return undefined;
	const s = data.surface;
	if (!isObject(s) || (s.kind !== "issue" && s.kind !== "pull") || typeof s.number !== "number" || !Number.isInteger(s.number)) return undefined;
	return { request: data.request as unknown as RequestRecord, surface: { kind: s.kind, number: s.number }, comment: data.comment };
}

/** The decoded `gate-request` entries of a ledger read, in ledger order. */
export const gateRequests = (entries: LedgerEntry[]): GateRequestData[] => entries.flatMap((e) => (e.kind === "gate-request" ? (decodeGateRequest(e.data) ?? []) : []));

/** The `gate-answer` of one request that wins: the lowest ledger `seq`, the earlier one in the list on a tie. One rule for the record readers and the writers. */
export function firstGateAnswer<T extends { seq?: number }>(a: T | undefined, b: T): T {
	return a === undefined || (b.seq ?? Infinity) < (a.seq ?? Infinity) ? b : a;
}

/** True for the three ledger kinds this module projects. */
export const isGateKind = (kind: string): kind is NonNullable<MarkedComment["stored"]> => kind === "gate-request" || kind === "gate-answer" || kind === "gate-result";

function record(e: LedgerEntry, kind: string, id: string, data: unknown, gate?: MarkedComment["gate"]): MarkedComment {
	return {
		ref: e.ref,
		source: "ledger",
		kind,
		id,
		author: "",
		data,
		createdAt: e.at,
		stored: e.kind as NonNullable<MarkedComment["stored"]>,
		version: entryVersion(e),
		seq: e.seq,
		...(gate === undefined ? {} : { gate }),
		...(e.from === undefined ? {} : { from: e.from }),
		...(e.after === undefined ? {} : { after: e.after }),
	};
}

/** The title state a result's own gate comment must show before the result counts. */
function wantedState(d: Record<string, unknown>): GateTitleState {
	if (d.superseded === true || d.outcome === "dismissed") return "superseded";
	return d.outcome === "changes_requested" ? "changes" : "approved";
}

const targetOf = (d: Record<string, unknown>): string => String(d.phase ?? d.gate ?? "gate");

/** A result whose gate comment is gone or not own: it reads as superseded, and the card says which comment is missing. */
function unrecoverable(e: LedgerEntry, d: Record<string, unknown>): Projected {
	const named = typeof d.comment === "string" ? d.comment : "(none)";
	return { record: record(e, "gate", e.id, { ...d, superseded: true }), warning: `gate comment ${named} of ${targetOf(d)} is missing` };
}

/** A self result (`by: livespec`, no comment) counts only for a phase whose pack gate is `self`; `selfPhases` undefined = not checked. */
function projectSelf(e: LedgerEntry, d: Record<string, unknown>, selfPhases: ReadonlySet<string> | undefined): Projected {
	if (selfPhases === undefined || selfPhases.has(targetOf(d))) return { record: record(e, "gate", e.id, d) };
	return { warning: `a self gate result for ${targetOf(d)} is ignored: ${targetOf(d)} is not a self gate` };
}

function projectResult(e: LedgerEntry, d: Record<string, unknown>, gateComments: GateCommentRef[], unknownSurfaces: ReadonlySet<number>, selfPhases: ReadonlySet<string> | undefined): Projected {
	if (typeof d.outcome !== "string") return {};
	if (d.by === SELF && d.comment === undefined) return projectSelf(e, d, selfPhases);
	const comment = typeof d.comment === "string" ? gateComments.find((c) => c.id === d.comment) : undefined;
	if (comment === undefined) return unknownSurfaces.size > 0 ? {} : unrecoverable(e, d);
	if (comment.state === wantedState(d)) return { record: record(e, "gate", e.id, d) };
	// A settled comment that names another state will never be settled to this result: superseded, not applying.
	return comment.state === "pending" ? {} : { record: record(e, "gate", e.id, { ...d, superseded: true }) };
}

/**
 * One gate ledger entry as the legacy record readers expect it: `gate-request` as `request` (id = request id),
 * `gate-answer` as `answer`, and a backed `gate-result` as `gate`. An unsettled human result gives no record;
 * a result whose comment is missing gives a superseded one and a warning; a result that may only live on an unread
 * surface (`unknownSurfaces`) gives nothing and no warning, as it is neither counted nor superseded. A self result for a
 * phase outside `selfPhases` (the pack's self gates; undefined = unchecked) gives no record and a warning.
 */
export function projectGateEntry(e: LedgerEntry, gateComments: GateCommentRef[], unknownSurfaces: ReadonlySet<number>, selfPhases?: ReadonlySet<string>): Projected {
	const d = e.data;
	if (!isObject(d)) return {};
	if (e.kind === "gate-request") {
		const decoded = decodeGateRequest(d);
		return decoded === undefined ? {} : { record: record(e, "request", decoded.request.id, decoded.request, { surface: decoded.surface, comment: decoded.comment }) };
	}
	if (e.kind === "gate-answer") return isObject(d.request) && typeof d.request.id === "string" ? { record: record(e, "answer", d.request.id, d) } : {};
	return e.kind === "gate-result" ? projectResult(e, d, gateComments, unknownSurfaces, selfPhases) : {};
}
