// Build feedback rounds (design D7, pull-request-feedback "Build feedback round"): the draft's new feedback becomes
// `pull-request` finding summaries routed to pending units, with no review round, stale comment or move.

import { readChange } from "../core/read-change.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { unitCommits } from "../evidence/unit-commits.ts";
import type { MarkedComment } from "../forge/markers.ts";
import { ledgerAsRecord } from "../ledger/merge.ts";
import type { CheckSummary } from "../forge/types.ts";
import { namesFinding, raiseQuestion, type RouteEffects } from "../review/effects.ts";
import { CHECK_PREFIX, normalizeLocation, unitOwning } from "../review/route.ts";
import { answeredFindingKeys, changeLevelFindings, checkPassedKey, current, findingKey, findingSummaryComment, type FindingSummaryData, PULL_REQUEST, unresolvedBlocking, type UnresolvedFinding } from "../subagents/records.ts";
import type { Finding } from "../subagents/roles.ts";
import { sha256 } from "../subagents/source-kit.ts";
import { latestLaneClose } from "../subagents/state.ts";
import type { ApproverCtx } from "../tools/approver-for.ts";
import { afterForgeWrite } from "../tools/guard.ts";
import { runSpecQuestion, type SpecQuestionParams } from "../tools/spec-question.ts";
import { appendEntryOf } from "../tools/subagent-request.ts";
import type { FeedbackItem } from "./feedback.ts";
import type { FeedbackPollResult, Target } from "./feedback-poll.ts";

const STEP = "feedback-poll";
const PARENT_SOURCE = "livespec";

/** A poll has no tool context: the routing question goes to the adapters that need no dialog (the forge). */
const NO_UI: ApproverCtx = { hasUI: false, ui: { select: async () => undefined, input: async () => undefined } };

type Units = { all: { id: string; files: string[] }[]; pending: Set<string> };

/** Every unit with its `Files` (the owner of a path), and the pending ones (the only route targets). */
const unitsOf = (state: ChangeState): Units => ({ all: state.change.units.map((u) => ({ id: u.id, files: u.files })), pending: new Set(state.change.units.filter((u) => !u.done).map((u) => u.id)) });

/** The merged lane heads the ledger records, each with its lane base, that the pushed head contains. */
async function mergedLanes(t: Target): Promise<{ base: string; head: string }[]> {
	const lanes: { base: string; head: string }[] = [];
	for (const unit of new Set(t.state.marked.filter((m) => m.kind === "lane").map((m) => (m.data as { unit?: string } | null)?.unit))) {
		const close = unit === undefined ? undefined : latestLaneClose(t.state.marked, unit);
		if (close?.data.outcome !== "merged" || close.data.head === undefined) continue;
		if (await t.session.git.isAncestor(close.data.head, t.pushedHead)) lanes.push({ base: close.data.base, head: close.data.head });
	}
	return lanes;
}

/**
 * The unit of the newest trailered commit reachable from the pushed head through first parents and through the
 * second parent of each recorded lane merge; undefined without `Base` or when git cannot say.
 */
async function trailerUnit(t: Target): Promise<string | undefined> {
	const base = t.state.change.header.base;
	if (base === undefined) return undefined;
	try {
		const own = await unitCommits(t.session.git, base, t.pushedHead);
		const lane = await Promise.all((await mergedLanes(t)).map((l) => unitCommits(t.session.git, l.base, l.head)));
		const trailered = new Map([...own, ...lane.flat()].flatMap((c) => (c.unit === undefined ? [] : [[c.sha, c.unit] as const])));
		// `messages` lists every commit of the range, oldest first, so the last allowed one with a trailer is the newest.
		const all = await t.session.git.messages(`${base}..${t.pushedHead}`);
		return all.map((c) => trailered.get(c.sha)).filter((u): u is string => u !== undefined).at(-1);
	} catch (error) {
		t.session.record(STEP, `the unit of the failing check stays open: ${error instanceof Error ? error.message : String(error)}`);
		return undefined;
	}
}

/** The route target of one finding: a pending unit, or none (pull-request-feedback "Build feedback round"). */
function routeOf(f: Finding, units: Units, checkUnit: string | undefined): string | undefined {
	if (f.scope === "needs-decision") return undefined;
	const unit = f.location.startsWith(CHECK_PREFIX) ? checkUnit : unitOwning(normalizeLocation(f.location).path, units.all);
	return unit !== undefined && units.pending.has(unit) ? unit : undefined;
}

type Group = { unit?: string; findings: Finding[]; keys: string[] };

async function groupItems(t: Target, items: FeedbackItem[]): Promise<Group[]> {
	const units = unitsOf(t.state);
	const checkUnit = items.some((i) => i.finding.location.startsWith(CHECK_PREFIX)) ? await trailerUnit(t) : undefined;
	const groups = new Map<string | undefined, Group>();
	for (const { key, finding } of items) {
		const unit = routeOf(finding, units, checkUnit);
		const group = groups.get(unit) ?? { ...(unit === undefined ? {} : { unit }), findings: [], keys: [] };
		group.findings.push(finding);
		group.keys.push(key);
		groups.set(unit, group);
	}
	return [...groups.values()];
}

const isPullRequestEntry = (m: MarkedComment): boolean => m.kind === "finding-summary" && (m.data as Partial<FindingSummaryData> | null)?.subject === PULL_REQUEST;

/** One more than the scope's `pull-request` entries, so each entry has its own marker id and never supersedes another. */
const nextRound = (marked: MarkedComment[], unit: string | undefined): number => current(marked).filter((m) => isPullRequestEntry(m) && (m.data as FindingSummaryData).unit === unit).length + 1;

function entryData(t: Target, marked: MarkedComment[], g: Group): FindingSummaryData {
	return {
		role: PULL_REQUEST, subject: PULL_REQUEST, ...(g.unit === undefined ? {} : { unit: g.unit }), round: nextRound(marked, g.unit), status: "DONE", advisory: false,
		head: t.pushedHead, sources_used: [], required: [], completed: true, agentSource: PARENT_SOURCE, findings: g.findings, feedback_keys: g.keys,
	};
}

/** Appends one entry per group through the `subagent_record` ledger path; `marked` grows with each entry. Returns the entries. */
async function appendGroups(t: Target, marked: MarkedComment[], groups: Group[]): Promise<MarkedComment[]> {
	const w = { session: t.session, pack: t.pack, forge: t.forge, ledger: t.session.ledger };
	const appended: MarkedComment[] = [];
	for (const g of groups) {
		const input = findingSummaryComment(entryData(t, marked, g));
		// Another session may poll the same draft: the keys' hash keeps two entries of one round from superseding each other.
		const entry = await appendEntryOf(w, t.state.issue.number, { ...input, id: `${input.id}.${sha256(g.keys.join("\n")).slice(0, 12)}` });
		const record = ledgerAsRecord(entry);
		marked.push(record);
		appended.push(record);
	}
	return appended;
}

/** Unresolved blocking findings of `pull-request` entries, per scope (each pending or done unit, and none). */
function openPullRequestFindings(state: ChangeState, marked: MarkedComment[]): { unit?: string; open: UnresolvedFinding }[] {
	const answered = answeredFindingKeys(state.change.questions, marked);
	const prRefs = new Set(marked.filter(isPullRequestEntry).map((m) => m.ref));
	const perUnit = state.change.units.flatMap((u) => unresolvedBlocking(marked, u.id, answered, new Set()).map((open) => ({ unit: u.id, open })));
	const unitLess = changeLevelFindings(marked, answered).map((open) => ({ open }));
	return [...perUnit, ...unitLess].filter((o) => prRefs.has(o.open.comment));
}

/** Check recovery: a scope whose ingested failing `check:<name>` now passes on the pushed head gets an entry without it. */
function recoveries(state: ChangeState, marked: MarkedComment[], checks: CheckSummary, pushedHead: string): Group[] {
	// A name that also reports `failure` on this head is still failing, whatever its other runs report.
	const failing = new Set(checks.checks.filter((c) => c.state === "failure").map((c) => c.name));
	const passed = new Set(checks.checks.filter((c) => c.state === "success" && !failing.has(c.name)).map((c) => c.name));
	const groups = new Map<string | undefined, Group>();
	for (const { unit, open } of openPullRequestFindings(state, marked)) {
		const name = open.finding.location.startsWith(CHECK_PREFIX) ? open.finding.location.slice(CHECK_PREFIX.length) : undefined;
		if (name === undefined || !passed.has(name)) continue;
		const group = groups.get(unit) ?? { ...(unit === undefined ? {} : { unit }), findings: [], keys: [] };
		const key = checkPassedKey(pushedHead, name);
		if (!group.keys.includes(key)) group.keys.push(key);
		groups.set(unit, group);
	}
	return [...groups.values()];
}

/** `spec_question` as livespec's own non-blocking routing question; the tool's error text, if any. */
async function routingQuestion(p: SpecQuestionParams): Promise<string | undefined> {
	const result = await runSpecQuestion(p, NO_UI, { origin: "routing" });
	return result.isError ? result.content.map((c) => c.text).join("\n") : undefined;
}

/**
 * One non-blocking routing question per `needs-decision` finding of `entries` that no question names, raised as the
 * route stage raises one (finding-routing "Route effects"). A question that cannot be sent stays in `## Questions` and
 * is recorded; it is not asked again here (the next step says to send it with `spec_question`).
 */
async function raiseQuestions(t: Target, entries: MarkedComment[]): Promise<void> {
	const deps = { forge: t.forge, ledger: t.session.ledger, issue: t.state.issue.number, ask: routingQuestion, reask: routingQuestion };
	const out: RouteEffects = { posted: [], rejected: [] };
	const asked = readChange((await t.forge.getIssue(t.state.issue.number)).body, (await t.session.ledger.read(t.state.issue.number)).entries, t.state.marked).questions;
	for (const m of entries) {
		const { findings } = m.data as FindingSummaryData;
		for (const [index, finding] of findings.entries()) {
			const key = findingKey(m.ref, index);
			if (finding.scope !== "needs-decision" || asked.some((q) => namesFinding(q.text, key))) continue;
			try {
				const error = await raiseQuestion(deps, t.state, key, finding, out);
				if (error !== undefined) t.session.record(STEP, error);
			} catch (error) {
				// The entry is already in the ledger: the next poll reconciles the question.
				t.session.record(STEP, `the question for ${key} was not written: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
	}
	if (out.posted.length > 0) await afterForgeWrite(t.session, t.state.issue.number);
}

/**
 * Routes `items`, appends one `pull-request` entry per route target and the check recoveries (read from `checks`, the
 * summary the items came from), then raises the routing question of every `needs-decision` finding that has none (also after a crash). No `review-run`, no `stale` comment, no move.
 * `t.state.marked` must be the issue's own records read fresh.
 */
export async function buildRound(t: Target, items: FeedbackItem[], checks: CheckSummary): Promise<FeedbackPollResult> {
	const marked = [...t.state.marked];
	await appendGroups(t, marked, recoveries(t.state, marked, checks, t.pushedHead));
	await appendGroups(t, marked, await groupItems(t, items));
	await raiseQuestions(t, current(marked).filter(isPullRequestEntry));
	return { ingested: items.length };
}
