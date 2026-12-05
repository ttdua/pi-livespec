// Polling approval requests (design D3, D6): finish every applying request first,
// then supersede or answer pending prose gates from reactions and replies, then
// match plain `/livespec …` command comments to the other pending requests, record
// and apply the first valid answer per request, and keep the warnings for the card.
// Never throws: errors go to `session.record`.

import type { Session } from "../hooks/session.ts";
import { completeAnswer, finishApplying } from "./complete.ts";
import { refreshStatusNote } from "../core/status-refresh.ts";
import { commandRequests, matchCommands } from "./forge-match.ts";
import { commandAuthors, readPermissions } from "./forge-permissions.ts";
import { pollProseGates } from "./poll-gates.ts";
import { completionCtx, type Fresh, type PollTarget, readFresh } from "./poll-read.ts";
import { readRequests } from "./requests.ts";

const STEP = "poll";

type Target = PollTarget;

/** The connected, writable change the snapshot shows with open requests; undefined means skip. */
function pollTarget(session: Session): Target | undefined {
	const { forge, card } = session;
	if (!forge || forge.isReadOnly() || session.accountBlock !== undefined || !session.pack.ok) return undefined;
	if (card.kind !== "change") return undefined;
	const { pending, applying } = card.state.requests;
	if (pending.length === 0 && applying.length === 0) return undefined;
	return { session, forge, pack: session.pack.pack, state: card.state };
}

/** Finishes the requests left applying; true when one completed. */
async function finishAll(t: Target): Promise<boolean> {
	const fresh = await readFresh(t);
	if (readRequests(fresh.marked).applying.length === 0) return false;
	const finished = await finishApplying(completionCtx(t, fresh));
	for (const e of finished.errors) t.session.record(STEP, e);
	return finished.finished.length > 0;
}

/** Matches commands to pending requests and completes each match; returns the ignored-command warnings and whether one completed. */
async function answerPending(t: Target): Promise<{ warnings: string[]; completed: boolean }> {
	const fresh = await readFresh(t);
	const { comments, marked } = fresh;
	const pending = readRequests(marked).pending;
	if (pending.length === 0) return { warnings: [], completed: false };
	const { perms, warnings } = await readPermissions(t.forge, commandAuthors(comments, commandRequests(pending, marked)));
	const result = matchCommands(pending, comments, perms, { marked });
	let current: Fresh = fresh;
	let completed = false;
	for (const match of result.matches) {
		try {
			await completeAnswer(completionCtx(t, current), match.request.data, match.answer);
			completed = true;
		} catch (error) {
			t.session.record(STEP, error);
		}
		current = await readFresh(t);
	}
	return { warnings: [...warnings, ...result.warnings], completed };
}

/**
 * Runs the first ledger fetch of the change before any read (ledger-store "Ledger fetched before use"):
 * an answer completed by a ledger entry only on origin must not be applied again. False, recorded, when
 * the ledger could not be fetched and no copy is known, so the poll skips this change.
 */
async function ledgerReady(t: Target): Promise<boolean> {
	const n = t.state.issue.number;
	if ((await t.session.ledger.ensureFetched(n)) !== "unknown-offline") return true;
	t.session.record(STEP, `the ledger of #${n} could not be fetched and no copy of it is known; approvals are polled once it is fetched`);
	return false;
}

async function pollChange(t: Target): Promise<void> {
	if (!(await ledgerReady(t))) return;
	const finished = await finishAll(t);
	const gateWarnings = await pollProseGates(t);
	const answered = await answerPending(t);
	t.session.commandWarnings = [...gateWarnings, ...answered.warnings];
	await t.session.comments?.invalidate(t.state.issue.number);
	await t.session.refresh();
	// A completed request (an amendment, a gate) may change what the status note shows; a failed note write is recorded only.
	if (!finished && !answered.completed) return;
	await refreshStatusNote(t.session, t.state.issue.number);
	await t.session.refresh();
}

/**
 * Finishes applying requests, then answers pending ones from command comments. Skips without a
 * writable forge, or when the snapshot shows no pending or applying request. Never throws.
 * Single-flight per session: concurrent callers (parallel tool calls, session start, `/livespec next`)
 * await the same run. Polls from other sessions or machines are not coordinated (known gap).
 */
export function pollApprovals(session: Session): Promise<void> {
	session.pollInFlight ??= pollOnce(session).finally(() => {
		session.pollInFlight = undefined;
	});
	return session.pollInFlight;
}

async function pollOnce(session: Session): Promise<void> {
	try {
		const target = pollTarget(session);
		if (!target) {
			session.commandWarnings = [];
			return;
		}
		await pollChange(target);
	} catch (error) {
		session.record(STEP, error);
	}
}
