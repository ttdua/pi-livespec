import { describe, expect, test } from "vitest";
import type { LedgerEntry } from "../../src/ledger/entry.ts";
import type { Ledger } from "../../src/ledger/index.ts";
import { latestQuestions } from "../../src/ledger/records.ts";
import { appendNewQuestion } from "../../src/ledger/unit-entries.ts";

const entry = (seq: number, id: string, text: string, ref = `r${seq}`): LedgerEntry => ({ ref, kind: "question-open", id, seq, at: "t", data: { class: "blocking", text } }) as LedgerEntry;

/** A ledger whose merge puts another clone's Q1 before ours after our first append. */
function racing(theirs: LedgerEntry[] = [entry(0, "Q1", "other clone's question", "theirs")]): { ledger: Pick<Ledger, "append" | "read">; entries: LedgerEntry[] } {
	const entries: LedgerEntry[] = [];
	let merged = false;
	const ledger = {
		read: async () => ({ entries: [...entries], warnings: [] }),
		append: async (_n: number, input: { id: string; data: unknown }) => {
			const e = { ...entry(entries.length + 1, input.id, "", `own${entries.length}`), data: input.data } as LedgerEntry;
			entries.push(e);
			if (!merged) {
				merged = true;
				entries.unshift(...theirs);
			}
			return e;
		},
	};
	return { ledger: ledger as unknown as Pick<Ledger, "append" | "read">, entries };
}

describe("appendNewQuestion across clones", () => {
	test("an id another clone allocated first is kept by its holder and the question takes the next number", async () => {
		const { ledger, entries } = racing();
		const id = await appendNewQuestion(ledger, 1, { class: "blocking", text: "mine?" });
		expect(id).toBe("Q2");
		const latest = latestQuestions(entries);
		expect(latest.get("Q1")?.text).toBe("other clone's question");
		expect(latest.get("Q2")?.text).toBe("mine?");
	});

	test("the loser restores the latest class of the holder's question, not its first", async () => {
		const reclassified = { ...entry(1, "Q1", "other clone's question", "theirs2"), data: { class: "non-blocking", text: "other clone's question" } } as LedgerEntry;
		const { ledger, entries } = racing([entry(0, "Q1", "other clone's question", "theirs"), reclassified]);
		const id = await appendNewQuestion(ledger, 1, { class: "blocking", text: "mine?" });
		expect(id).toBe("Q2");
		expect(latestQuestions(entries).get("Q1")).toEqual({ class: "non-blocking", text: "other clone's question" });
	});
});
