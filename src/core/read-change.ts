// The one reader of a change's units and questions (design D1, D5): the body's header and sections from
// `parseChange`, units and questions from the ledger. A legacy body with no unit or question entries in the
// ledger keeps its own blocks, so an unmigrated change can still be read and migrated.

import type { MarkedComment } from "../forge/markers.ts";
import type { LedgerEntry } from "../ledger/entry.ts";
import { latestQuestions, unitDoneState, type UnitPlanData } from "../ledger/records.ts";
import { type Change, parseChange, type Question, type Unit } from "./change.ts";
import { isLegacyBody } from "./legacy-body.ts";
import { unitFromBlock } from "./unit-parse.ts";

const QUESTION_RESULT = "question";

const idNumber = (id: string): number => Number(id.replace(/^\D+/, ""));
const byId = <T extends { id: string }>(a: T, b: T): number => idNumber(a.id) - idNumber(b.id);

/**
 * The change of `body` with units and questions from `entries` (the ledger of the change, in read order).
 * `records` are the own marked records: a question is answered when an own `question` result with a
 * non-empty answer names it (`<Q>.<request>`); without them every ledger question reads as open.
 * A legacy body keeps its own blocks and lines; the ledger entries win per id (a half-migrated change),
 * a `dropped` unit-plan removes the unit. A new body reads the ledger only.
 */
export function readChange(body: string, entries: LedgerEntry[], records: MarkedComment[] = []): Change {
	const change = parseChange(body);
	const legacy = isLegacyBody(body);
	return {
		...change,
		units: ledgerUnits(entries, legacy ? change.units : []),
		questions: ledgerQuestions(entries, records, legacy ? change.questions : []),
	};
}

/** The latest `unit-plan` entry data per id, dropped ones included. */
function latestPlanEntries(entries: LedgerEntry[]): Map<string, UnitPlanData> {
	const out = new Map<string, UnitPlanData>();
	for (const e of entries) if (e.kind === "unit-plan") out.set(e.id, e.data as UnitPlanData);
	return out;
}

function ledgerUnits(entries: LedgerEntry[], bodyUnits: Unit[]): Unit[] {
	const done = unitDoneState(entries);
	const plans = latestPlanEntries(entries);
	const units = new Map(bodyUnits.map((u) => [u.id, u] as const));
	for (const [id, plan] of plans) {
		if (plan.dropped === true) {
			units.delete(id);
			continue;
		}
		const unit = unitFromBlock(id, plan.title, plan.block);
		unit.done = units.get(id)?.done ?? false;
		unit.block = [`### ${id} — ${plan.title}`, ...plan.block];
		units.set(id, unit);
	}
	for (const [id, unit] of units) if (done.has(id)) unit.done = done.get(id) as boolean;
	return [...units.values()].sort(byId);
}

/** The latest non-empty answer per question id from own `question` results. */
function answers(records: MarkedComment[]): Map<string, string> {
	const out = new Map<string, string>();
	for (const m of records) {
		if (m.kind !== QUESTION_RESULT) continue;
		const answer = (m.data as { answer?: unknown } | null)?.answer;
		const id = m.id.split(".")[0] as string;
		if (typeof answer === "string" && answer.trim() !== "") out.set(id, answer);
	}
	return out;
}

function ledgerQuestions(entries: LedgerEntry[], records: MarkedComment[], bodyQuestions: Question[]): Question[] {
	const answered = answers(records);
	const questions = new Map(bodyQuestions.map((q) => [q.id, q] as const));
	for (const [id, q] of latestQuestions(entries)) {
		const own = questions.get(id);
		const answer = answered.get(id) ?? own?.answer;
		questions.set(id, { id, kind: q.class, text: q.text, checked: answer !== undefined || own?.checked === true, line: own?.line ?? -1, ...(answer === undefined ? {} : { answer }) });
	}
	for (const [id, q] of questions) {
		const answer = answered.get(id);
		if (answer !== undefined && !q.checked) questions.set(id, { ...q, checked: true, answer });
	}
	return [...questions.values()].sort(byId);
}

/** The unit's lines, heading first: its ledger block, else its lines in the body. */
export function unitLines(change: Change, unit: Unit): string[] {
	return unit.block ?? change.lines.slice(unit.startLine, unit.endLine + 1).map((l) => l.text);
}

/** Every unit's lines, blank-line separated: what the `## Units` section held. */
export function unitsText(change: Change): string {
	return change.units.map((u) => unitLines(change, u).join("\n")).join("\n\n");
}
