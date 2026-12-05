// End to end: a legacy change (comments, a locked plan gate, ticked U1, answered Q1) migrated by the command keeps its
// digests, freezes nothing and still resolves a rebuttal through `from`. Fixtures are built directly, not by writers.

import { describe, expect, test } from "vitest";
import { loadPack } from "../../src/engine/pack-load.ts";
import { nextStep } from "../../src/engine/next-step.ts";
import { stateFor } from "../helpers/change-state.ts";
import { runMigrateComments } from "../../src/commands/migrate-comments.ts";
import { parseChange } from "../../src/core/change.ts";
import { unitDigest } from "../../src/core/digest.ts";
import { readChange } from "../../src/core/read-change.ts";
import { deriveLocks } from "../../src/engine/locks.ts";
import { canonicalRef } from "../../src/ledger/alias.ts";
import { readOwnRecords } from "../../src/ledger/records.ts";
import { legacyChange, LEGACY_BODY, oldComment, post } from "../helpers/migrate-comments.ts";
import { writeMarked } from "../../src/forge/markers.ts";

describe("migrate-comments end to end", () => {
	test("digests equal the locked digests, nothing is frozen, a rebuttal resolves through from", async () => {
		const l = await legacyChange();
		const locked = Object.fromEntries(parseChange(LEGACY_BODY).units.map((u) => [u.id, unitDigest(u)]));
		const [summary] = await post(l, [
			oldComment("finding-summary", "review.1", { role: "reviewer", findings: [] }),
			writeMarked("gate", "plan.gate-plan.1", { request: "gate-plan.1", phase: "plan", outcome: "approved", notes: "", by: "alice", at: "2026-11-15T10:00:00Z", adapter: "forge", head_sha: "f", waivers: [], locked }),
			writeMarked("question", "Q2.question-Q2.1", { request: "question-Q2.1", class: "non-blocking", answer: "yes" }),
		]);

		const before = await readOwnRecords(l.forge, l.ledger, l.n);
		expect(deriveLocks(readChange(LEGACY_BODY, before.entries, before.records), before.records).frozen).toEqual([]);

		await runMigrateComments(l.n, { forge: l.forge, ledger: l.ledger, writable: true });

		const issue = await l.forge.getIssue(l.n);
		const own = await readOwnRecords(l.forge, l.ledger, l.n);
		const change = readChange(issue.body, own.entries, own.records);
		expect(Object.fromEntries(change.units.map((u) => [u.id, unitDigest(u)]))).toEqual(locked);
		const locks = deriveLocks(change, own.records);
		expect(locks.locked).toEqual(locked);
		expect(locks.frozen).toEqual([]);
		expect(change.units.find((u) => u.id === "U1")!.done).toBe(true);
		expect(change.questions.map((q) => [q.id, q.checked])).toEqual([["Q1", false], ["Q2", true]]);
		const migrated = own.entries.find((e) => e.kind === "finding-summary");
		expect(migrated?.from).toBe(summary);
		await l.ledger.append(l.n, { kind: "finding-summary", id: "rebuttal.1", data: { rebuts: summary, items: [] } });
		const after = await readOwnRecords(l.forge, l.ledger, l.n);
		const rebuttal = after.records.find((m) => (m.data as { rebuts?: string }).rebuts === summary)!;
		expect(canonicalRef(after.records, (rebuttal.data as { rebuts: string }).rebuts)).toBe(migrated!.ref);
	});

	test("the card's next step is unchanged: an open blocking question, the same step and the same frozen set", async () => {
		const loaded = await loadPack("/nowhere", { readFile: async () => undefined });
		if (!loaded.ok) throw new Error("default pack must load");
		const l = await legacyChange();
		await post(l, [oldComment("decision", "d1", { choice: "A" })]);
		// The step of the change as the snapshot reads it, with rule 9a (legacy body) left out so only the derived facts compare.
		const stepOf = async (body: string) => {
			const own = await readOwnRecords(l.forge, l.ledger, l.n);
			const change = readChange(body, own.entries, own.records);
			const lock = deriveLocks(change, own.records);
			const state = stateFor("build", { change, marked: own.records, lock }, body);
			delete (state as { pr?: unknown }).pr;
			return { step: nextStep(loaded.pack, { ...state, legacyBody: false }), frozen: lock.frozen };
		};
		const before = await stepOf(LEGACY_BODY);
		expect(before.step.blockingQuestions.map((q) => q.id)).toEqual(["Q1"]);

		await runMigrateComments(l.n, { forge: l.forge, ledger: l.ledger, writable: true });
		const after = await stepOf((await l.forge.getIssue(l.n)).body);

		expect(after.step.next).toBe(before.step.next);
		expect(after.step.blockingQuestions.map((q) => q.id)).toEqual(["Q1"]);
		expect(after.step.activeUnits).toEqual(before.step.activeUnits);
		expect(after.frozen).toEqual(before.frozen);
	});
});
