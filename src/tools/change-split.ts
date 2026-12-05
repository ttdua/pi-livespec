// `change_split #N --units U5,U6 --into <name>` (design D8, spec "Change split tool"): moves pending
// units of the current change into a new change issue. The planner refuses before anything is written;
// then the tool writes in spec order (new issue, #N body, stale comment and label, initiative), every
// body write versioned. The destination's title and proposal identify the split on retry, and the
// source tombstones retain its original unit contracts until the remaining steps are finished.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { changeBody } from "../core/change-body.ts";
import { readChange } from "../core/read-change.ts";
import { appendChange, initiativeBody, initiativeRequest, insertChangeAfter, parseInitiative } from "../core/initiative.ts";
import { messageOf } from "../core/messages.ts";
import { isKebabName } from "../core/names.ts";
import { sectionText, setHeaderLine } from "../core/sections.ts";
import { repoUrlOf, withAffectedSpecs } from "../core/status-note.ts";
import { unitFromBlock } from "../core/unit-parse.ts";
import { legacyBodyRefusal } from "../core/legacy-body.ts";
import { advancePhase } from "../engine/advance.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { Issue, Version } from "../forge/types.ts";
import { LABEL_INITIATIVE, LABEL_LIVESPEC, phaseLabel } from "../forge/labels.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { phasesAfter } from "../interaction/complete-effects.ts";
import { staleComment } from "../interaction/stale.ts";
import { dependencyNumbers, initiativeNumber } from "../initiatives/readiness.ts";
import { capabilitiesValue, movedPlan, planSplit, type SplitPlan } from "../initiatives/split.ts";
import { refreshInitiativeNote } from "../initiatives/status-note.ts";
import { lastForgeRef } from "../ledger/merge.ts";
import type { LedgerEntry } from "../ledger/entry.ts";
import type { UnitPlanData } from "../ledger/records.ts";
import { appendUnitPlan } from "../ledger/unit-entries.ts";
import { afterForgeWrite, afterStatusChange, prepareWrite, requireChange, type ToolResult, toolResult, type WriteContext } from "./guard.ts";
import { registerLivespecTool } from "./register.ts";
import { withStep } from "./request-flow.ts";
import { childRefusal, type ToolCtx } from "./subagent-target.ts";

export type ChangeSplitParams = { issue: number; units: string[]; into: string };
export type ChangeSplitDetails = { number?: number };

const TOOL = "change_split";
const FIRST_PHASE = "shape";
const PLAN_PHASE = "plan";
const SPLIT_SUFFIX = "-split";

/** `version` is the version of #N's body the plan was computed from. */
type Split = { w: WriteContext; state: ChangeState; plan: SplitPlan; into: string; body: string; version: Version; initiative?: number };

const refuse = (message: string): ToolResult<ChangeSplitDetails> => toolResult(`${TOOL} refused: ${message} Nothing was written.`, {}, true);

const splitProposal = (n: number, ids: string[]): string => `Split from #${n}: ${ids.join(", ")}.`;
const splitRequest = (n: number, m: number): string => `split.${n}.${m}`;

async function destination(w: WriteContext, source: number, name: string, ids: string[]): Promise<Issue | { refused: string } | undefined> {
	const taken = (await w.forge.searchIssues({ labels: [LABEL_LIVESPEC], state: "open" })).find((i) => i.title === name);
	if (taken === undefined) return undefined;
	const issue = await w.forge.getIssue(taken.number);
	const proposal = sectionText(issue.body, "What changes");
	const origin = /^Split from #(\d+): (U\d+(?:, U\d+)*).$/.exec(proposal ?? "");
	const sameIds = origin?.[2]?.split(", ").sort().join(",") === [...ids].sort().join(",");
	if (Number(origin?.[1]) === source && sameIds && issue.author === (await w.forge.whoami()).login) return issue;
	return { refused: `an open livespec change is already named ${untrusted(name)} (#${issue.number}).` };
}

function restoreSplitUnits(change: ChangeState["change"], entries: LedgerEntry[], destination: number): void {
	const latest = new Map(entries.filter((e) => e.kind === "unit-plan").map((e) => [e.id, e.data as UnitPlanData]));
	for (const plan of latest.values()) {
		if (plan.dropped && plan.splitInto === destination) change.units.push(unitFromBlock(plan.unit, plan.title, plan.block));
	}
}

async function trackingFor(s: Split, m?: number): Promise<Issue | undefined> {
	const name = `${s.state.issue.title}${SPLIT_SUFFIX}`;
	const tracking = (await s.w.forge.searchIssues({ labels: [LABEL_INITIATIVE], state: "open" })).find((i) => i.title === name);
	if (tracking === undefined) return undefined;
	const issue = await s.w.forge.getIssue(tracking.number);
	if (m !== undefined && initiativeRequest(issue.body) === splitRequest(s.state.issue.number, m) && issue.author === (await s.w.forge.whoami()).login) return issue;
	throw new Error(`an open initiative is already named ${untrusted(name)} (#${issue.number}).`);
}

/** Step 1: the new change in `shape`; its body holds no unit (they go to its ledger next). */
async function createChange(s: Split): Promise<number> {
	const n = s.state.issue.number;
	const proposal = splitProposal(n, s.plan.moved.map((u) => u.id));
	const base = changeBody({ ...(s.initiative === undefined ? {} : { initiative: s.initiative }), depends: s.plan.dependsOnN ? [n] : [], proposal });
	const body = withAffectedSpecs(setHeaderLine(base, "Capabilities", capabilitiesValue(s.plan.newCapabilities)), undefined);
	return (await s.w.forge.createIssue({ title: s.into, body, labels: [LABEL_LIVESPEC, phaseLabel(FIRST_PHASE)] })).number;
}

/** Step 1, the units: one `unit-plan` entry per moved unit in the new change's ledger, not done there. */
async function moveUnits(s: Split, m: number): Promise<void> {
	await s.w.ledger.ensureFetched(m);
	const planned = new Set((await s.w.ledger.read(m)).entries.filter((e) => e.kind === "unit-plan").map((e) => e.id));
	for (const u of s.plan.moved) if (!planned.has(u.id)) await appendUnitPlan(s.w.ledger, m, movedPlan(u));
}

/** Step 2, the units: a `dropped` entry per moved unit in #N's ledger, anchored after #N's last own comment. */
async function dropUnits(s: Split, m: number): Promise<void> {
	const n = s.state.issue.number;
	const after = lastForgeRef(s.state.marked);
	for (const u of s.plan.moved) await appendUnitPlan(s.w.ledger, n, { ...movedPlan(u), dropped: true, splitInto: m }, after === undefined ? {} : { after });
}

/** A versioned write of `edit(body)` on issue `n`; throws when the body changed. */
async function writeBody(s: Split, n: number, edit: (body: string) => string): Promise<void> {
	const issue = await s.w.forge.getIssue(n);
	const legacy = issue.labels.includes(LABEL_LIVESPEC) ? legacyBodyRefusal(TOOL, issue.body, n) : undefined;
	if (legacy) throw new Error(legacy);
	const next = edit(issue.body);
	if (next === issue.body) return;
	const written = await s.w.forge.updateIssueBody(n, next, issue.version);
	if (written.status === "conflict") throw new Error(`#${n} changed meanwhile (${written.changed.join(", ")})`);
}

/** Step 3: the stale comment for plan and every later phase, then the label back to plan when past it. */
async function reopenPlan(s: Split, m: number): Promise<void> {
	const n = s.state.issue.number;
	const later = phasesAfter(s.w.pack, PLAN_PHASE);
	const reason = `units ${s.plan.moved.map((u) => u.id).join(", ")} moved to #${m}`;
	const id = `stale.split.${m}`;
	if (!s.state.marked.some((record) => record.kind === "stale" && record.id === id)) {
		await s.w.forge.createComment(n, staleComment(id, { reason, phases: [PLAN_PHASE, ...later] }));
	}
	if (s.state.phase.kind === "ok" && later.includes(s.state.phase.id)) await advancePhase(s.w.forge, n, PLAN_PHASE, s.w.pack);
}

/** Step 4: the new entry after #N's, or a `<title>-split` initiative listing both when the new change depends on #N. */
async function linkInitiative(s: Split, m: number, done: string[]): Promise<number | undefined> {
	const n = s.state.issue.number;
	const entry = { number: m, name: s.into, depends: s.plan.dependsOnN ? [n] : [] };
	if (s.initiative !== undefined) {
		await writeBody(s, s.initiative, (body) => parseInitiative(body).changes.some((change) => change.number === m) ? body : insertChangeAfter(body, n, entry));
		await writeBody(s, m, (body) => setHeaderLine(body, "Initiative", `#${s.initiative}`));
		done.push(`added #${m} to initiative #${s.initiative}`);
		return s.initiative;
	}
	if (!s.plan.dependsOnN) return;
	const t = (await trackingFor(s, m))?.number ?? await createTracking(s, entry);
	done.push(`created initiative #${t}`);
	for (const k of [n, m]) {
		await writeBody(s, k, (b) => setHeaderLine(b, "Initiative", `#${t}`));
		done.push(`wrote Initiative #${t} on #${k}`);
	}
	return t;
}

async function createTracking(s: Split, entry: { number: number; name: string; depends: number[] }): Promise<number> {
	const n = s.state.issue.number;
	const caps = [...new Set([...Object.values(s.plan.keptCapabilities).flat(), ...Object.values(s.plan.newCapabilities).flat()])];
	const own = { number: n, name: s.state.issue.title, depends: dependencyNumbers({ issue: s.state.issue, change: s.state.change }) };
	const base = initiativeBody(`Split of #${n} ${s.state.issue.title}`, caps, splitRequest(n, entry.number));
	const body = appendChange(appendChange(base, own), entry);
	return (await s.w.forge.createIssue({ title: `${s.state.issue.title}${SPLIT_SUFFIX}`, body, labels: [LABEL_INITIATIVE] })).number;
}

type Applied = { m: number; done: string[]; warning?: string; failure?: { error: string; remaining: string[] } };

/**
 * Steps 2 to 4 after the new issue `m` exists, in order. Any error stops the run and is returned with the
 * steps already written and those still to run, so the orphan issue is never left unreported.
 */
async function applyAfterCreate(s: Split, m: number): Promise<Applied> {
	const n = s.state.issue.number;
	const ids = s.plan.moved.map((u) => u.id).join(", ");
	const done = [`created #${m} ${s.into}`];
	let initiative: number | undefined;
	const steps: { label: string; run: () => Promise<void> }[] = [
		{ label: `append ${ids} to the ledger of #${m}`, run: async () => (await moveUnits(s, m), void done.push(`appended ${ids} to the ledger of #${m}`)) },
		{
			label: `remove ${ids} from #${n}`,
			run: async () => {
				await dropUnits(s, m);
				done.push(`dropped ${ids} from the ledger of #${n}`);
				const body = withAffectedSpecs(s.plan.keptBody, repoUrlOf(s.state.issue.url));
				if (body !== s.body) {
					const written = await s.w.forge.updateIssueBody(n, body, s.version);
					if (written.status === "conflict") throw new Error(`#${n} changed since the split was planned (${written.changed.join(", ")})`);
				}
				done.push(`wrote the Capabilities of #${n}`);
			},
		},
		{ label: `post the stale comment and reopen the plan gate of #${n}`, run: async () => (await reopenPlan(s, m), void done.push(`reopened the plan gate of #${n}`)) },
		{ label: `link #${m} in the initiative`, run: async () => { initiative = await linkInitiative(s, m, done); } },
	];
	for (const [k, step] of steps.entries()) {
		try {
			await step.run();
		} catch (error) {
			return { m, done, failure: { error: messageOf(error), remaining: steps.slice(k).map((x) => x.label) } };
		}
	}
	if (initiative !== undefined) {
		try {
			await refreshInitiativeNote(s.w.forge, initiative);
		} catch (error) {
			return { m, done, warning: messageOf(error) };
		}
	}
	return { m, done };
}

function failureText(s: Split, out: Applied & { failure: NonNullable<Applied["failure"]> }): string {
	return [
		`${TOOL} stopped: ${untrusted(out.failure.error)}.`,
		`Already written: ${out.done.join("; ")}.`,
		`Not done: ${out.failure.remaining.join("; ")}.`,
		`Rerun ${TOOL} with the same units and name to resume #${out.m} ${s.into}.`,
	].join(" ");
}

export async function runChangeSplit(p: ChangeSplitParams, ctx: ToolCtx): Promise<ToolResult<ChangeSplitDetails>> {
	const child = childRefusal(TOOL, ctx);
	if (child) return { ...child, details: {} };
	if (!isKebabName(p.into)) return refuse(`the new change name must be kebab-case (a-z, 0-9, single hyphens): got ${untrusted(String(p.into))}.`);
	const w = await prepareWrite();
	if (!w.ok) return toolResult(w.message, {}, true);
	const change = requireChange(w.session);
	if (!change.ok) return toolResult(change.message, {}, true);
	const { state } = change;
	if (state.issue.number !== p.issue) return refuse(`run it on the branch of #${p.issue}; the current change is #${state.issue.number}.`);
	const read = await w.forge.getIssue(p.issue);
	const legacy = legacyBodyRefusal(TOOL, read.body, p.issue);
	if (legacy) return toolResult(legacy, {}, true);
	const ids = [...new Set(Array.isArray(p.units) ? p.units.map(String) : [])];
	const existing = await destination(w, p.issue, p.into, ids);
	if (existing && "refused" in existing) return refuse(existing.refused);
	const targetLegacy = existing && legacyBodyRefusal(TOOL, existing.body, existing.number);
	if (targetLegacy) return toolResult(targetLegacy, {}, true);
	const { entries } = await w.ledger.read(p.issue);
	const current = readChange(read.body, entries, state.marked);
	if (existing) restoreSplitUnits(current, entries, existing.number);
	const plan = planSplit(current, state, ids);
	if ("refused" in plan) return refuse(plan.refused);
	const initiative = initiativeNumber(current);
	const s: Split = { w, state: { ...state, change: current }, plan, into: p.into, body: read.body, version: read.version, ...(initiative === undefined ? {} : { initiative }) };
	if (initiative === undefined && plan.dependsOnN) {
		try { await trackingFor(s, existing?.number); } catch (error) { return refuse(messageOf(error)); }
	}
	const m = existing?.number ?? await createChange(s);
	const out = await applyAfterCreate(s, m);
	await afterForgeWrite(w.session, p.issue);
	await afterStatusChange(w.session, p.issue);
	const details = { number: m };
	if (out.failure !== undefined) return toolResult(failureText(s, { ...out, failure: out.failure }), details, true);
	return toolResult(withStep(w.session, `Split ${plan.moved.map((u) => u.id).join(", ")} of #${p.issue} into #${out.m} ${p.into} (shape): ${out.done.join("; ")}. The plan gate of #${p.issue} must be approved again.${out.warning === undefined ? "" : ` Warning: ${untrusted(out.warning)}.`}`), details);
}

export function registerChangeSplit(pi: ExtensionAPI): void {
	registerLivespecTool(pi, {
		name: TOOL,
		label: "Split a livespec change",
		description:
			"Move pending units of the current change #N into a new change issue in shape, with their capabilities, Depends: #N when a moved unit depends on one that stays, and the initiative entry. Reopens #N's plan gate. Refuses for done, started, in-lane or parked units, a remaining unit depending on a moved one, a taken name or a pending plan gate request.",
		// Plain JSON-schema literal; cast avoids a typebox dependency. No outcome or choice parameter.
		parameters: {
			type: "object",
			properties: {
				issue: { type: "number", description: "the current change's issue number #N" },
				units: { type: "array", items: { type: "string" }, description: "unit ids (U<n>) to move" },
				into: { type: "string", description: "kebab-case name of the new change" },
			},
			required: ["issue", "units", "into"],
		} as never,
		execute: (_id, params, _signal, _update, ctx) => runChangeSplit(params as ChangeSplitParams, ctx as ToolCtx),
	});
}
