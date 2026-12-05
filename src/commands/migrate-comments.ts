// `/livespec migrate-comments <#issue>`: moves one open change in the old format to the ledger and the new body
// (openspec-migration "Migrate change comments to the ledger"). Ledger writes come first and the body last, so a
// failure re-runs safely; no comment is edited, deleted or re-marked.

import { type Change } from "../core/change.ts";
import { questionAnswers, readChange } from "../core/read-change.ts";
import type { LedgerKind } from "../core/record-kinds.ts";
import { phaseFromLabels } from "../engine/snapshot.ts";
import { LABEL_LIVESPEC } from "../forge/labels.ts";
import { isLedgerKind } from "../core/record-kinds.ts";
import { type MarkedComment, parseMarked } from "../forge/markers.ts";
import type { Comment, Forge, Issue } from "../forge/types.ts";
import { openRequests, readRequests } from "../interaction/requests.ts";
import { type AppendInput, type LedgerEntry, LedgerError, type MigratedAppendInput } from "../ledger/entry.ts";
import type { Ledger } from "../ledger/index.ts";
import { readOwnRecords } from "../ledger/records.ts";
import { needsRewrite, rewriteBody } from "./migrate-comments-body.ts";
import type { StatusFacts } from "../core/status-note.ts";
import { nextHumanAction, prOf } from "../core/status-refresh.ts";
import { parkedRecord } from "../engine/parked.ts";
import { deriveIterations } from "../engine/iterations.ts";

export type MigrateDeps = { forge: Forge; ledger: Ledger; writable: boolean; now?: () => Date; warn?: (message: string) => void };
/** A comment that could not become a valid entry: its forge comment id and why. */
export type SkippedComment = { id: string; reason: string };
export type MigrateResult = { appended: Record<string, number>; bodyRewritten: boolean; skipped: SkippedComment[] };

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

type Run = { n: number; d: MigrateDeps; appended: Record<string, number>; skipped: SkippedComment[] };

export async function runMigrateComments(n: number, d: MigrateDeps): Promise<MigrateResult> {
	const issue = await refuseUnlessMigratable(n, d);
	const { login } = await d.forge.whoami();
	const comments = await d.forge.listComments(n);
	await refuseWhenRequestPending(n, d, comments, login);
	const run: Run = { n, d, appended: Object.fromEntries(MIGRATED_KINDS.map((k) => [k, 0])), skipped: [] };
	await appendCommentEntries(run, comments, login);
	await appendBodyEntries(run, issue.body, comments, login);
	// A skipped comment is a record the ledger does not hold yet; the body stays so the change can be migrated again once it is fixed.
	const bodyRewritten = run.skipped.length === 0 && (await rewriteIssueBody(run, issue));
	return { appended: run.appended, bodyRewritten, skipped: run.skipped };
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

/** Appends one entry; false when `refuseIf` found it already held (a concurrent or earlier run). An invalid entry is returned as its reason. */
async function appendOnce(run: Run, input: AppendInput | MigratedAppendInput): Promise<boolean | string> {
	try {
		if ("from" in input) await run.d.ledger.appendMigrated(run.n, input);
		else await run.d.ledger.append(run.n, input);
	} catch (error) {
		if (error instanceof LedgerError && error.code === "refused") return false;
		if (error instanceof LedgerError && error.code === "kind") return error.message;
		throw error;
	}
	run.appended[input.kind] = (run.appended[input.kind] ?? 0) + 1;
	return true;
}

/** The creation time as ISO 8601 UTC, or undefined when the forge gave none that reads. */
function isoOf(createdAt: string): string | undefined {
	const time = Date.parse(createdAt);
	return Number.isNaN(time) ? undefined : new Date(time).toISOString();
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
		const at = isoOf(c.createdAt);
		if (at === undefined) {
			skip(run, c.id, `its creation time ${JSON.stringify(c.createdAt)} is not a date`);
			continue;
		}
		const outcome = await appendOnce(run, { kind: parsed.kind as LedgerKind, id: parsed.id, data: parsed.data, from: c.id, at, ...(after === undefined ? {} : { after }), refuseIf: (es) => es.some((e) => e.from === c.id) });
		if (typeof outcome === "string") skip(run, c.id, outcome);
	}
}

function skip(run: Run, id: string, reason: string): void {
	run.skipped.push({ id, reason });
	run.d.warn?.(`skipped comment ${id}: ${reason}`);
}

/** Block lines of a legacy unit: after the heading, before the status line (`Unit.block` holds the heading first). */
function blockOf(u: Change["units"][number]): string[] {
	return (u.block ?? []).slice(1);
}

/** A body entry that is invalid is a bug of the body, not of a comment; it stops the run with its reason. */
async function appendBody(run: Run, kind: LedgerKind, id: string, data: unknown, held: (e: LedgerEntry[]) => boolean): Promise<void> {
	const outcome = await appendOnce(run, { kind, id, data, refuseIf: held });
	if (typeof outcome === "string") throw new MigrateRefusal(`${kind} ${id} cannot be written to the ledger: ${outcome}`);
}

/** Step 3: unit and question entries from the legacy body sections, each only when the ledger holds none of its kind and id. */
async function appendBodyEntries(run: Run, body: string, comments: Comment[], login: string): Promise<void> {
	const change = readChange(body, []);
	const entries = (await run.d.ledger.read(run.n)).entries;
	const has = (kind: LedgerKind, id: string) => (es: LedgerEntry[]): boolean => es.some((e) => e.kind === kind && e.id === id);
	const held = (kind: LedgerKind, id: string): boolean => has(kind, id)(entries);
	for (const u of change.units) {
		if (!held("unit-plan", u.id)) {
			const data = { unit: u.id, title: u.title, ...(u.difficulty === undefined ? {} : { difficulty: u.difficulty }), ...(u.tags === undefined ? {} : { tags: u.tags }), block: blockOf(u) };
			await appendBody(run, "unit-plan", u.id, data, has("unit-plan", u.id));
		}
		if (u.done && !held("unit-done", u.id)) await appendBody(run, "unit-done", u.id, { unit: u.id, done: true }, has("unit-done", u.id));
	}
	const answered = questionAnswers(comments.flatMap((c) => (c.author === login ? [parseMarked(c.body)] : [])).filter((m): m is MarkedComment => m !== null));
	for (const q of change.questions) {
		// The ledger does not carry the body's answer; a question answered only in the body would come back open.
		if (q.checked && !answered.has(q.id)) {
			skip(run, `question ${q.id}`, "answered in the body without a `question` result comment");
			continue;
		}
		if (!held("question-open", q.id)) await appendBody(run, "question-open", q.id, { class: q.kind, text: q.text }, has("question-open", q.id));
	}
}

/** The facts of the status note, from the same derivations the refresh uses (pull request link and next human action). */
function statusFactsOf(issue: Issue, change: Change, records: MarkedComment[]): StatusFacts {
	const phase = phaseFromLabels(issue.labels);
	const number = /^#?(\d+)$/.exec(change.header.pr ?? "")?.[1];
	const pr = prOf({ issue, ...(number === undefined ? {} : { pr: { number: Number(number) } }) });
	const parkedCore = parkedRecord(records);
	const next = nextHumanAction({ change, issue: { ...issue, number: issue.number }, requests: { pending: [], applying: [] }, iterations: deriveIterations(records), ...(parkedCore === undefined ? {} : { parkedCore }) } as Parameters<typeof nextHumanAction>[0]);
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
	const body = rewriteBody({ body: issue.body, change, ...(repoUrl === undefined ? {} : { repoUrl }), facts: statusFactsOf(issue, change, own.records), alerts: forge.supportsAlerts(), date: now().toISOString().slice(0, 10) });
	const written = await forge.updateIssueBody(run.n, body, issue.version);
	if (written.status === "written") return true;
	throw new MigrateRefusal(`the body of #${run.n} changed while it was migrated (${written.changed.join(", ")}); the ledger entries are kept, rerun to rewrite the body`);
}

/** The reply text of a result. */
export function formatMigrateComments(issue: number, r: MigrateResult): string {
	const rows = Object.entries(r.appended).filter(([, count]) => count > 0).map(([kind, count]) => `- ${kind}: ${count}`);
	const head = rows.length === 0 ? `migrate-comments #${issue}: no entry to append` : `migrate-comments #${issue} appended:\n${rows.join("\n")}`;
	if (r.skipped.length > 0) {
		const lines = r.skipped.map((s) => `- comment ${s.id}: ${s.reason}`);
		return `${head}\n${r.skipped.length} comment(s) were skipped and the body was not rewritten:\n${lines.join("\n")}\nFix or remove them on the forge, then rerun \`/livespec migrate-comments #${issue}\`.`;
	}
	return `${head}\n${r.bodyRewritten ? "The body was rewritten." : "The body needed no rewrite."}`;
}
