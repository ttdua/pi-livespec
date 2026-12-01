// The LS-02 fixture change in the new format: a body without `## Units`/`## Questions`, and the ledger entries
// that hold its units and questions (copied from the legacy fixture, so digests match).

import { parseChange } from "../../src/core/change.ts";
import { readChange } from "../../src/core/read-change.ts";
import type { LedgerKind } from "../../src/core/record-kinds.ts";
import type { MarkedComment } from "../../src/forge/markers.ts";
import type { LedgerEntry } from "../../src/ledger/entry.ts";
import { FIXTURE_BODY } from "./change-state.ts";

/** The fixture body with `## Proposal` as `## What changes` and no `## Questions` or `## Units` section. */
export const NEW_BODY = FIXTURE_BODY.replace("## Proposal", "## What changes").replace(/## Questions\n[\s\S]*?(?=## Durable docs)/, "");

let seq = 0;

export function entry(kind: LedgerKind, id: string, data: unknown): LedgerEntry {
	seq += 1;
	return { ref: `${id}~${seq.toString(16).padStart(8, "0")}`, kind, id, seq, at: `2026-11-20T10:00:${String(seq % 60).padStart(2, "0")}Z`, data };
}

/** The `block` of fixture unit `id`: its lines after the heading and before the status line. */
export function fixtureBlock(id: string): { title: string; block: string[] } {
	const c = parseChange(FIXTURE_BODY);
	const u = c.units.find((x) => x.id === id)!;
	return { title: u.title, block: c.lines.slice(u.startLine + 1, u.statusLine).map((l) => l.text) };
}

export const unitPlan = (id: string, extra: object = {}): LedgerEntry => entry("unit-plan", id, { unit: id, ...fixtureBlock(id), ...extra });
export const unitDone = (id: string, done: boolean): LedgerEntry => entry("unit-done", id, { unit: id, done });
export const questionOpen = (id: string, cls: "blocking" | "non-blocking", text: string): LedgerEntry => entry("question-open", id, { class: cls, text });

/** The fixture's units and questions as ledger entries: U1 done, U3 pending, Q1 blocking, Q2 non-blocking. */
export const FIXTURE_ENTRIES: LedgerEntry[] = [
	unitPlan("U1"),
	unitPlan("U3"),
	unitDone("U1", true),
	questionOpen("Q1", "blocking", "Which header carries the client IP behind the proxy?"),
	questionOpen("Q2", "non-blocking", "Should the window be configurable?"),
];

/** An own `question` result comment answering `id`. */
export const questionAnswer = (id: string, answer: string): MarkedComment => ({ ref: `qa-${id}`, source: "forge", kind: "question", id: `${id}.question-${id}.1`, author: "bot", data: { request: `question-${id}.1`, class: "non-blocking", answer } });

/** The fixture change read from the new body and the ledger, with Q2 answered `yes`. */
export const ledgerFixtureChange = () => readChange(NEW_BODY, FIXTURE_ENTRIES, [questionAnswer("Q2", "yes")]);
