// `/livespec migrate-comments <#issue>`: moves one open change in the old format to the ledger and the new body
// (openspec-migration "Migrate change comments to the ledger"). Ledger writes come first and the body last, so a
// failure re-runs safely; no comment is edited, deleted or re-marked.

import { type Change } from "../core/change.ts";
import { readChange } from "../core/read-change.ts";
import type { LedgerKind } from "../core/record-kinds.ts";
import { phaseFromLabels } from "../engine/snapshot.ts";
import { LABEL_LIVESPEC, LABEL_PARKED } from "../forge/labels.ts";
import { isLedgerKind } from "../core/record-kinds.ts";
import { parseMarked } from "../forge/markers.ts";
import type { Comment, Forge, Issue } from "../forge/types.ts";
import { openRequests, readRequests } from "../interaction/requests.ts";
import { type LedgerEntry, LedgerError } from "../ledger/entry.ts";
import type { Ledger } from "../ledger/index.ts";
import { readOwnRecords } from "../ledger/records.ts";
import { needsRewrite, rewriteBody } from "./migrate-comments-body.ts";
import type { StatusFacts } from "../core/status-note.ts";

export type MigrateDeps = { forge: Forge; ledger: Ledger; writable: boolean; now?: () => Date; warn?: (message: string) => void };
export type MigrateResult = { appended: Record<string, number>; bodyRewritten: boolean };

/** Thrown for a refusal or a body conflict; the message says what to do. */
export class MigrateRefusal extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MigrateRefusal";
	}
}

const COMMENT_KINDS = ["decision", "dispatch", "finding-summary", "receipt", "unit-start", "counter"] as const;
const MIGRATED_KINDS: readonly LedgerKind[] = [...COMMENT_KINDS, "unit-plan", "unit-done", "question-open"];
const ISSUE_PATH = /\/issues\/\d+\/?$/;
const isCommentKind = (k: string): boolean => (COMMENT_KINDS as readonly string[]).includes(k);

type Run = { n: number; d: MigrateDeps; appended: Record<string, number> };

export async function runMigrateComments(n: number, d: MigrateDeps): Promise<MigrateResult> {
	const issue = await refuseUnlessMigratable(n, d);
	const { login } = await d.forge.whoami();
	const comments = await d.forge.listComments(n);
	await refuseWhenRequestPending(n, d, comments, login);
	const run: Run = { n, d, appended: Object.fromEntries(MIGRATED_KINDS.map((k) => [k, 0])) };
	await appendCommentEntries(run, comments, login);
	await appendBodyEntries(run, issue.body);
	return { appended: run.appended, bodyRewritten: await rewriteIssueBody(run, issue) };
}

async function refuseUnlessMigratable(n: number, d: MigrateDeps): Promise<Issue> {
	if (!d.writable) throw new MigrateRefusal("the forge is read-only or the account is blocked; nothing was written");
	const issue = await d.forge.getIssue(n);
	if (issue.state !== "open") throw new MigrateRefusal(`#${n} is closed; nothing was written`);
	if (!issue.labels.includes(LABEL_LIVESPEC)) throw new MigrateRefusal(`#${n} is not a livespec change; nothing was written`);
	if ((await d.ledger.ensureFetched(n)) === "unknown-offline") throw new MigrateRefusal(`the ledger of #${n} could not be fetched and no copy of it is known; reconnect and retry`);
	return issue;
}

/** A pending gate or amendment request would be superseded by the body rewrite, which changes the gate digest. */
async function refuseWhenRequestPending(n: number, d: MigrateDeps, comments: Comment[], login: string): Promise<void> {
	const own = await readOwnRecords(d.forge, d.ledger, n, { comments, login });
	const open = openRequests(readRequests(own.records)).filter((r) => r.subject.startsWith("gate:") || r.subject.startsWith("amend:"));
	if (open.length === 0) return;
	throw new MigrateRefusal(`#${n} has an open request (${open.map((r) => r.subject).join(", ")}): answer it or wait for it, then rerun; nothing was written`);
}

/** Appends one entry; false when `refuseIf` found it already held (a concurrent or earlier run). */
async function appendOnce(run: Run, kind: LedgerKind, id: string, data: unknown, extra: { after?: string; from?: string; at?: string }, held: (e: LedgerEntry[]) => boolean): Promise<boolean> {
	try {
		await run.d.ledger.append(run.n, { kind, id, data, ...extra, refuseIf: held });
	} catch (error) {
		if (error instanceof LedgerError && error.code === "refused") return false;
		if (error instanceof LedgerError && error.code === "kind") {
			run.d.warn?.(`skipped ${kind} ${id}: ${error.message}`);
			return false;
		}
		throw error;
	}
	run.appended[kind] = (run.appended[kind] ?? 0) + 1;
	return true;
}

/** Step 2: own marked comments of the six ledger kinds, in comment order, each after the latest own marked comment before it. */
async function appendCommentEntries(run: Run, comments: Comment[], login: string): Promise<void> {
	const held = new Set((await run.d.ledger.read(run.n)).entries.flatMap((e) => (e.from === undefined ? [] : [e.from])));
	let after: string | undefined;
	for (const c of comments) {
		const parsed = c.author === login ? parseMarked(c.body) : null;
		if (parsed === null) continue;
		if (!isCommentKind(parsed.kind)) {
			// Ledger-kind comments are not own records, so only the comments `filterMarked` keeps can anchor an entry.
			if (!isLedgerKind(parsed.kind)) after = c.id;
			continue;
		}
		if (held.has(c.id)) continue;
		await appendOnce(run, parsed.kind as LedgerKind, parsed.id, parsed.data, { from: c.id, at: c.createdAt, ...(after === undefined ? {} : { after }) }, (es) => es.some((e) => e.from === c.id));
	}
}

/** Block lines of a legacy unit: after the heading, before the status line. */
function blockOf(change: Change, u: Change["units"][number]): string[] {
	const end = u.statusLine >= 0 ? u.statusLine : u.endLine + 1;
	return change.lines.slice(u.startLine + 1, end).map((l) => l.text);
}

/** Step 3: unit and question entries from the legacy body sections, each only when the ledger holds none of its kind and id. */
async function appendBodyEntries(run: Run, body: string): Promise<void> {
	const change = readChange(body, []);
	const entries = (await run.d.ledger.read(run.n)).entries;
	const has = (kind: LedgerKind, id: string) => (es: LedgerEntry[]): boolean => es.some((e) => e.kind === kind && e.id === id);
	const held = (kind: LedgerKind, id: string): boolean => has(kind, id)(entries);
	for (const u of change.units) {
		if (!held("unit-plan", u.id)) {
			const data = { unit: u.id, title: u.title, ...(u.difficulty === undefined ? {} : { difficulty: u.difficulty }), ...(u.tags === undefined ? {} : { tags: u.tags }), block: blockOf(change, u) };
			await appendOnce(run, "unit-plan", u.id, data, {}, has("unit-plan", u.id));
		}
		if (u.done && !held("unit-done", u.id)) await appendOnce(run, "unit-done", u.id, { unit: u.id, done: true }, {}, has("unit-done", u.id));
	}
	for (const q of change.questions) {
		if (!held("question-open", q.id)) await appendOnce(run, "question-open", q.id, { class: q.kind, text: q.text }, {}, has("question-open", q.id));
	}
}

/** The pull request of a `PR: #<n>` header line, linked through the issue path of the repository. */
function prFact(issue: Issue, change: Change): StatusFacts["pr"] {
	const number = /^#?(\d+)$/.exec(change.header.pr ?? "")?.[1];
	if (number === undefined || issue.url === undefined || !ISSUE_PATH.test(issue.url)) return undefined;
	return { number: Number(number), url: issue.url.replace(ISSUE_PATH, `/issues/${number}`) };
}

function statusFactsOf(issue: Issue, change: Change): StatusFacts {
	const phase = phaseFromLabels(issue.labels);
	const asked = change.questions.find((q) => q.kind === "blocking" && !q.checked);
	const next = asked !== undefined ? `answer ${asked.id}` : issue.labels.includes(LABEL_PARKED) ? "merge the dependencies this change waits for, then resume it" : "none; the agent continues";
	const pr = prFact(issue, change);
	return { phase: phase.kind === "ok" ? phase.id : "unknown", unitsDone: change.units.filter((u) => u.done).length, unitsTotal: change.units.length, ...(pr === undefined ? {} : { pr }), next };
}

/** Step 4: one version-checked write of the new body; false when the body needs none. */
async function rewriteIssueBody(run: Run, issue: Issue): Promise<boolean> {
	if (!needsRewrite(issue.body)) return false;
	const { forge, ledger, now = () => new Date() } = run.d;
	const comments = await forge.listComments(run.n);
	const own = await readOwnRecords(forge, ledger, run.n, { comments });
	const change = readChange(issue.body, own.entries, own.records);
	const repoUrl = issue.url !== undefined && ISSUE_PATH.test(issue.url) ? issue.url.replace(ISSUE_PATH, "") : undefined;
	const body = rewriteBody({ body: issue.body, change, ...(repoUrl === undefined ? {} : { repoUrl }), facts: statusFactsOf(issue, change), alerts: forge.supportsAlerts(), date: now().toISOString().slice(0, 10) });
	const written = await forge.updateIssueBody(run.n, body, issue.version);
	if (written.status === "written") return true;
	throw new MigrateRefusal(`the body of #${run.n} changed while it was migrated (${written.changed.join(", ")}); the ledger entries are kept, rerun to rewrite the body`);
}

/** The reply text of a result. */
export function formatMigrateComments(issue: number, r: MigrateResult): string {
	const rows = Object.entries(r.appended).filter(([, count]) => count > 0).map(([kind, count]) => `- ${kind}: ${count}`);
	const head = rows.length === 0 ? `migrate-comments #${issue}: no entry to append` : `migrate-comments #${issue} appended:\n${rows.join("\n")}`;
	return `${head}\n${r.bodyRewritten ? "The body was rewritten." : "The body needed no rewrite."}`;
}
