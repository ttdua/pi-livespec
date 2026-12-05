import { describe, expect, test } from "vitest";
import type { LedgerEntry } from "../../src/ledger/entry.ts";
import type { Ledger } from "../../src/ledger/index.ts";
import { latestQuestions } from "../../src/ledger/records.ts";
import { appendNewQuestion } from "../../src/ledger/unit-entries.ts";

const entry = (seq: number, id: string, text: string, ref = `r${seq}`): LedgerEntry => ({ ref, kind: "question-open", id, seq, at: "t", data: { class: "blocking", text } }) as LedgerEntry;

/** A ledger whose merge puts another clone's Q1 before ours after our first append. */
function racing(): { ledger: Pick<Ledger, "append" | "read">; entries: LedgerEntry[] } {
	const entries: LedgerEntry[] = [];
	let merged = false;
	const ledger = {
		read: async () => ({ entries: [...entries], warnings: [] }),
		append: async (_n: number, input: { id: string; data: unknown }) => {
			const e = entry(entries.length + 1, input.id, (input.data as { text: string }).text, `own${entries.length}`);
			entries.push(e);
			if (!merged) {
				merged = true;
				entries.unshift(entry(0, "Q1", "other clone's question", "theirs"));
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
});
