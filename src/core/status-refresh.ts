// The status note of a change body from its snapshot (change-issue-format "Status note"): the facts are a pure
// function of the change state, and the write is one version-checked body edit of the region only.

import type { ChangeState } from "../engine/state-types.ts";
import type { Forge } from "../forge/types.ts";
import { renderStatusNote, type StatusFacts, writeStatusNote } from "./status-note.ts";

const WRITE_TRIES = 2;
const ISSUE_PATH = /\/issues\/\d+\/?$/;

/** Thrown when the body changed between the read and the write on both tries; the next status write repairs the note. */
export class StatusConflict extends Error {
	constructor(
		readonly issue: number,
		readonly changed: string[],
	) {
		super(`the body of #${issue} changed twice while its status note was written (${changed.join(", ")}); the next status write repairs it`);
		this.name = "StatusConflict";
	}
}

/** The next human action the state waits for. */
export function nextHumanAction(s: Pick<ChangeState, "change" | "issue" | "requests" | "iterations" | "parkedCore" | "pr">): string {
	const asked = s.change.questions.find((q) => q.kind === "blocking" && !q.checked);
	if (s.issue.state === "closed") return "nothing; the change is closed";
	if (s.requests.pending.length > 0) return `answer ${s.requests.pending.map((r) => r.subject).join(", ")}`;
	if (asked !== undefined) return `answer ${asked.id}`;
	if (s.iterations.stuckOpen !== undefined) return "answer the stuck report";
	if (s.parkedCore !== undefined) return "merge the dependencies this change waits for, then resume it";
	if (s.pr?.draft === false && s.pr.state === "open" && !s.pr.merged) return `review and merge pull request #${s.pr.number}`;
	return "none; the agent continues";
}

/** The pull request link: the issue path of the repository, which every forge redirects to the pull request. */
export function prOf(s: { issue: { url?: string }; pr?: { number: number } }): StatusFacts["pr"] {
	const url = s.issue.url;
	if (s.pr === undefined || url === undefined || !ISSUE_PATH.test(url)) return undefined;
	return { number: s.pr.number, url: url.replace(ISSUE_PATH, `/issues/${s.pr.number}`) };
}

/** Pure: the facts of the status note of `snapshot`. */
export function statusFacts(snapshot: ChangeState): StatusFacts {
	const units = snapshot.change.units;
	const phase = snapshot.phase.kind === "ok" ? snapshot.phase.id : "unknown";
	const pr = prOf(snapshot);
	return {
		phase,
		unitsDone: units.filter((u) => u.done).length,
		unitsTotal: units.length,
		...(pr === undefined ? {} : { pr }),
		next: nextHumanAction(snapshot),
		...(snapshot.issue.state === "closed" ? { closed: true } : {}),
	};
}

/**
 * Rewrites the status region of `issue` from `snapshot` with the version read; one retry over a fresh read after a
 * conflict, then `StatusConflict`. A body that already holds the note is not written.
 */
export async function refreshStatus(forge: Pick<Forge, "getIssue" | "updateIssueBody" | "supportsAlerts">, issue: number, snapshot: ChangeState): Promise<void> {
	const note = renderStatusNote(statusFacts(snapshot), forge.supportsAlerts());
	let changed: string[] = [];
	for (let i = 0; i < WRITE_TRIES; i++) {
		const read = await forge.getIssue(issue);
		const next = writeStatusNote(read.body, note);
		if (next === read.body) return;
		const written = await forge.updateIssueBody(issue, next, read.version);
		if (written.status === "written") return;
		changed = written.changed;
	}
	throw new StatusConflict(issue, changed);
}

/** What `refreshStatusNote` needs of a session: its card, its forge and its failure log. */
export type StatusSession = {
	card: { kind: string; state?: ChangeState };
	forge?: Pick<Forge, "getIssue" | "updateIssueBody" | "supportsAlerts"> & { isReadOnly(): boolean };
	record(step: string, error: unknown): string;
	/** The last failed status write, shown on the card and in tool results until a status write succeeds. */
	statusWarning?: string | undefined;
};

/**
 * Refreshes the status note of `issue` from the session's current card (call it after the card is rebuilt). Never
 * throws: a failed or conflicting status write is recorded and leaves every ledger append in place; the next status
 * write repairs the note. A legacy body is not written.
 */
export async function refreshStatusNote(session: StatusSession, issue: number): Promise<void> {
	const { card, forge } = session;
	const state = card.kind === "change" ? card.state : undefined;
	if (state === undefined || state.issue.number !== issue || state.legacyBody === true || state.issue.state === "closed") return;
	if (forge === undefined || forge.isReadOnly()) return;
	try {
		await refreshStatus(forge, issue, state);
		session.statusWarning = undefined;
	} catch (error) {
		session.statusWarning = session.record("status", error);
	}
}
