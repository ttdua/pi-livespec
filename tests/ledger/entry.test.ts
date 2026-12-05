import { describe, expect, it } from "vitest";
import { type LedgerEntry, entryVersion, fileFor, newRef, parseFile } from "../../src/ledger/entry.ts";

const entry: LedgerEntry = {
	ref: "progress.U1~0123abcd",
	kind: "decision",
	id: "progress.U1",
	seq: 1,
	at: "2026-11-27T10:00:00.000Z",
	data: { point: "progress", subject: "U1", nested: { b: 2, a: 1 } },
};

describe("newRef", () => {
	it("appends eight lowercase hex characters to the id", () => {
		expect(newRef("progress.U1")).toMatch(/^progress\.U1~[0-9a-f]{8}$/);
	});

	it("never repeats for the same id", () => {
		expect(newRef("progress.U1")).not.toBe(newRef("progress.U1"));
	});
});

describe("entryVersion", () => {
	it("ignores seq", () => {
		expect(entryVersion({ ...entry, seq: 7 })).toBe(entryVersion(entry));
	});

	it("ignores data key order", () => {
		const reordered = { ...entry, data: { nested: { a: 1, b: 2 }, subject: "U1", point: "progress" } };
		expect(entryVersion(reordered)).toBe(entryVersion(entry));
	});

	it("changes when data changes", () => {
		expect(entryVersion({ ...entry, data: { point: "progress", subject: "U2" } })).not.toBe(entryVersion(entry));
	});

	it("is a sha256 hex digest", () => {
		expect(entryVersion(entry)).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("fileFor", () => {
	it("puts unit records in the unit file", () => {
		expect(fileFor("receipt", { unit: "U2" })).toBe("units/U2.yaml");
		expect(fileFor("unit-start", { unit: "U2" })).toBe("units/U2.yaml");
	});

	it("puts counters in change.yaml", () => {
		expect(fileFor("counter", {})).toBe("change.yaml");
	});

	it("puts JSONL kinds in their files", () => {
		expect(fileFor("finding-summary", {})).toBe("findings.jsonl");
		expect(fileFor("decision", {})).toBe("decisions.jsonl");
		expect(fileFor("dispatch", {})).toBe("dispatch.jsonl");
	});

	it("refuses a unit record without a safe unit name", () => {
		expect(() => fileFor("receipt", {})).toThrow();
		expect(() => fileFor("receipt", { unit: "../x" })).toThrow();
	});
});

describe("gate kinds", () => {
	it("live in gates.jsonl", () => {
		for (const k of ["gate-request", "gate-answer", "gate-result"] as const) expect(fileFor(k, {})).toBe("gates.jsonl");
	});
});

describe("unit and question kinds", () => {
	it("files them", () => {
		expect(fileFor("unit-plan", { unit: "U2" })).toBe("units/U2.yaml");
		expect(fileFor("unit-done", { unit: "U2" })).toBe("units/U2.yaml");
		expect(fileFor("question-open", {})).toBe("questions.jsonl");
	});

	const e = (kind: string, id: string, data: unknown) => ({ ref: `${id}~0123abcd`, kind, id, seq: 1, at: "t", data });
	const read = (path: string, entry: unknown) => parseFile(path, `${JSON.stringify(entry)}\n`).entries;

	it("refuses an entry of a wrong shape", () => {
		const bad = [
			e("unit-plan", "U1", { unit: "U1", title: "t", block: "x" }),
			e("unit-plan", "U1", { unit: "U1", block: [] }),
			e("unit-done", "U1", { unit: "U1", done: "yes" }),
			e("question-open", "Q1", { class: "maybe", text: "t" }),
			e("question-open", "Q1", { class: "blocking" }),
			e("unit-plan", "U1", { unit: "U2", title: "t", block: [] }),
			e("unit-done", "U1", { unit: "U2", done: true }),
		];
		for (const b of bad) {
			const path = b.kind === "question-open" ? "questions.jsonl" : `units/${(b.data as { unit: string }).unit}.yaml`;
			const r = parseFile(path, path.endsWith(".jsonl") ? JSON.stringify(b) : JSON.stringify([b]));
			expect(r.entries).toEqual([]);
			expect(r.warnings.join("\n")).toContain("skipped entry");
		}
	});

	it("accepts a well-formed entry", () => {
		const good = e("question-open", "Q1", { class: "blocking", text: "t" });
		expect(read("questions.jsonl", good)).toHaveLength(1);
		const plan = e("unit-plan", "U1", { unit: "U1", title: "t", block: ["Covers: a"], tags: ["x"] });
		expect(parseFile("units/U1.yaml", JSON.stringify([plan])).entries).toHaveLength(1);
	});
});
