// The pull request feedback poll (design D7, D8): collects human feedback and failing checks of the open pull request.
// In `ship` it posts them as a `source: pull-request` review round, marks review and ship stale and moves the change
// back to `review`; in `build` it hands them to the build round (`buildRound`). Single-flight per session; never
// throws: failures go to `session.record`.

import { advancePhase } from "../engine/advance.ts";
import type { Pack } from "../engine/pack-types.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { CachedForge } from "../forge/cache.ts";
import { selfPhases } from "../engine/gates.ts";
import type { MarkedComment } from "../forge/markers.ts";
import type { Session } from "../hooks/session.ts";
import { readOwnRecords } from "../ledger/records.ts";
import { staleComment } from "../interaction/stale.ts";
import { latestRun, reviewRunComment } from "../review/records.ts";
import { roundNumber } from "../review/round.ts";
import { pullRequestFeedbackKeys } from "../subagents/records.ts";
import { afterStatusChange } from "../tools/guard.ts";
import { buildRound } from "./build-feedback.ts";
import { gateChatter } from "./gate-chatter.ts";
import { collectFeedback, type FeedbackItem } from "./feedback.ts";
import { baseOf, linkedPullRequest } from "./linked-pull-request.ts";
import { BUILD_PHASE, SHIP_PHASE, REVIEW_PHASE } from "./phase.ts";

export type FeedbackPollResult = { ingested: number } | { failed: string } | { skipped: true };

const STEP = "feedback-poll";
const SKIPPED: FeedbackPollResult = { skipped: true };

export type Target = { session: Session; forge: CachedForge; pack: Pack; state: ChangeState; pr: number; pushedHead: string };

/** The phases the poll runs in; `review` is skipped: a review round reads the change then. */
const POLL_PHASES: readonly string[] = [BUILD_PHASE, SHIP_PHASE];

/** Design D7/D8 preconditions: build or ship, an open unmerged pull request with a known pushed head, a clean tree, a writable forge, no unrouted round. */
function pollTarget(session: Session): Target | undefined {
	const { forge, card } = session;
	if (!forge || forge.isReadOnly() || session.accountBlock !== undefined || !session.pack.ok) return undefined;
	if (card.kind !== "change") return undefined;
	const { state } = card;
	if (state.readOnly || state.phase.kind !== "ok" || !POLL_PHASES.includes(state.phase.id) || state.git.dirty) return undefined;
	const { pr } = state;
	if (pr === undefined || pr.state !== "open" || pr.merged || pr.pushedHead === undefined) return undefined;
	if (unrouted(state.marked) && !interruptedRound(state.marked)) return undefined;
	return { session, forge, pack: session.pack.pack, state, pr: pr.number, pushedHead: pr.pushedHead };
}

const unrouted = (marked: MarkedComment[]): boolean => {
	const run = latestRun(marked);
	return run !== undefined && !run.routed;
};

/** An unrouted feedback round seen while still in `ship`: its stale comment or label move failed, so the poll finishes it. */
function interruptedRound(marked: MarkedComment[]): number | undefined {
	const run = latestRun(marked);
	return run !== undefined && !run.routed && run.source === "pull-request" ? run.round : undefined;
}

/** Keys every earlier feedback round ingested: a `review-run`'s `feedbackKeys` and a build round entry's `feedback_keys`. */
export function ingestedKeys(marked: MarkedComment[]): Set<string> {
	const keys = marked.flatMap((m) => (m.kind === "review-run" ? ((m.data as { feedbackKeys?: unknown }).feedbackKeys ?? []) : []));
	return new Set([...keys.filter((k): k is string => typeof k === "string"), ...pullRequestFeedbackKeys(marked)]);
}

const staleId = (round: number): string => `stale.feedback.${round}`;

/**
 * The stale comment for review and ship (once per round), then the move to review. Idempotent, so a retry resumes.
 * Returns the recorded reason when the move is refused, so the round stays unfinished and `change_push` refuses.
 */
async function staleAndMove(t: Target, marked: MarkedComment[], round: number, count: number): Promise<string | undefined> {
	const n = t.state.issue.number;
	if (!marked.some((m) => m.kind === "stale" && m.id === staleId(round))) {
		const reason = `pull request #${t.pr} has ${count} new feedback item(s), ingested as review round ${round}`;
		await t.forge.createComment(n, staleComment(staleId(round), { reason, phases: [REVIEW_PHASE, SHIP_PHASE] }));
	}
	const moved = await advancePhase(t.forge, n, REVIEW_PHASE, t.pack);
	return moved.status === "refused" ? t.session.record(STEP, moved.reason) : undefined;
}

/** Posts the feedback round's `review-run`, then the stale comment and the move to review. */
async function postRound(t: Target, marked: MarkedComment[], items: FeedbackItem[]): Promise<string | undefined> {
	const round = roundNumber(marked);
	const head = t.state.git.head;
	const parentFindings = items.map((i) => i.finding);
	const feedbackKeys = items.map((i) => i.key);
	await t.forge.createComment(t.state.issue.number, reviewRunComment({ round, head, selected: [], tags: [], verify: {}, parentFindings, routed: false, source: "pull-request", feedbackKeys }));
	return staleAndMove(t, marked, round, items.length);
}

async function pollChange(t: Target): Promise<FeedbackPollResult> {
	// A review round number comes from the merged records: read them only after the first fetch (ledger-store "Ledger fetched before use").
	if ((await t.session.ledger.ensureFetched(t.state.issue.number)) === "unknown-offline") return { failed: t.session.record(STEP, `the ledger of #${t.state.issue.number} could not be fetched and no copy of it is known`) };
	const { login } = await t.forge.whoami();
	// The `PR` line and `origin/<Branch>` are not trusted: a fresh read must show the change's own open pull request (pull-request-surface "Linked pull request").
	const linked = await linkedPullRequest(t.forge, t.state, { login, base: await baseOf(t.session), need: "open" });
	if ("refused" in linked) return { failed: t.session.record(STEP, linked.refused) };
	// Read the issue's own records fresh: another session may have posted a feedback round since the last refresh.
	const { records: marked } = await readOwnRecords(t.forge, t.session.ledger, t.state.issue.number, { login, surfaceComments: (n) => t.forge.listComments(n), selfPhases: selfPhases(t.pack) });
	const interrupted = interruptedRound(marked);
	if (interrupted !== undefined) {
		const refused = await staleAndMove(t, marked, interrupted, latestRun(marked)?.feedbackKeys?.length ?? 0);
		await afterStatusChange(t.session, t.state.issue.number);
		return refused === undefined ? { ingested: 0 } : { failed: refused };
	}
	if (unrouted(marked)) return SKIPPED;
	const { items, checks } = await collectFeedback(t.forge, t.pr, t.pushedHead, login, ingestedKeys(marked), (author) => t.forge.getPermission(author), gateChatter(marked, (await t.session.ledger.read(t.state.issue.number)).entries, t.pr));
	if (t.state.phase.kind === "ok" && t.state.phase.id === BUILD_PHASE) return buildRound({ ...t, state: { ...t.state, marked } }, items, checks);
	if (items.length === 0) return { ingested: 0 };
	const refused = await postRound(t, marked, items);
	await afterStatusChange(t.session, t.state.issue.number);
	return refused === undefined ? { ingested: items.length } : { failed: refused };
}

async function pollOnce(session: Session): Promise<FeedbackPollResult> {
	try {
		const target = pollTarget(session);
		return target === undefined ? SKIPPED : await pollChange(target);
	} catch (error) {
		return { failed: session.record(STEP, error) };
	}
}

/**
 * Polls the pull request's feedback into a review round (design D8). Concurrent callers in one session (parallel tool
 * calls, session start, `/livespec next`, `change_push`) await the same run. Polls from other sessions are not coordinated.
 */
export function pollFeedback(session: Session): Promise<FeedbackPollResult> {
	session.feedbackPollInFlight ??= pollOnce(session).finally(() => {
		session.feedbackPollInFlight = undefined;
	});
	return session.feedbackPollInFlight;
}
