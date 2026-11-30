// The forge adapter (design D2, D4): a request is an own marked `request`
// comment with plain text from `renderForgeRequest`; answers are plain `/livespec …`
// command comments from writers, matched purely by `matchCommands`.

import type { ChangeState } from "../engine/state-types.ts";
import { parseGateComment } from "../forge/markers.ts";
import type { Comment, Forge } from "../forge/types.ts";
import type { Ledger } from "../ledger/index.ts";
import { LedgerError, type LedgerEntry } from "../ledger/entry.ts";
import { type GateRequestData, gateRequests, isObject } from "../ledger/gate-records.ts";
import { lastForgeRef } from "../ledger/merge.ts";
import { readOwnRecords } from "../ledger/records.ts";
import type { ApprovalRequest, Approver } from "./approver.ts";
import { renderForgeRequest } from "./forge-text.ts";
import { type GateSurface, gateSurface } from "./gate-surface.ts";
import { type GateLinks, renderGateComment, settleGateComment } from "./gate-text.ts";
import { openRequestFor, readRequests, requestComment } from "./requests.ts";

export {
	type CommandMatch,
	type MatchOptions,
	type MatchResult,
	matchCommands,
	type Permission,
} from "./forge-match.ts";
export { commandAuthors, type Permissions, readPermissions } from "./forge-permissions.ts";

const DUPLICATE_MESSAGE: Record<"request" | "prose-gate" | "race", (subject: string, id: string) => string> = {
	request: (subject, id) => `A request for ${subject} is pending (${id}): wait for its answer or end it with /livespec dismiss.`,
	"prose-gate": (subject, id) => `A request for ${subject} is pending (${id}) on the same issue or pull request: answer it on the gate comment or dismiss it in session; another gate is pending there.`,
	race: (subject, id) => `Another gate request for ${subject} (${id}) was recorded at the same time on the same issue or pull request; this gate comment was settled as superseded. Answer the other gate or request this one again afterwards.`,
};

/** Thrown by `request` when a request for the same subject is already pending or applying. */
export class DuplicateRequestError extends Error {
	constructor(readonly pendingId: string, subject: string, kind: "request" | "prose-gate" | "race" = "request") {
		super(DUPLICATE_MESSAGE[kind](subject, pendingId));
		this.name = "DuplicateRequestError";
	}
}

// --- the adapter -------------------------------------------------------------------

export type ForgeApproverOptions = {
	/** Connected, writable and not blocked by the account; defaults to "not read-only" when the forge tells. */
	available?: () => boolean;
};

function defaultAvailable(forge: Forge): () => boolean {
	const readOnly = (forge as { isReadOnly?: () => boolean }).isReadOnly;
	return () => (typeof readOnly === "function" ? !readOnly.call(forge) : true);
}

/** `ledger` holds the change's ledger records, read with the comments for the open-request check. */
export function createForgeApprover(forge: Forge, ledger: Ledger, issue: number, opts: ForgeApproverOptions = {}): Approver {
	return {
		name: "forge",
		available: opts.available ?? defaultAvailable(forge),
		async request(r) {
			// `whoami` first, so an unreachable forge fails the request instead of reading no own records.
			const { login } = await forge.whoami();
			const { records } = await readOwnRecords(forge, ledger, issue, { login });
			const open = openRequestFor(readRequests(records), r.subject);
			if (open !== undefined) throw new DuplicateRequestError(open, r.subject);
			await forge.createComment(issue, requestComment(r.record.id, r.record, renderForgeRequest(r)));
			return { status: "pending", requestId: r.record.id };
		},
	};
}

// --- the prose gate (design D4, D5) -------------------------------------------------

const ORPHAN_REASON = "no request record";
const GATE_PREFIX = "gate:";
const SUPERSEDED_BY_OTHER = "another gate is pending";

/** Own pending gate comments on `surface` that no `gate-request` entry names: a crash left them. */
async function orphanComments(forge: Forge, login: string, surface: GateSurface, named: Set<string>): Promise<Comment[]> {
	const comments = await forge.listComments(surface.number);
	return comments.filter((c) => c.author === login && parseGateComment(c.body)?.state === "pending" && !named.has(c.id));
}

async function settleOrphan(forge: Forge, c: Comment, reason = ORPHAN_REASON): Promise<void> {
	const body = settleGateComment(c.body, { state: "superseded", line: `Superseded: ${reason}` });
	await forge.updateComment(c.id, body, c.version);
}

const sameSurface = (a: GateSurface, b: GateSurface): boolean => a.kind === b.kind && a.number === b.number;

/** The gate-request on `surface` that no `gate-answer` has closed yet: the ledger is the lock of one pending gate per surface. */
function openGateOn(entries: LedgerEntry[], surface: GateSurface): GateRequestData | undefined {
	const answered = new Set(entries.flatMap((e) => (e.kind === "gate-answer" && isObject(e.data) && isObject(e.data.request) ? [e.data.request.id] : [])));
	return gateRequests(entries).find((r) => sameSurface(r.surface, surface) && !answered.has(r.request.id));
}

const duplicateOf = (other: GateRequestData, kind?: "prose-gate" | "race"): DuplicateRequestError => new DuplicateRequestError(other.request.id, other.request.subject, kind);

/**
 * Posts the gate comment of `request` on its surface, then appends one `gate-request` entry holding the request, the
 * surface and the comment id; no `request` comment is written. The ledger (fetched first, best effort) is the lock: the
 * append is refused while another `gate-request` on the surface has no `gate-answer`, and then the own comment is settled
 * ⚪ and `DuplicateRequestError` thrown. An own pending gate comment no `gate-request` names (a crash between the two
 * writes) is settled ⚪ first. Two machines requesting at the same time are not covered: that is the user's
 * responsibility. The caller drops the surface's comments cache (`afterForgeWrite`).
 */
export async function postGate(forge: Forge, ledger: Ledger, state: ChangeState, request: ApprovalRequest, links: GateLinks = {}): Promise<{ commentId: string; surface: GateSurface }> {
	const target = request.subject.slice(GATE_PREFIX.length);
	const surface = gateSurface(state, target);
	const n = state.issue.number;
	// `whoami` first, so an unreachable forge fails the request before anything is written.
	const { login } = await forge.whoami();
	await ledger.sync(n).catch(() => undefined);
	const { entries } = await ledger.read(n);
	const open = openGateOn(entries, surface);
	if (open !== undefined) throw duplicateOf(open, "prose-gate");
	for (const c of await orphanComments(forge, login, surface, new Set(gateRequests(entries).map((r) => r.comment)))) await settleOrphan(forge, c);
	const comment = await forge.createComment(surface.number, renderGateComment(request, links));
	const data: GateRequestData = { request: request.record, surface, comment: comment.id };
	try {
		await ledger.append(n, { kind: "gate-request", id: `${target}.${request.record.id}`, data, after: lastForgeRef(state.marked), refuseIf: (current) => openGateOn(current, surface) !== undefined });
	} catch (error) {
		if (!(error instanceof LedgerError) || error.code !== "refused") throw error;
		await settleOrphan(forge, comment, SUPERSEDED_BY_OTHER);
		const other = openGateOn((await ledger.read(n)).entries, surface);
		if (other === undefined) throw error;
		throw duplicateOf(other, "race");
	}
	return { commentId: comment.id, surface };
}
