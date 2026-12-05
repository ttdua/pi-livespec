// The seven steps of `plan_units` (design D9), one function each. Every step
// that can fail returns a refusal or an outcome instead of throwing, so the
// tool can stop before the first write and settle an unknown write outcome.

import { isDeepStrictEqual } from "node:util";
import { formatResults } from "../commands/validate.ts";
import { type Change, parseChange } from "../core/change.ts";
import { readChange } from "../core/read-change.ts";
import { messageOf } from "../core/messages.ts";
import type { Result } from "../core/result.ts";
import { setHeaderLine } from "../core/sections.ts";
import { type RenderableUnit, renderedUnit, renderUnitBlock, type UnitInput } from "../core/unit-render.ts";
import { checkDoneMapsScenarios, validateUnits } from "../core/validate-units.ts";
import { currentDecision, decisionComment, type DecisionRecord } from "../decide/records.ts";
import type { Git } from "../engine/git.ts";
import type { Pack } from "../engine/pack-types.ts";
import type { CachedForge } from "../forge/cache.ts";
import type { Ledger } from "../ledger/index.ts";
import { latestUnitPlans, type UnitPlanData } from "../ledger/records.ts";
import { type LedgerEntry, LedgerError } from "../ledger/entry.ts";
import { ledgerAsRecord } from "../ledger/merge.ts";
import { appendUnitPlan, samePlan } from "../ledger/unit-entries.ts";
import type { Issue } from "../forge/types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { type ClassifiedUnits, classifyUnits } from "./classify-units.ts";
import type { DecisionAsker } from "./decide-ask.ts";
import { repoUrlOf, withAffectedSpecs } from "../core/status-note.ts";
import { livespecBaseKey } from "./change-start.ts";

const REMOTE = "origin";
const BASE_KEY = "Base";

// --- step 1: reconcile the base ------------------------------------------------

/**
 * Finishes a previous run whose outcome was unknown: when the issue `Base` differs from the branch's
 * `livespecBase` config and is an ancestor of HEAD, the config takes the issue value. Returns whether it did.
 */
export async function reconcileBase(git: Git, branch: string, issueBase: string | undefined): Promise<boolean> {
	if (issueBase === undefined) return false;
	const key = livespecBaseKey(branch);
	if ((await git.configGet(key)) === issueBase) return false;
	let ancestor: boolean;
	try {
		ancestor = await git.isAncestor(issueBase, "HEAD");
	} catch {
		// An issue Base that is not a commit here is not repaired; the merge step reports the real state.
		return false;
	}
	if (!ancestor) return false;
	await git.configSet(key, issueBase);
	return true;
}

// --- step 2: classify ----------------------------------------------------------

/**
 * Assigns `U1…Un` in input order and runs the `tags` then `difficulty` decision per unit; nothing is
 * posted. A rule that rejects its facts (e.g. a non-kebab-case extra tag) is a refusal, and so is a
 * decision that waits for a human answer.
 */
export async function classifyPlan(units: UnitInput[], decisions: Pack["decisions"], ask?: DecisionAsker): Promise<{ ok: true; plan: ClassifiedUnits } | { ok: false; message: string }> {
	try {
		const result = await classifyUnits(units.map((input, i) => ({ id: `U${i + 1}`, input })), decisions, ask);
		if (result.status === "classified") return { ok: true, plan: result };
		return { ok: false, message: `plan_units refused: decision \`${result.point}.${result.subject}\` waits for a human answer (request ${result.requestId}); nothing was merged or written. Rerun plan_units after it is answered.` };
	} catch (error) {
		return { ok: false, message: `plan_units refused: ${messageOf(error)}; nothing was merged or written.` };
	}
}

// --- step 3: render and validate -----------------------------------------------

/** The `unit-plan` data of a classified unit: its rendered block, with Difficulty and Tags repeated for readers. */
export function unitPlanData(u: RenderableUnit): UnitPlanData {
	return { unit: u.id, title: u.title, difficulty: u.difficulty, tags: u.tags, block: renderUnitBlock(u) };
}

/** The change as it reads once the plan is recorded: the body's sections and exactly the rendered units, none done. */
export function plannedChange(body: string, units: RenderableUnit[]): Change {
	return { ...readChange(body, []), units: units.map(renderedUnit), questions: [] };
}

/** The LS-02 unit validator errors that refuse the rendered units, or ok. */
export function validatePlan(body: string, units: RenderableUnit[]): { ok: true } | { ok: false; message: string } {
	const change = plannedChange(body, units);
	const errors: Result[] = [...validateUnits(change), ...checkDoneMapsScenarios(change)].filter((r) => r.severity === "error");
	if (errors.length === 0) return { ok: true };
	return { ok: false, message: `plan_units refused: the units are invalid, so nothing was merged or written.\n${formatResults(errors)}` };
}

// --- step 4: merge the integration branch --------------------------------------

/** Fetches and merges `origin/<integration>`; a conflict is aborted. The new Base is the merged integration commit. */
export async function mergeIntegration(git: Git, integration: string): Promise<{ ok: true; base: string } | { ok: false; message: string }> {
	const ref = `${REMOTE}/${integration}`;
	await git.fetch(REMOTE, integration);
	const base = await git.revParse(ref);
	if ((await git.merge(ref)) === "conflict") {
		await git.mergeAbort();
		return { ok: false, message: `plan_units refused: merging ${ref} conflicts, so the merge was aborted and nothing was written. Merge ${ref} and resolve the conflict, then rerun plan_units.` };
	}
	return { ok: true, base };
}

// --- step 5: post the decision records -----------------------------------------

/**
 * One `decision` ledger entry per unit and point, before the body write (records are keyed by unit digest).
 * A failure leaves the merge and earlier entries intact; a rerun skips identical effective decisions.
 */
export async function postDecisionRecords(ledger: Ledger, n: number, records: DecisionRecord[], after?: string): Promise<string | undefined> {
	try {
		for (const r of records) await appendPlanDecision(ledger, n, r, after);
		return undefined;
	} catch (error) {
		return `plan_units refused: appending the decision records to #${n} failed (${untrusted(messageOf(error))}). The units and Base were not written; the merge commit stays on the branch. Rerun plan_units to finish.`;
	}
}

async function appendPlanDecision(ledger: Ledger, n: number, record: DecisionRecord, after?: string): Promise<void> {
	const refuseIf = (entries: LedgerEntry[]): boolean => {
		if (record.digest === undefined) return false;
		const latest = currentDecision(entries.filter((entry) => entry.kind === "decision").map(ledgerAsRecord), record.point, record.subject, record.digest);
		return latest?.source === record.source && isDeepStrictEqual(latest.outcome, record.outcome);
	};
	try {
		await ledger.append(n, { ...decisionComment(record), refuseIf, ...(after === undefined ? {} : { after }) });
	} catch (error) {
		if (!(error instanceof LedgerError && error.code === "refused")) throw error;
	}
}

// --- step 6: append the units, then write Base -------------------------------

/**
 * One `unit-plan` entry per rendered unit whose latest entry differs, then a `dropped` entry for a unit an earlier
 * run planned and this plan leaves out; a rerun appends nothing. A failure is a refusal: Base is untouched.
 */
export async function appendUnitPlans(ledger: Ledger, n: number, units: RenderableUnit[], after?: string): Promise<string | undefined> {
	const anchor = after === undefined ? {} : { after };
	try {
		for (const u of units) await appendUnitPlan(ledger, n, unitPlanData(u), anchor);
		const kept = new Set(units.map((u) => u.id));
		for (const [id, plan] of latestUnitPlans((await ledger.read(n)).entries)) {
			if (!kept.has(id)) await appendUnitPlan(ledger, n, { ...plan, dropped: true }, anchor);
		}
		return undefined;
	} catch (error) {
		return `plan_units refused: appending the units to the ledger of #${n} failed (${untrusted(messageOf(error))}). Base was not written; the merge commit stays on the branch. Rerun plan_units to finish.`;
	}
}

export type WriteOutcome = { kind: "written" } | { kind: "conflict"; changed: string[] } | { kind: "thrown"; error: unknown };

/** The planned body: `Base` set to the merged integration commit, and the spec diff link of `## Affected specs` re-rendered for it. */
export function plannedBody(body: string, base: string, repoUrl?: string): string {
	return withAffectedSpecs(setHeaderLine(body, BASE_KEY, base), repoUrl);
}

/**
 * One version-checked body write over the issue as `validated` read it. The issue is re-read first: a body that
 * changed since validation is a conflict; otherwise the write uses the fresh version (an unchanged body is not
 * written). A thrown error is an unknown outcome.
 */
export async function writePlan(forge: CachedForge, validated: Issue, body: string): Promise<WriteOutcome> {
	try {
		const fresh = await forge.getIssue(validated.number);
		if (fresh.body !== validated.body) return { kind: "conflict", changed: ["body"] };
		if (fresh.body === body) return { kind: "written" };
		const r = await forge.updateIssueBody(validated.number, body, fresh.version);
		return r.status === "written" ? { kind: "written" } : { kind: "conflict", changed: r.changed };
	} catch (error) {
		return { kind: "thrown", error };
	}
}

/** Whether a fresh read shows the new `Base` and the ledger holds exactly the planned units; a stale or failed read cannot. */
export async function planOnForge(forge: CachedForge, n: number, entries: LedgerEntry[], units: RenderableUnit[], base: string): Promise<boolean> {
	try {
		const issue = await forge.getIssue(n);
		if (issue.stale) return false;
		const plans = latestUnitPlans(entries);
		return parseChange(issue.body).header.base === base && plans.size === units.length && units.every((u) => samePlan(plans.get(u.id), unitPlanData(u)));
	} catch {
		return false;
	}
}

// --- step 7: set the branch's livespecBase -------------------------------------

/** Runs only after the issue is known to record `base`. */
export async function setLivespecBase(git: Git, branch: string, base: string): Promise<void> {
	await git.configSet(livespecBaseKey(branch), base);
}
