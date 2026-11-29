// `change_ship` (ship-phase "Ship tool", design D5): once every refusal is false, pushes the change branch through
// `guardedPush`, opens (or adopts) the one pull request, writes `PR: #<n>` and posts the `ship` record. A stale
// ship approval writes only a `stale` comment listing `ship`. The whole call runs under the evidence lock, so two
// parallel calls cannot open two pull requests: the second sees the `PR:` line and refuses.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { messageOf } from "../core/messages.ts";
import { validApproval } from "../engine/locks.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { withEvidenceLock } from "../evidence/lock.ts";
import type { Comment, PullRequest } from "../forge/types.ts";
import { guardedPush } from "../guard/push.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { staleComment } from "../interaction/stale.ts";
import { type ShipContext, shipContext } from "../ship/context.ts";
import { durableDocsRule } from "../ship/durable-docs.ts";
import { shipStaleness, writerVoices } from "../ship/freshness.ts";
import { pollFeedback } from "../ship/feedback-poll.ts";
import { ingestedRefusal, runPoll, type ShipPoll } from "../ship/poll-gate.ts";
import { pinRefusal } from "../ship/push-pin.ts";
import { SHIP_PHASE } from "../ship/phase.ts";
import { settleLedger } from "../ship/ledger-settle.ts";
import { baseOf, linkedPullRequest } from "../ship/linked-pull-request.ts";
import { openOrAdoptPullRequest } from "../ship/open-pull-request.ts";
import { promote } from "../ship/promote.ts";
import { publishSurface } from "../ship/publish-surface.ts";
import { latestShipRecord } from "../ship/records.ts";
import { renderSurfaces, surfaceNote } from "../ship/render-surface.ts";
import { isReviewed } from "../ship/reviewed.ts";
import { closingCommitsRefusal, filesRefusal, pullRequestChoice, shipLocalRefusal, staleShipId } from "../ship/ship-refusals.ts";
import { postShipRecord, writePrLine } from "../ship/ship-writes.ts";
import { afterForgeWrite, prepareWrite, requireChange, type ToolResult, toolResult, type WriteContext } from "./guard.ts";
import { registerLivespecTool } from "./register.ts";
import { withStep } from "./request-flow.ts";
import { childRefusal, type ToolCtx } from "./subagent-target.ts";

const TOOL = "change_ship";
const REMOTE = "origin";

type Ship = { w: WriteContext; state: ChangeState; context: ShipContext; branch: string; ledgerTip: string | undefined };

const refuse = (message: string): ToolResult<undefined> => toolResult(`${TOOL} refused: ${message} Nothing was pushed or opened.`, undefined, true);
const failed = (message: string): ToolResult<undefined> => toolResult(`${TOOL} failed: ${message}`, undefined, true);

/** The ship gate counts when it has a valid approval and HEAD is reviewed against its `head_sha` (clean merges allowed). */
async function shipGateRefusal(s: Ship): Promise<string | undefined> {
	const gate = s.state.lock.gates[SHIP_PHASE];
	if (!validApproval(gate)) return `the ship gate has no valid approved result: request it with spec_gate ${SHIP_PHASE}.`;
	const atHead = await isReviewed(s.w.session.git, gate?.headSha, s.state.git.head, s.context.integrationTip).catch((error: unknown) => ({ ok: false as const, reason: messageOf(error) }));
	return atHead.ok ? undefined : `the ship gate was approved at another commit: ${atHead.reason}; request the ship gate again.`;
}

/** The git refusals after the local ones: the ship gate, reviewed HEAD, the Files check and closing commit messages. */
async function gitRefusal(s: Ship): Promise<string | undefined> {
	const gate = await shipGateRefusal(s);
	if (gate !== undefined) return gate;
	if (!s.context.reviewed.ok) return `HEAD is not reviewed: ${s.context.reviewed.reason}.`;
	const files = filesRefusal(s.context.diff.files, s.state.change.units);
	if (files !== undefined) return files;
	return closingCommitsRefusal(await s.w.session.git.messages(`${s.context.diff.from}..HEAD`));
}

/** A stale ship approval posts its `stale` comment (once per id) and returns the refusal; undefined when fresh. */
async function freshnessRefusal(s: Ship, login: string): Promise<ToolResult<undefined> | undefined> {
	const n = s.state.issue.number;
	const comments = await s.w.forge.listComments(n);
	const gateCommentId = s.state.lock.gates[SHIP_PHASE]?.commentId;
	const gateComment = comments.find((c) => c.id === gateCommentId);
	let humans: Comment[];
	try {
		humans = await writerVoices(comments, login, (author) => s.w.forge.getPermission(author), gateComment);
	} catch (error) {
		return refuse(`cannot read the permission of a commenter (${untrusted(messageOf(error))}), so freshness cannot be checked.`);
	}
	const staleness = shipStaleness(s.state, gateComment, humans);
	if (staleness === undefined) return undefined;
	if (staleness.kind === "missing") return refuse(`${staleness.reason}; request the ship gate again.`);
	const id = staleShipId(staleness, gateCommentId ?? "");
	if (!s.state.marked.some((m) => m.kind === "stale" && m.id === id)) {
		await s.w.forge.createComment(n, staleComment(id, { reason: staleness.reason, phases: [SHIP_PHASE] }));
		await afterForgeWrite(s.w.session, n);
	}
	return toolResult(withStep(s.w.session, `${TOOL} refused as stale: ${untrusted(staleness.reason)}. A stale comment lists ${SHIP_PHASE}; request the ship gate again. Nothing was pushed or opened.`), undefined, true);
}

/** The pull request to promote: the named, adopted or newly opened one (ready), or the failure. */
async function pullRequestToShip(s: Ship, login: string, rendered: { title: string; body: string }, linked: PullRequest | undefined): Promise<{ pr: PullRequest; verb: string } | ToolResult<undefined>> {
	if (linked !== undefined) return { pr: linked, verb: "Promoted" };
	const base = await baseOf(s.w.session);
	if (base === undefined) return failed("no integration branch to open the pull request against.");
	const opened = await openOrAdoptPullRequest({ forge: s.w.forge, login, change: s.state.issue.number, head: s.branch, base, title: rendered.title, body: rendered.body, draft: false });
	if ("refused" in opened) return refuse(opened.refused);
	if ("failed" in opened) return failed(`the branch ${s.branch} was pushed, but ${opened.failed}; run ${TOOL} again.`);
	const n = s.state.issue.number;
	const line = await writePrLine(s.w.forge, n, opened.pr.number);
	if (!line.ok) {
		await afterForgeWrite(s.w.session, n);
		return failed(line.message);
	}
	return { pr: opened.pr, verb: opened.adopted ? "Adopted" : "Opened" };
}

/** Push → render → open or adopt (no `PR` line) → `PR:` line → promote → body and status → `ship` record. The ledger was pushed first (`settleLedger`), so origin never holds a branch whose ledger is missing. */
async function publish(s: Ship, login: string, linked: PullRequest | undefined): Promise<ToolResult<undefined>> {
	const n = s.state.issue.number;
	const moved = await ledgerMovedSince(s);
	if (moved !== undefined) return refuse(moved);
	const pinned = await pinRefusal(s.w, n, { head: s.state.git.head, branch: s.branch, ledgerTip: s.ledgerTip });
	if (pinned !== undefined) return refuse(pinned);
	try {
		await guardedPush(s.w.session.exec, s.w.session.cwd, REMOTE, `${s.state.git.head}:refs/heads/${s.branch}`);
	} catch (error) {
		return refuse(`pushing ${s.branch} failed: ${untrusted(messageOf(error))}.`);
	}
	const rendered = await renderSurfaces(s.w.forge, s.state);
	const target = await pullRequestToShip(s, login, rendered, linked);
	if (!("pr" in target)) return target;
	const { pr } = target;
	let promoted: Awaited<ReturnType<typeof promote>>;
	try {
		promoted = await promote(s.w.forge, pr, s.w.session.config.project?.ship.reviewers ?? [], login);
	} catch (error) {
		await afterForgeWrite(s.w.session, n);
		return failed(`pull request #${pr.number} could not be made ready (${untrusted(messageOf(error))}); run ${TOOL} again.`);
	}
	const published = await publishSurface(s.w.forge, pr.number, rendered, login);
	const record = await postShipRecord(s.w.forge, n, { pr: pr.number, pushedHead: s.state.git.head, confirmed: durableDocsRule(s.context.facts).confirm });
	await afterForgeWrite(s.w.session, n);
	if (!record.ok) return failed(record.message);
	const reviewers = promoted.reviewersFailed === undefined ? "" : ` Requesting reviewers failed (${promoted.reviewersFailed}); request them on the forge.`;
	return toolResult(withStep(s.w.session, `Pushed ${s.branch} at ${s.state.git.head.slice(0, 7)}. ${target.verb} pull request #${pr.number} (ready for review) and recorded the ship record on #${n}.${reviewers}${surfaceNote(published)}`), undefined);
}

/** The refusal when the ledger cannot be synced now (naming the cause) or its local tip differs from the one the checks read. */
async function ledgerMovedSince(s: Ship): Promise<string | undefined> {
	const n = s.state.issue.number;
	const ledger = await s.w.ledger.sync(n);
	if (ledger.status !== "synced") return `the ledger could not be pushed: ${ledger.status === "pending" ? ledger.reason : ledger.message}.`;
	if ((await s.w.ledger.read(n)).tip !== s.ledgerTip) return "the ledger changed while the change was being checked; run change_ship again.";
	return undefined;
}

/** The named pull request must be open and the account's own; without a `PR` line no foreign pull request may be open from the branch. */
async function shippablePullRequest(s: Ship, login: string): Promise<{ pr: PullRequest | undefined } | { refused: string }> {
	if (s.state.change.header.pr !== undefined) {
		const linked = await linkedPullRequest(s.w.forge, s.state, { login, base: await baseOf(s.w.session), need: "open" });
		if ("refused" in linked) return linked;
		const done = !linked.pr.draft && latestShipRecord(s.state.marked)?.pushedHead === s.state.git.head;
		return done ? { refused: `pull request #${linked.pr.number} is already ready and its ship record names ${s.state.git.head.slice(0, 7)}; wait for a human to merge it.` } : linked;
	}
	const choice = pullRequestChoice(await s.w.forge.listPullRequests({ state: "open", head: s.branch }), { login, change: s.state.issue.number });
	return choice.kind === "refused" ? { refused: choice.reason } : { pr: undefined };
}

/** Every refusal in order, then the pull request check, the freshness check and the publish. */
async function ship(poll: ShipPoll): Promise<ToolResult<undefined>> {
	const w = await prepareWrite();
	if (!w.ok) return refuse(w.message);
	// Feedback that arrived after the last push must be handled before the draft becomes ready (ship-phase "Ship tool").
	const polled = await runPoll(poll, w.session);
	if ("refusal" in polled) return refuse(polled.refusal);
	const ingested = ingestedRefusal(polled.ingested);
	if (ingested !== undefined) return refuse(ingested);
	const first = requireChange(w.session);
	if (!first.ok) return refuse(first.message);
	const settled = await settleLedger(w, first.state.issue.number);
	if (settled !== undefined) return refuse(settled);
	const change = requireChange(w.session);
	if (!change.ok) return refuse(change.message);
	const { state } = change;
	const local = shipLocalRefusal(state);
	if (local !== undefined) return refuse(local);
	const context = await shipContext(w.session, state);
	if ("refused" in context) return refuse(context.refused);
	const s: Ship = { w, state, context, branch: state.git.branch, ledgerTip: (await w.ledger.read(state.issue.number)).tip };
	const git = await gitRefusal(s);
	if (git !== undefined) return refuse(git);
	const { login } = await w.forge.whoami();
	// The read-only pull request check runs first: a `stale` comment is written only when freshness is the sole reason.
	const linked = await shippablePullRequest(s, login);
	if ("refused" in linked) return refuse(linked.refused);
	const stale = await freshnessRefusal(s, login);
	if (stale !== undefined) return stale;
	return publish(s, login, linked.pr);
}

export function runChangeShip(ctx: ToolCtx, deps: { poll: ShipPoll } = { poll: pollFeedback }): Promise<ToolResult<undefined>> {
	const child = childRefusal(TOOL, ctx);
	if (child) return Promise.resolve(child);
	return withEvidenceLock(() => ship(deps.poll));
}

export function registerChangeShip(pi: ExtensionAPI): void {
	registerLivespecTool(pi, {
		name: TOOL,
		label: "Ship the change",
		description:
			"Push the change branch and open its one pull request to the integration branch, then record PR: #<n> on the change issue. Runs in ship once the ship gate is approved at HEAD; refuses (pushing nothing) on any unmet condition, and on new human input since the ship gate it marks the ship gate stale.",
		// Plain JSON-schema literal; cast avoids a typebox dependency. No parameter reaches the remote or the refspec.
		parameters: { type: "object", properties: {} } as never,
		execute: (_id, _params, _signal, _update, ctx) => runChangeShip(ctx as ToolCtx),
	});
}
