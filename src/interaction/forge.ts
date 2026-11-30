// The forge adapter (design D2, D4): a request is an own marked `request`
// comment with plain text from `renderForgeRequest`; answers are plain `/livespec …`
// command comments from writers, matched purely by `matchCommands`.

import type { ChangeState } from "../engine/state-types.ts";
import { parseGateComment } from "../forge/markers.ts";
import type { Comment, Forge } from "../forge/types.ts";
import type { Ledger } from "../ledger/index.ts";
import type { GateRequestData } from "../ledger/gate-records.ts";
import { lastForgeRef } from "../ledger/merge.ts";
import { readOwnRecords } from "../ledger/records.ts";
import type { ApprovalRequest, Approver } from "./approver.ts";
import { renderForgeRequest } from "./forge-text.ts";
import { type GateSurface, gateSurface, pendingProseGates, proseGateOn } from "./gate-surface.ts";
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

/** Thrown by `request` when a request for the same subject is already pending or applying. */
export class DuplicateRequestError extends Error {
	constructor(readonly pendingId: string, subject: string, kind: "request" | "prose-gate" = "request") {
		super(
			kind === "prose-gate"
				? `A request for ${subject} is pending (${pendingId}) on the same issue or pull request: answer it on the gate comment or dismiss it in session.`
				: `A request for ${subject} is pending (${pendingId}): wait for its answer or end it with /livespec dismiss.`,
		);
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

/** An own pending gate comment of `target` on `surface` that no `gate-request` entry names: a crash left it. */
async function orphanComments(forge: Forge, login: string, surface: GateSurface, target: string, named: Set<string>): Promise<Comment[]> {
	const comments = await forge.listComments(surface.number);
	return comments.filter((c) => {
		const g = c.author === login ? parseGateComment(c.body) : null;
		return g !== null && g.state === "pending" && g.target === target && !named.has(c.id);
	});
}

async function settleOrphan(forge: Forge, c: Comment): Promise<void> {
	const body = settleGateComment(c.body, { state: "superseded", line: `Superseded: ${ORPHAN_REASON}` });
	await forge.updateComment(c.id, body, c.version);
}

/** The comment ids the ledger's `gate-request` entries name. */
async function requestedComments(ledger: Ledger, n: number): Promise<Set<string>> {
	const { entries } = await ledger.read(n);
	const ids = entries.flatMap((e) => (e.kind === "gate-request" && typeof (e.data as GateRequestData | null)?.comment === "string" ? [(e.data as GateRequestData).comment] : []));
	return new Set(ids);
}

/**
 * Posts the gate comment of `request` on its surface, then appends one `gate-request` entry holding the request, the
 * surface and the comment id; no `request` comment is written. An own 🚦 gate comment for the target with no
 * `gate-request` (a crash between the two writes) is settled ⚪ first; another prose gate pending on the surface
 * throws `DuplicateRequestError`. The caller drops the surface's comments cache (`afterForgeWrite`).
 */
export async function postGate(forge: Forge, ledger: Ledger, state: ChangeState, request: ApprovalRequest, links: GateLinks = {}): Promise<{ commentId: string; surface: GateSurface }> {
	const target = request.subject.slice(GATE_PREFIX.length);
	const surface = gateSurface(state, target);
	const other = proseGateOn(pendingProseGates(state), surface);
	if (other !== undefined) throw new DuplicateRequestError(other.requestId, `gate:${other.target}`, "prose-gate");
	const n = state.issue.number;
	// `whoami` first, so an unreachable forge fails the request before anything is written.
	const { login } = await forge.whoami();
	for (const c of await orphanComments(forge, login, surface, target, await requestedComments(ledger, n))) await settleOrphan(forge, c);
	const comment = await forge.createComment(surface.number, renderGateComment(request, links));
	const data: GateRequestData = { request: request.record, surface, comment: comment.id };
	await ledger.append(n, { kind: "gate-request", id: `${target}.${request.record.id}`, data, after: lastForgeRef(state.marked) });
	return { commentId: comment.id, surface };
}
