// The checks of `change_ship` (ship-phase "Ship tool"), all before anything is pushed or written: the feedback poll,
// the ledger sync, the local and git refusals, the linked pull request, and the freshness of the ship approval.

import { messageOf } from "../core/messages.ts";
import { validApproval } from "../engine/locks.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { Comment, PullRequest } from "../forge/types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { staleComment } from "../interaction/stale.ts";
import { afterForgeWrite, prepareWrite, requireChange, type WriteContext } from "../tools/guard.ts";
import { type ShipContext, shipContext } from "./context.ts";
import { requestedSurface } from "../interaction/gate-surface.ts";
import { proseShipBaseline, proseShipResult, shipStaleness, writerVoices } from "./freshness.ts";
import { baseOf, linkedPullRequest } from "./linked-pull-request.ts";
import { settleLedger } from "./ledger-settle.ts";
import { SHIP_PHASE } from "./phase.ts";
import { ingestedRefusal, runPoll, type ShipPoll } from "./poll-gate.ts";
import { latestShipRecord } from "./records.ts";
import { freshLegacyRefusal } from "./ship-writes.ts";
import { isReviewed } from "./reviewed.ts";
import { closingCommitsRefusal, filesRefusal, pullRequestChoice, shipLocalRefusal, staleShipId } from "./ship-refusals.ts";

export type Ship = { w: WriteContext; state: ChangeState; context: ShipContext; branch: string; ledgerTip: string | undefined; login: string };

/** A checked ship: the `PR` line's pull request (undefined without a `PR` line), and the facts the later steps use. */
export type Checked = { ship: Ship; linked: PullRequest | undefined };

/** A refusal (nothing written), or a stale one (a `stale` comment listing `ship` was written, once). */
export type CheckRefusal = { refused: string } | { stale: string; session: WriteContext["session"] };

/** The ship gate counts when it has a valid approval and HEAD is reviewed against its `head_sha` (clean merges allowed). */
async function shipGateRefusal(s: Omit<Ship, "login">): Promise<string | undefined> {
	const gate = s.state.lock.gates[SHIP_PHASE];
	if (!validApproval(gate)) return `the ship gate has no valid approved result: request it with spec_gate ${SHIP_PHASE}.`;
	const atHead = await isReviewed(s.w.session.git, gate?.headSha, s.state.git.head, s.context.integrationTip).catch((error: unknown) => ({ ok: false as const, reason: messageOf(error) }));
	return atHead.ok ? undefined : `the ship gate was approved at another commit: ${atHead.reason}; request the ship gate again.`;
}

/** The git refusals after the local ones: the ship gate, reviewed HEAD, the Files check and closing commit messages. */
async function gitRefusal(s: Omit<Ship, "login">): Promise<string | undefined> {
	const gate = await shipGateRefusal(s);
	if (gate !== undefined) return gate;
	if (!s.context.reviewed.ok) return `HEAD is not reviewed: ${s.context.reviewed.reason}.`;
	const files = filesRefusal(s.context.diff.files, s.state.change.units);
	if (files !== undefined) return files;
	return closingCommitsRefusal(await s.w.session.git.messages(`${s.context.diff.from}..HEAD`));
}

/** The named pull request must be the change's own and open; without a `PR` line no foreign pull request may be open from the branch. */
async function shippablePullRequest(s: Ship): Promise<{ pr: PullRequest | undefined } | { refused: string }> {
	if (s.state.change.header.pr !== undefined) {
		const linked = await linkedPullRequest(s.w.forge, s.state, { login: s.login, base: await baseOf(s.w.session), need: "open" });
		if ("refused" in linked) return linked;
		const done = !linked.pr.draft && latestShipRecord(s.state.marked)?.pushedHead === s.state.git.head;
		return done ? { refused: `pull request #${linked.pr.number} is already ready and its ship record names ${s.state.git.head.slice(0, 7)}; wait for a human to merge it.` } : linked;
	}
	try {
		const choice = pullRequestChoice(await s.w.forge.listPullRequests({ state: "open", head: s.branch }), { login: s.login, change: s.state.issue.number });
		return choice.kind === "refused" ? { refused: choice.reason } : { pr: undefined };
	} catch (error) {
		return { refused: `listing the pull requests of ${untrusted(s.branch)} failed (${untrusted(messageOf(error))}).` };
	}
}

/** The comments freshness compares and the gate comment standing for the baseline (design D9c for a prose ship gate). */
async function freshnessInput(s: Ship): Promise<{ comments: Comment[]; gateComment: Comment | undefined; gateCommentId: string }> {
	const n = s.state.issue.number;
	const issue = await s.w.forge.listComments(n);
	const legacyId = s.state.lock.gates[SHIP_PHASE]?.commentId ?? "";
	const prose = proseShipResult(s.state);
	if (prose === undefined) return { comments: issue, gateComment: issue.find((c) => c.id === legacyId), gateCommentId: legacyId };
	const surface = (prose.request === undefined ? undefined : requestedSurface(s.state.marked, prose.request)) ?? s.state.gateComments.find((g) => g.id === prose.comment)?.surface;
	const onPull = surface?.kind === "pull" ? await s.w.forge.listComments(surface.number) : [];
	const all = [...issue, ...onPull];
	const baseline = proseShipBaseline(s.state);
	return { comments: all.filter((c) => !baseline?.exclude.has(c.id)), gateComment: baseline?.gateComment, gateCommentId: prose.comment ?? legacyId };
}

/** A stale ship approval posts its `stale` comment (once per id) and returns the reason; undefined when fresh; a `missing` one refuses without a comment. */
async function freshnessRefusal(s: Ship): Promise<CheckRefusal | undefined> {
	const n = s.state.issue.number;
	const { comments, gateComment, gateCommentId } = await freshnessInput(s);
	let humans: Comment[];
	try {
		humans = await writerVoices(comments, s.login, (author) => s.w.forge.getPermission(author), gateComment);
	} catch (error) {
		return { refused: `cannot read the permission of a commenter (${untrusted(messageOf(error))}), so freshness cannot be checked.` };
	}
	const staleness = shipStaleness(s.state, gateComment, humans);
	if (staleness === undefined) return undefined;
	if (staleness.kind === "missing") return { refused: `${staleness.reason}; request the ship gate again.` };
	const id = staleShipId(staleness, gateCommentId);
	if (!s.state.marked.some((m) => m.kind === "stale" && m.id === id)) {
		const legacy = await freshLegacyRefusal(s.w.forge, n, "change_ship");
		if (legacy) return { refused: legacy };
		await s.w.forge.createComment(n, staleComment(id, { reason: staleness.reason, phases: [SHIP_PHASE] }));
		await afterForgeWrite(s.w.session, n);
	}
	return { stale: staleness.reason, session: s.w.session };
}

/** The feedback poll first, then the ledger sync and the refusals that read the state (nothing is written but ledger syncs). */
async function polledState(w: WriteContext, poll: ShipPoll): Promise<{ state: ChangeState } | { refused: string }> {
	const polled = await runPoll(poll, w.session);
	if ("refusal" in polled) return { refused: polled.refusal };
	const ingested = ingestedRefusal(polled.ingested);
	if (ingested !== undefined) return { refused: ingested };
	const first = requireChange(w.session);
	if (!first.ok) return { refused: first.message };
	const settled = await settleLedger(w, first.state.issue.number);
	if (settled !== undefined) return { refused: settled };
	const change = requireChange(w.session);
	return change.ok ? { state: change.state } : { refused: change.message };
}

/** Every check of `change_ship`, in order; the first refusal wins. */
export async function checkShip(poll: ShipPoll): Promise<Checked | CheckRefusal> {
	const w = await prepareWrite();
	if (!w.ok) return { refused: w.message };
	const first = requireChange(w.session);
	if (first.ok) {
		const legacy = await freshLegacyRefusal(w.forge, first.state.issue.number, "change_ship");
		if (legacy) return { refused: legacy };
	}
	const polled = await polledState(w, poll);
	if ("refused" in polled) return polled;
	const { state } = polled;
	const local = shipLocalRefusal(state);
	if (local !== undefined) return { refused: local };
	const context = await shipContext(w.session, state);
	if ("refused" in context) return { refused: context.refused };
	const base = { w, state, context, branch: state.git.branch, ledgerTip: (await w.ledger.read(state.issue.number)).tip };
	const git = await gitRefusal(base);
	if (git !== undefined) return { refused: git };
	const ship: Ship = { ...base, login: (await w.forge.whoami()).login };
	// The read-only pull request check runs first: a `stale` comment is written only when freshness is the sole reason.
	const linked = await shippablePullRequest(ship);
	if ("refused" in linked) return linked;
	const stale = await freshnessRefusal(ship);
	return stale ?? { ship, linked: linked.pr };
}
