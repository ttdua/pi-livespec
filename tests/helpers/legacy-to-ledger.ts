// Turns a test body written in the old format (`## Units`, `## Questions`) into the new format: the body without
// those sections and the ledger entries (and own `question` results) that now hold its units and questions.

import { parseChange } from "../../src/core/change.ts";
import { readChange } from "../../src/core/read-change.ts";
import { isLegacyBody } from "../../src/core/legacy-body.ts";
import { joinLines, splitLines } from "../../src/core/lines.ts";
import { defaultGitExec, type GitExec } from "../../src/engine/git-exec.ts";
import { writeMarked } from "../../src/forge/markers.ts";
import type { AppendInput } from "../../src/ledger/entry.ts";
import { appendEntry } from "../../src/ledger/store.ts";
import { BOT_LOGIN } from "../forge/world.ts";

export type Converted = { body: string; entries: AppendInput[]; answers: { id: string; answer: string; cls: string }[] };

const LEGACY = new Set(["## Units", "## Questions"]);

/** `body` without its `## Units` and `## Questions` sections, `## Proposal` read as `## What changes`. */
export function withoutLegacySections(body: string): string {
	const lines = splitLines(body);
	const out = [];
	let skip = false;
	for (const l of lines) {
		if (l.text.startsWith("## ")) skip = LEGACY.has(l.text.trimEnd());
		if (!skip) out.push(l.text === "## Proposal" ? { ...l, text: "## What changes" } : l);
	}
	return joinLines(out);
}

/** The new-format body and the entries of a legacy `body`; a body in the new format comes back unchanged with none. */
export function legacyToLedger(body: string): Converted {
	if (!isLegacyBody(body)) return { body, entries: [], answers: [] };
	const c = parseChange(body);
	const entries: AppendInput[] = [];
	for (const u of c.units) {
		const block = (u.block ?? []).slice(1);
		entries.push({ kind: "unit-plan", id: u.id, data: { unit: u.id, title: u.title, block } });
		if (u.done) entries.push({ kind: "unit-done", id: u.id, data: { unit: u.id, done: true } });
	}
	const answers: Converted["answers"] = [];
	for (const q of c.questions) {
		entries.push({ kind: "question-open", id: q.id, data: { class: q.kind, text: q.text } });
		// A ticked line without an answer text reads as answered: the result comment needs a non-empty answer.
		if (q.checked) answers.push({ id: q.id, answer: q.answer ?? "answered", cls: q.kind });
	}
	return { body: withoutLegacySections(body), entries, answers };
}

/** Appends the converted entries to the local ledger of `n` (no fetch, no sync). */
export async function seedLedger(exec: GitExec, root: string, n: number, entries: AppendInput[]): Promise<void> {
	for (const e of entries) await appendEntry(exec, root, n, e);
}

/** An own `question` result comment body answering `id`, as completion writes it. */
export function questionResult(id: string, answer: string, cls: string): string {
	const request = `question-${id}.seed`;
	return writeMarked("question", `${id}.${request}`, { request, class: cls, answer, by: "alice", at: "2026-11-15T10:00:00.000Z", adapter: "forge" });
}

export const SEED_LOGIN = BOT_LOGIN;

/** What `seedChange` needs: the memory world and the repository whose ledger holds the change. */
type SeedHost = { root: string; world: { seedIssue(issue: { title?: string; body?: string; labels?: string[] }): Promise<number>; postComment(n: number, login: string, body: string): Promise<unknown> } };

/**
 * Seeds an issue like `world.seedIssue`; a change body given in the old format is seeded as the new body, with its units
 * and questions appended to the change's local ledger and its answered questions as own `question` results.
 */
export async function seedChange(h: SeedHost, issue: { title?: string; body?: string; labels?: string[] }): Promise<number> {
	const converted = legacyToLedger(issue.body ?? "");
	const n = await h.world.seedIssue({ ...issue, ...(issue.body === undefined ? {} : { body: converted.body }) });
	await seedLedger(defaultGitExec, h.root, n, converted.entries);
	for (const a of converted.answers) await h.world.postComment(n, BOT_LOGIN, questionResult(a.id, a.answer, a.cls));
	return n;
}

/** What `ledgerChange` needs: the world and the session ledger of a harness. */
type ReadHost = { world: { bodyOf(n: number): Promise<string> }; session: { ledger: { read(n: number): Promise<{ entries: import("../../src/ledger/entry.ts").LedgerEntry[] }> } } };

/** Change `n` read from its body and its local ledger, as the snapshot reads it (answers are not read). */
export async function ledgerChange(h: ReadHost, n: number) {
	return readChange(await h.world.bodyOf(n), (await h.session.ledger.read(n)).entries);
}

const SEED_KINDS = new Set(["unit-plan", "unit-done", "question-open"]);

/** Whether `m` is a record the seed wrote: a unit or question ledger entry, or the `question` result of a seeded answer. */
export const isSeedRecord = (m: { kind: string; id: string }): boolean => SEED_KINDS.has(m.kind) || (m.kind === "question" && m.id.endsWith(".seed"));
