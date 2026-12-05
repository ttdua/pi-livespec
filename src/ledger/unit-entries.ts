// Appends of the unit and question kinds (design D2): `unit-plan`, `unit-done` and `question-open`. Each append is
// conditional through `refuseIf`, so a rerun or two racing writers append an entry once.

import type { AppendInput, LedgerEntry } from "./entry.ts";
import { LedgerError } from "./entry.ts";
import type { Ledger } from "./index.ts";
import type { QuestionOpenData, UnitPlanData } from "./records.ts";

type Anchor = { after?: string };

const anchored = (o: Anchor): Anchor => (o.after === undefined ? {} : { after: o.after });

function latestOf<T>(entries: LedgerEntry[], kind: LedgerEntry["kind"], id: string): T | undefined {
	let out: T | undefined;
	for (const e of entries) if (e.kind === kind && e.id === id) out = e.data as T;
	return out;
}

/** The latest `unit-plan` of `unit`, a tombstone included (`dropped: true`); undefined when the ledger holds none. */
function latestPlanOf(entries: LedgerEntry[], unit: string): UnitPlanData | undefined {
	return latestOf<UnitPlanData>(entries, "unit-plan", unit);
}

const sameLines = (a: string[], b: string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);

/** Whether `data` equals the latest `unit-plan` of its unit: same title, block, dropped state, classification and `amends`. */
export function samePlan(latest: UnitPlanData | undefined, data: UnitPlanData): boolean {
	if (latest === undefined) return false;
	return (
		latest.title === data.title &&
		sameLines(latest.block, data.block) &&
		(latest.dropped === true) === (data.dropped === true) &&
		latest.difficulty === data.difficulty &&
		JSON.stringify(latest.tags ?? null) === JSON.stringify(data.tags ?? null) &&
		latest.amends === data.amends &&
		latest.splitInto === data.splitInto
	);
}

/** True when the append was refused by its condition. */
const isRefused = (error: unknown): boolean => error instanceof LedgerError && error.code === "refused";

async function appendUnless(ledger: Pick<Ledger, "append">, n: number, input: AppendInput): Promise<boolean> {
	try {
		await ledger.append(n, input);
		return true;
	} catch (error) {
		if (isRefused(error)) return false;
		throw error;
	}
}

/** Appends `data` as a `unit-plan` entry unless the latest entry of the unit already equals it; true when appended. */
export function appendUnitPlan(ledger: Pick<Ledger, "append">, n: number, data: UnitPlanData, o: Anchor = {}): Promise<boolean> {
	const refuseIf = (entries: LedgerEntry[]): boolean => samePlan(latestOf<UnitPlanData>(entries, "unit-plan", data.unit), data);
	return appendUnless(ledger, n, { kind: "unit-plan", id: data.unit, data, refuseIf, ...anchored(o) });
}

/**
 * Appends a `unit-done` entry unless the ledger already gives `unit` that state (`undone` on a unit that `fallback`
 * reads as not done is skipped too). `fallback` is the done state a legacy body gives a unit with no entry. `stale`,
 * checked over the entries at append time, refuses the append when the unit's current plan is no longer the one the
 * caller verified (dropped or changed since); `onStale` is told when that was the reason.
 */
export function appendUnitDone(ledger: Pick<Ledger, "append">, n: number, unit: string, done: boolean, o: Anchor & { fallback?: boolean; stale?: (plan: UnitPlanData | undefined) => boolean; onStale?: () => void } = {}): Promise<boolean> {
	const refuseIf = (entries: LedgerEntry[]): boolean => {
		if (o.stale?.(latestPlanOf(entries, unit))) {
			o.onStale?.();
			return true;
		}
		return (latestOf<{ done: boolean }>(entries, "unit-done", unit)?.done ?? o.fallback ?? false) === done;
	};
	return appendUnless(ledger, n, { kind: "unit-done", id: unit, data: { unit, done }, refuseIf, ...anchored(o) });
}

const QUESTION_ID = /^Q(\d+)$/;

/** One past the highest `Q<n>` the ledger names. */
export function nextQuestionId(entries: LedgerEntry[]): string {
	const numbers = entries.filter((e) => e.kind === "question-open").map((e) => Number(QUESTION_ID.exec(e.id)?.[1] ?? 0));
	return `Q${Math.max(0, ...numbers) + 1}`;
}

const NEW_QUESTION_TRIES = 3;

/**
 * The entry that holds question id `id`: the first `question-open` of it. A later entry with the same id, another text
 * and another ref is a clone's concurrent allocation of the same number, not a class update (a class update keeps the text).
 */
function holderOf(entries: LedgerEntry[], id: string): LedgerEntry | undefined {
	return entries.find((e) => e.kind === "question-open" && e.id === id);
}

/**
 * Appends a new question with the next free id. A writer that took the id first makes it retry with the next one, and
 * after the append the ledger is re-read: when another clone's entry already held the id with a different text (two
 * clones allocated the same number before syncing), the id is restored to the holder's data and the question is
 * appended again under the next free number. This narrows, and does not remove, the window of two clones racing.
 */
export async function appendNewQuestion(ledger: Pick<Ledger, "append" | "read">, n: number, data: QuestionOpenData, o: Anchor = {}): Promise<string> {
	for (let i = 0; i < NEW_QUESTION_TRIES; i++) {
		const id = nextQuestionId((await ledger.read(n)).entries);
		const refuseIf = (entries: LedgerEntry[]): boolean => entries.some((e) => e.kind === "question-open" && e.id === id);
		if (!(await appendUnless(ledger, n, { kind: "question-open", id, data, refuseIf, ...anchored(o) }))) continue;
		const entries = (await ledger.read(n)).entries;
		const first = holderOf(entries, id)?.data as QuestionOpenData | undefined;
		if (first === undefined || first.text === data.text) return id;
		// The holder's latest entry of that text: the other clone may have changed the class since.
		const held = entries.filter((e) => e.kind === "question-open" && e.id === id && (e.data as QuestionOpenData).text === first.text).at(-1)?.data as QuestionOpenData;
		await ledger.append(n, { kind: "question-open", id, data: held, ...anchored(o) });
	}
	throw new Error(`another writer kept taking the next question id of #${n}; call it again`);
}

/** Appends a `question-open` entry for an existing question unless its latest entry already equals `data`; true when appended. */
export function appendQuestionClass(ledger: Pick<Ledger, "append">, n: number, id: string, data: QuestionOpenData, o: Anchor = {}): Promise<boolean> {
	const refuseIf = (entries: LedgerEntry[]): boolean => {
		const latest = latestOf<QuestionOpenData>(entries, "question-open", id);
		return latest !== undefined && latest.class === data.class && latest.text === data.text;
	};
	return appendUnless(ledger, n, { kind: "question-open", id, data, refuseIf, ...anchored(o) });
}
