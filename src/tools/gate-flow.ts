// Sending a human gate (design D5): the gate comment is always posted on its surface; the in-session ask opens in
// parallel only when the chain lists `in-session` and the session has UI. "Answer on the forge" (or `Esc`) reads the
// forge answer once, without the quiet period. An in-session answer is recorded only while the gate is still pending.

import { adapterChain, gateQuietMinutes } from "../config.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { Answered, ApprovalRequest } from "../interaction/approver.ts";
import { type Completion, completeAnswer } from "../interaction/complete.ts";
import { DuplicateRequestError, postGate } from "../interaction/forge.ts";
import { type GateSurface, gateSurface } from "../interaction/gate-surface.ts";
import type { GateLinks } from "../interaction/gate-text.ts";
import { readProseGateNow, stillPending } from "../interaction/poll-gates.ts";
import { completionCtx, type PollTarget } from "../interaction/poll-read.ts";
import { baseOf, linkedPullRequest } from "../ship/linked-pull-request.ts";
import { type ApproverCtx, approverFor, forgeWritable } from "./approver-for.ts";
import { afterForgeWrite, type WriteContext } from "./guard.ts";
import type { Dispatched } from "./request-flow.ts";

const HEAD7 = 7;
const ISSUE_PATH = /\/issues\/\d+\/?$/;
const NOT_WRITABLE = "the gate needs a writable forge: the forge is read-only, not connected or blocked by the account";

const target = (w: WriteContext, state: ChangeState): PollTarget => ({ session: w.session, forge: w.forge, pack: w.pack, state });

/** The diff link base (`…/compare/`), the change's base commit and the quiet period shown in the gate comment. */
async function gateLinks(w: WriteContext, state: ChangeState): Promise<GateLinks> {
	const links: GateLinks = { quietMinutes: gateQuietMinutes(w.session.config) };
	const base = state.change.header.base;
	if (base !== undefined) links.base = base.slice(0, HEAD7);
	const url = (await w.forge.getIssue(state.issue.number)).url;
	if (url !== undefined && ISSUE_PATH.test(url)) links.diff = url.replace(ISSUE_PATH, "/compare/");
	return links;
}

type Posted = { surface: GateSurface } | Extract<Dispatched, { status: "duplicate" }>;

async function post(w: WriteContext, state: ChangeState, request: ApprovalRequest): Promise<Posted> {
	try {
		const posted = await postGate(w.forge, w.ledger, state, request, await gateLinks(w, state));
		return { surface: posted.surface };
	} catch (error) {
		if (error instanceof DuplicateRequestError) return { status: "duplicate", pendingId: error.pendingId, message: error.message };
		throw error;
	}
}

/** Reads the forge answer of `requestId` once, with no quiet period; undefined when the gate stays pending. */
export async function readGateNow(w: WriteContext, state: ChangeState, requestId: string): Promise<Completion | undefined> {
	return (await readProseGateNow(target(w, state), requestId)).completion;
}

async function forgeAnswerNow(w: WriteContext, state: ChangeState, requestId: string): Promise<Dispatched> {
	const read = await readProseGateNow(target(w, state), requestId);
	if (read.completion === undefined || read.answer === undefined) return { status: "pending", requestId };
	return { status: "completed", answer: read.answer, completion: read.completion };
}

/** Records the in-session answer, unless a result for the gate was recorded meanwhile (approver-adapters "Forge answer first"). */
async function completeInSession(w: WriteContext, state: ChangeState, request: ApprovalRequest, answer: Answered): Promise<Dispatched> {
	const t = target(w, state);
	const { pending, fresh } = await stillPending(t, request.record.id);
	const elsewhere: Dispatched = { status: "answered-elsewhere", message: `The ${request.subject} gate was already answered on the forge; the in-session answer was not recorded.` };
	if (!pending) return elsewhere;
	const completion = await completeAnswer(completionCtx(t, fresh), request.record, answer);
	return completion.lost === true ? elsewhere : { status: "completed", answer, completion };
}

/** The refusal of a gate bound for a pull request that is not the change's own open one (same conditions as the other pull request writers); undefined for the issue or a valid pull request. */
async function pullRefusal(w: WriteContext, state: ChangeState, request: ApprovalRequest): Promise<string | undefined> {
	if (gateSurface(state, request.subject.slice("gate:".length)).kind !== "pull") return undefined;
	const { login } = await w.forge.whoami();
	const linked = await linkedPullRequest(w.forge, state, { login, base: await baseOf(w.session), need: "open" });
	return "refused" in linked ? `the ${request.subject} gate cannot be posted: ${linked.refused}` : undefined;
}

/** Opens the in-session ask when the chain lists it and the session has UI; undefined when no dialog opens. */
async function askInSession(w: WriteContext, state: ChangeState, request: ApprovalRequest, ctx: ApproverCtx): Promise<Dispatched | undefined> {
	if (!adapterChain(w.session.config).chain.includes("in-session")) return undefined;
	const adapter = approverFor(w.session, ctx, state.issue.number).adapters["in-session"];
	if (adapter === undefined || !adapter.available()) return undefined;
	const result = await adapter.request(request);
	// A gate is never deferred. Only the explicit "Answer on the forge" pick reads the forge at once; `Esc` leaves the gate pending untouched.
	if (result.status === "pending") return "readForge" in result ? forgeAnswerNow(w, state, request.record.id) : { status: "pending", requestId: request.record.id };
	if (result.status !== "answered") return { status: "pending", requestId: request.record.id };
	return completeInSession(w, state, request, result);
}

/**
 * Sends a `gate:` request (design D5): refuses without a writable forge, posts the gate comment and its `gate-request`,
 * then asks in session in parallel when the chain and the UI allow. The card is refreshed after every write.
 */
export async function dispatchGate(w: WriteContext, state: ChangeState, request: ApprovalRequest, ctx: ApproverCtx): Promise<Dispatched> {
	if (!forgeWritable(w.session)) return { status: "refused", message: NOT_WRITABLE };
	const refused = await pullRefusal(w, state, request);
	if (refused !== undefined) return { status: "refused", message: refused };
	const posted = await post(w, state, request);
	if ("status" in posted) return posted;
	const n = state.issue.number;
	await afterForgeWrite(w.session, n, posted.surface.number);
	const asked = await askInSession(w, state, request, ctx);
	if (asked === undefined) return { status: "pending", requestId: request.record.id };
	// The ask may have completed the gate here or seen it completed elsewhere: the card shows where it stands now.
	if (asked.status !== "pending") await afterForgeWrite(w.session, n, posted.surface.number);
	return asked;
}
