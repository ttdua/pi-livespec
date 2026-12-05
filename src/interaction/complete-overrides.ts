// Human overrides of a unit's Difficulty or Tags at an approved plan or amendment gate (decision-seam "Human
// override of classification"): a `unit-plan` entry with the new value in its block and `amends` naming the
// approved request, plus a `decision` record with `source: human` and `overridden_by`. Both steps are idempotent.

import type { Unit } from "../core/change.ts";
import { unitDigest } from "../core/digest.ts";
import { decisionComment, type DecisionRecord, latestDecisions } from "../decide/records.ts";
import { lastForgeRef } from "../ledger/merge.ts";
import type { UnitPlanData } from "../ledger/records.ts";
import { appendUnitPlan } from "../ledger/unit-entries.ts";
import type { Answered, Override } from "./approver.ts";
import { appendRecord, currentChange, type Run } from "./complete-effects.ts";

type Field = { point: "difficulty" | "tags"; field: "Difficulty" | "Tags"; value: unknown; text: string };

function fieldsOf(o: Override): Field[] {
	const fields: Field[] = [];
	if (o.difficulty !== undefined) fields.push({ point: "difficulty", field: "Difficulty", value: o.difficulty, text: o.difficulty });
	if (o.tags !== undefined) fields.push({ point: "tags", field: "Tags", value: o.tags, text: `[${o.tags.join(", ")}]` });
	return fields;
}

/**
 * The value before the override: the outcome of the latest record for the unit, else the unit's value.
 * Only called before this request's own record exists, so a retry never reads its own outcome.
 */
function previous(run: Run, f: Field, u: Unit): unknown {
	const latest = latestDecisions(run.marked).get(`${f.point}.${u.id}`);
	if (latest) return latest.outcome;
	return f.point === "tags" ? u.tags : u.difficulty;
}

/**
 * Whether this answer's override record exists. Effect records carry no `request`: a `decision` with
 * `request` completes a request (`readRequests`), and only the result record may do that.
 */
function hasOverride(run: Run, id: string, answer: Answered): boolean {
	return run.marked.some((m) => {
		const by = (m.data as Partial<DecisionRecord> | null)?.overridden_by;
		return m.kind === "decision" && m.id === id && by?.by === answer.by && by.at === answer.at;
	});
}

/** The unit's `unit-plan` data with `field` set to `text` in its block (and repeated for readers), naming `request`. */
export function overriddenPlan(u: Unit, f: Field, request: string): UnitPlanData {
	const block = (u.block ?? []).slice(1).map((l) => (l.startsWith(`${f.field}:`) ? `${f.field}: ${f.text}` : l));
	if (!block.some((l) => l.startsWith(`${f.field}:`))) throw new Error(`unit ${u.id} has no ${f.field} line`);
	const difficulty = f.point === "difficulty" ? String(f.value) : u.difficulty;
	const tags = f.point === "tags" ? (f.value as string[]) : u.tags;
	return { unit: u.id, title: u.title, ...(difficulty === undefined ? {} : { difficulty }), ...(tags === undefined ? {} : { tags }), block, amends: request };
}

async function recordOverride(run: Run, f: Field, u: Unit, answer: Answered, from: unknown): Promise<void> {
	const record: DecisionRecord = {
		point: f.point,
		subject: u.id,
		source: "human",
		outcome: f.value,
		reason: `set by ${answer.by} at the gate`,
		overridden_by: { by: answer.by, at: answer.at, from },
		digest: unitDigest(u),
	};
	await appendRecord(run, decisionComment(record));
}

/** Applies every override of the approved `request`'s `answer` to units of the plan. */
export async function applyOverrides(run: Run, answer: Answered, request: string): Promise<void> {
	for (const o of answer.overrides ?? []) {
		for (const f of fieldsOf(o)) {
			const u = (await currentChange(run)).units.find((x) => x.id === o.unit);
			if (u === undefined) continue;
			if (hasOverride(run, `${f.point}.${o.unit}`, answer)) continue;
			const from = previous(run, f, u);
			const after = lastForgeRef(run.marked);
			await appendUnitPlan(run.ctx.ledger, run.ctx.issue, overriddenPlan(u, f, request), after === undefined ? {} : { after });
			await recordOverride(run, f, u, answer, from);
		}
	}
}
