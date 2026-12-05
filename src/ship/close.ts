// `change_close` steps (design D11): the `close-summary` marker, the refusal rule and the idempotent writes of the
// change issue and its initiative tracking issue. Each step checks its own record or state first.

import type { Change } from "../core/change.ts";
import { declaredCapabilities, parseChange } from "../core/change.ts";
import { messageOf } from "../core/messages.ts";
import { parseInitiative } from "../core/initiative.ts";
import { isLegacyBody } from "../core/legacy-body.ts";
import { joinLines } from "../core/lines.ts";
import { sectionText } from "../core/sections.ts";
import { statusFacts } from "../core/status-refresh.ts";
import { renderStatusNote, writeStatusNote } from "../core/status-note.ts";
import { tickChange } from "../core/tick.ts";
import { refreshInitiativeNote } from "../initiatives/status-note.ts";
import { latestDependencyChoice } from "../engine/deps-facts.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { parseSurface, registerKind, writeSurface } from "../forge/markers.ts";
import type { Forge } from "../forge/types.ts";
import { renderTemplate } from "../forge/templates.ts";
import { CLOSE_PHASE } from "./phase.ts";
import { escapeBlock, neutralizeClosing } from "./surface-escape.ts";
import { writeBodyWithRetry } from "./versioned-write.ts";

export const CLOSE_SUMMARY_KIND = "close-summary";
registerKind(CLOSE_SUMMARY_KIND);

export const INITIATIVE_SUMMARY_ID = "close-summary.initiative";

/** `pr` is absent only on the abandon of a change with no `PR` line after choice D `drop`; `mergedAt` is absent on an abandon. */
export type CloseSummary = { shipped: string; pr?: { number: number; url?: string }; mergedAt?: string; specs: string[]; followUps: string };

export type CloseEvents = { closed: { change: number; pr?: number; initiative?: number; abandoned?: true }; initiativeClosed?: { initiative: number; changes: number[] } };

const NONE = "—";
const marker = (id: string): string => `<!-- livespec:${CLOSE_SUMMARY_KIND}:${id} -->`;
const prLink = (pr: CloseSummary["pr"]): string => (pr === undefined ? NONE : pr.url === undefined ? `#${pr.number}` : `[#${pr.number}](${pr.url})`);

/** The marker line, then the template text: the summary carries no record data (the marker line alone identifies it). */
const summaryComment = (id: string, text: string): string => `${marker(id)}\n${text}`;

/** Whether the own account already posted the summary `id` on `issue` (its marker is the first line of an own comment). */
async function hasSummary(forge: Pick<Forge, "whoami" | "listComments">, issue: number, id: string): Promise<boolean> {
	const [{ login }, comments] = await Promise.all([forge.whoami(), forge.listComments(issue)]);
	return comments.some((c) => c.author === login && c.body.split("\n", 1)[0]?.trimEnd() === marker(id));
}

/** A change with no `PR` line whose latest valid `new-dependency` result chose D with action `drop`. */
export function droppedWithoutPr(state: Pick<ChangeState, "change" | "marked">): boolean {
	return state.change.header.pr === undefined && dropChosen(state);
}

/** The latest valid `new-dependency` result chose D with action `drop`. */
function dropChosen(state: Pick<ChangeState, "marked">): boolean {
	const latest = latestDependencyChoice(state.marked);
	return latest?.choice === "D" && latest.action === "drop";
}

const ABANDON_SURFACE = "abandon";

/**
 * Comments the abandon reason on the open draft (once: an own `abandon` surface comment counts as done) and closes it.
 * A pull request already closed gets neither, so a retry after the close adds no comment.
 */
export async function closeDraft(forge: Pick<Forge, "getPullRequest" | "listComments" | "createComment" | "closePullRequest" | "whoami">, number: number, reason: string, recheck: () => Promise<string | undefined>): Promise<void> {
	if ((await forge.getPullRequest(number)).state === "closed") return;
	const { login } = await forge.whoami();
	const comments = await forge.listComments(number);
	if (!comments.some((c) => c.author === login && parseSurface(c.body) === ABANDON_SURFACE)) {
		await forge.createComment(number, writeSurface(ABANDON_SURFACE, `Change abandoned, so this draft is closed without merge: ${escapeBlock(reason.trim())}`));
	}
	// Read again right before the close: a human may have made the draft ready meanwhile (pull-request-surface "Linked pull request").
	const refused = await recheck();
	if (refused !== undefined) throw new Error(refused);
	await forge.closePullRequest(number);
}

/** The refusal of `change_close` (nothing is written), or undefined when the change may close. `abandon` is the raw reason. */
export function closeRefusal(state: ChangeState, abandon: string | undefined): string | undefined {
	const pr = state.pr;
	if (abandon !== undefined) {
		if (abandon.trim() === "") return "the abandon reason is empty.";
		if (pr === undefined && droppedWithoutPr(state)) return undefined;
		if (pr === undefined) return "the change has no readable pull request to abandon, and no new-dependency result chose D with drop.";
		if (pr.state === "open" && !pr.merged && dropChosen(state)) return pr.draft ? undefined : `pull request #${pr.number} is open and not a draft; a human closes #${pr.number} on the forge first.`;
		if (pr.state !== "closed" || pr.merged) return `pull request #${pr.number} is not closed without merge; abandon applies only to a closed, unmerged pull request.`;
		return undefined;
	}
	const phase = state.phase.kind === "ok" ? state.phase.id : "no phase";
	if (phase !== CLOSE_PHASE) return `the change is in ${phase}; change_close runs in ${CLOSE_PHASE}.`;
	if (pr === undefined || !pr.merged) return pr === undefined ? "the change has no readable pull request." : `pull request #${pr.number} is not merged; a human merges it on the forge first.`;
	return undefined;
}

/** The summary data of the change; the abandon reason is the shipped text, and the merge time is absent. */
export function summaryData(state: ChangeState, pr: ChangeState["pr"], abandon: string | undefined): CloseSummary {
	const body = joinLines(state.change.lines);
	const link = pr === undefined ? undefined : statusFacts(state).pr;
	const specs = declaredCapabilities(state.change);
	const open = state.change.questions.filter((q) => q.kind === "non-blocking" && !q.checked).map((q) => `- ${q.id}: ${q.text}`);
	return {
		shipped: abandon !== undefined ? abandon.trim() : (sectionText(body, "What changes") ?? sectionText(body, "Proposal") ?? NONE),
		...(pr === undefined ? {} : { pr: { number: pr.number, ...(link === undefined ? {} : { url: link.url }) } }),
		...(abandon !== undefined || pr?.mergedAt === undefined ? {} : { mergedAt: pr.mergedAt }),
		specs,
		followUps: abandon !== undefined || open.length === 0 ? NONE : open.join("\n"),
	};
}

/** The initiative issue number of the `Initiative: #N` header line. */
export function initiativeNumber(header: Change["header"]): number | undefined {
	const m = /^#(\d+)$/.exec((header.initiative ?? "").trim());
	return m ? Number(m[1]) : undefined;
}

/** Posts the change's `close-summary` unless the own account already posted it on the issue. */
export async function postChangeSummary(forge: Forge, state: ChangeState, data: CloseSummary): Promise<void> {
	const id = `close-summary.${state.issue.number}`;
	if (await hasSummary(forge, state.issue.number, id)) return;
	const text = renderTemplate("close-summary", { shipped: data.shipped, pr: prLink(data.pr), mergedAt: data.mergedAt ?? NONE, specs: data.specs.length === 0 ? NONE : data.specs.join(", "), followUps: data.followUps });
	await forge.createComment(state.issue.number, summaryComment(id, text));
}

/**
 * Rewrites the status note of the change issue to `closed` right before it closes (version-checked write). Skipped when
 * the issue is already closed (a retry) or still holds a legacy body, which has no status note; never refuses the close.
 */
export async function writeClosedNote(forge: Forge, state: ChangeState): Promise<void> {
	const n = state.issue.number;
	if ((await forge.getIssue(n)).state === "closed") return;
	const note = renderStatusNote({ ...statusFacts(state), next: "nothing; the change is closed", closed: true }, forge.supportsAlerts());
	const written = await writeBodyWithRetry(forge, n, (body) => {
		if (isLegacyBody(body)) return undefined;
		const next = writeStatusNote(body, note);
		return next === body ? undefined : next;
	});
	if (written.status === "conflict") throw new Error(`#${n} kept changing while its status note was written; call change_close again`);
}

/** The refusal when the tracking issue does not list the change (read-only; run before any write), else undefined. */
export async function initiativeRefusal(forge: Forge, tracking: number, change: number): Promise<string | undefined> {
	const issue = await forge.getIssue(tracking);
	if (parseInitiative(issue.body).changes.some((c) => c.number === change)) return undefined;
	return `the Initiative line names initiative #${tracking}, which does not list change #${change}; fix the Initiative line or the initiative.`;
}

/** Ticks `change` in the tracking issue's `## Changes` list when unchecked (versioned write, one retry). */
async function tickEntry(forge: Forge, tracking: number, change: number): Promise<string> {
	const written = await writeBodyWithRetry(forge, tracking, (body) => {
		const entry = parseInitiative(body).changes.find((c) => c.number === change);
		if (!entry) throw new Error(`the Initiative line names initiative #${tracking}, which does not list change #${change}`);
		return entry.checked ? undefined : tickChange(body, change);
	});
	if (written.status === "conflict") throw new Error(`initiative #${tracking} kept changing while the change was ticked; call change_close again`);
	return written.body;
}

/** One line per change of the initiative with its pull request link (the closing change's own link is in `data`). */
async function initiativeChanges(forge: Forge, changes: ReturnType<typeof parseInitiative>["changes"], change: number, data: CloseSummary): Promise<string> {
	const lines: string[] = [];
	for (const c of changes) {
		let pr = c.number === change ? data.pr : undefined;
		if (pr === undefined) {
			const issue = await forge.getIssue(c.number).catch(() => undefined);
			const n = issue === undefined ? undefined : /^#(\d+)$/.exec((parseChange(issue.body).header.pr ?? "").trim())?.[1];
			if (issue !== undefined && n !== undefined) pr = { number: Number(n), ...(issue.url === undefined ? {} : { url: issue.url.replace(/\/issues\/\d+\/?$/, `/issues/${n}`) }) };
		}
		lines.push(`- #${c.number} ${neutralizeClosing(c.name)} — ${prLink(pr)}`);
	}
	return lines.join("\n");
}

/** Ticks the entry; closes the tracking issue (after its own summary) once every entry is checked. Returns the initiative-closed event data when its summary exists. */
export async function closeInitiative(forge: Forge, tracking: number, change: number, data: CloseSummary, warnings: string[] = []): Promise<CloseEvents["initiativeClosed"]> {
	const body = await tickEntry(forge, tracking, change);
	// A separate write: the tick flipped only the checkbox; the note's counts, Ready and Next follow from the new list.
	// A conflict twice does not stop the close: the next initiative write repairs the note.
	await refreshInitiativeNote(forge, tracking).catch((error: unknown) => {
		warnings.push(messageOf(error));
	});
	const changes = parseInitiative(body).changes;
	if (!changes.every((c) => c.checked)) return undefined;
	let summarized = await hasSummary(forge, tracking, INITIATIVE_SUMMARY_ID);
	if ((await forge.getIssue(tracking)).state === "open") {
		if (!summarized) {
			const text = renderTemplate("initiative-summary", { changes: await initiativeChanges(forge, changes, change, data), followUps: NONE });
			await forge.createComment(tracking, summaryComment(INITIATIVE_SUMMARY_ID, text));
			summarized = true;
		}
		await forge.closeIssue(tracking);
	}
	return summarized ? { initiative: tracking, changes: changes.map((c) => c.number) } : undefined;
}
