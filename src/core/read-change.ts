// The one reader of a change's units and questions (design D1, D5): the body's header and sections from
// `parseChange`, units and questions from the ledger. A legacy body with no unit or question entries in the
// ledger keeps its own blocks, so an unmigrated change can still be read and migrated.

import type { MarkedComment } from "../forge/markers.ts";
import type { LedgerEntry } from "../ledger/entry.ts";
import { latestQuestions, latestUnitPlans, unitDoneState } from "../ledger/records.ts";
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
 */
export function readChange(body: string, entries: LedgerEntry[], records: MarkedComment[] = []): Change {
	const change = parseChange(body);
	const fromLedger = entries.some((e) => e.kind === "unit-plan" || e.kind === "question-open");
	if (!fromLedger && isLegacyBody(body)) return change;
	return { ...change, units: ledgerUnits(entries), questions: ledgerQuestions(entries, records) };
}

function ledgerUnits(entries: LedgerEntry[]): Unit[] {
	const done = unitDoneState(entries);
	return [...latestUnitPlans(entries)]
		.map(([id, plan]) => {
			const unit = unitFromBlock(id, plan.title, plan.block);
			unit.done = done.get(id) ?? false;
			unit.block = [`### ${id} — ${plan.title}`, ...plan.block];
			return unit;
		})
		.sort(byId);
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

function ledgerQuestions(entries: LedgerEntry[], records: MarkedComment[]): Question[] {
	const answered = answers(records);
	return [...latestQuestions(entries)]
		.map(([id, q]): Question => {
			const answer = answered.get(id);
			return { id, kind: q.class, text: q.text, checked: answer !== undefined, line: -1, ...(answer === undefined ? {} : { answer }) };
		})
		.sort(byId);
}

/** The unit's lines, heading first: its ledger block, else its lines in the body. */
export function unitLines(change: Change, unit: Unit): string[] {
	return unit.block ?? change.lines.slice(unit.startLine, unit.endLine + 1).map((l) => l.text);
}

/** Every unit's lines, blank-line separated: what the `## Units` section held. */
export function unitsText(change: Change): string {
	return change.units.map((u) => unitLines(change, u).join("\n")).join("\n\n");
}
