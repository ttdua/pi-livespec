import { describe, expect, test } from "vitest";
import { parseChange } from "../../src/core/change.ts";
import { unitDigest } from "../../src/core/digest.ts";
import { isLegacyBody } from "../../src/core/legacy-body.ts";
import { readChange, unitLines, unitsText } from "../../src/core/read-change.ts";
import { FIXTURE_BODY } from "../helpers/change-state.ts";
import { entry, FIXTURE_ENTRIES, ledgerFixtureChange, NEW_BODY, questionAnswer, questionOpen, unitDone, unitPlan } from "../helpers/ledger-change.ts";

describe("readChange", () => {
	test("a new body reads units from the latest unit-plan and done state from unit-done", () => {
		const c = ledgerFixtureChange();
		expect(c.units.map((u) => [u.id, u.title, u.done])).toEqual([
			["U1", "Request context", true],
			["U3", "Rate limit per IP", false],
		]);
		expect(c.units[1]!.depends).toEqual(["U1"]);
		expect(c.units[0]!.depends).toEqual([]);
		expect(c.units[1]!.doneMeans).toEqual([{ label: "cap", text: "the 101st request within 60 s from one IP gets 429" }]);
	});

	test("ledger units keep the digests of the body they were copied from", () => {
		const legacy = parseChange(FIXTURE_BODY);
		const c = ledgerFixtureChange();
		expect(c.units.map(unitDigest)).toEqual(legacy.units.map(unitDigest));
	});

	test("a later unit-plan wins, a later unit-done false unticks, a dropped unit leaves", () => {
		const replanned = unitPlan("U3", { title: "Rate limit v2" });
		const c = readChange(NEW_BODY, [...FIXTURE_ENTRIES, replanned, unitDone("U1", false), entry("unit-plan", "U1", { unit: "U1", title: "x", block: [], dropped: true })]);
		expect(c.units.map((u) => [u.id, u.title, u.done])).toEqual([["U3", "Rate limit v2", false]]);
	});

	test("questions take the class of the latest question-open and are answered by an own question comment", () => {
		const c = readChange(NEW_BODY, [...FIXTURE_ENTRIES, questionOpen("Q1", "non-blocking", "Which header carries the client IP behind the proxy?")], [questionAnswer("Q2", "yes")]);
		expect(c.questions.map((q) => [q.id, q.kind, q.checked, q.answer])).toEqual([
			["Q1", "non-blocking", false, undefined],
			["Q2", "non-blocking", true, "yes"],
		]);
	});

	test("a dismissed answer (empty) leaves the question open", () => {
		const c = readChange(NEW_BODY, FIXTURE_ENTRIES, [questionAnswer("Q1", "")]);
		expect(c.questions.find((q) => q.id === "Q1")?.checked).toBe(false);
	});

	test("a legacy body without unit or question entries reads its own blocks", () => {
		expect(readChange(FIXTURE_BODY, [])).toEqual(parseChange(FIXTURE_BODY));
		expect(readChange(FIXTURE_BODY, [entry("receipt", "U1", {})]).units.map((u) => u.id)).toEqual(["U1", "U3"]);
	});

	test("a new body without entries has no units and no questions; header and sections come from the body", () => {
		const c = readChange(NEW_BODY, []);
		expect(c.units).toEqual([]);
		expect(c.questions).toEqual([]);
		expect(c.header.pr).toBe("#41");
		expect(c.durableDocs.length).toBeGreaterThan(0);
	});

	test("unit lines come from the ledger block", () => {
		const c = ledgerFixtureChange();
		expect(unitLines(c, c.units[0]!)[0]).toBe("### U1 — Request context");
		expect(unitsText(c)).toContain("### U3 — Rate limit per IP\nCovers: rate-limit/Requirement: Per-IP cap");
		const legacy = parseChange(FIXTURE_BODY);
		// A legacy body unit's lines stop before its status line: the done state is not part of the unit's text.
		expect(unitLines(legacy, legacy.units[0]!).at(-1)).toBe("Verify: `npm test -- context`");
		expect(legacy.units[0]?.done).toBe(true);
	});
});

describe("readChange on a half-migrated legacy body", () => {
	test("a unit-plan for U1 only keeps U2.. from the body and replaces U1", () => {
		const c = readChange(FIXTURE_BODY, [unitPlan("U1", { title: "Request context v2" })]);
		expect(c.units.map((u) => [u.id, u.title, u.done])).toEqual([["U1", "Request context v2", true], ["U3", "Rate limit per IP", false]]);
		expect(c.units[0]!.source).toBe("ledger");
		expect(c.units[1]!.source).toBe("body");
	});

	test("unit-plan entries only keep the body questions", () => {
		const c = readChange(FIXTURE_BODY, [unitPlan("U1"), unitPlan("U3")]);
		expect(c.questions).toEqual(parseChange(FIXTURE_BODY).questions);
		expect(c.questions.length).toBeGreaterThan(0);
	});

	test("a question-open entry replaces the class and text of the body question", () => {
		const c = readChange(FIXTURE_BODY, [questionOpen("Q1", "non-blocking", "new text")]);
		expect(c.questions.find((q) => q.id === "Q1")).toMatchObject({ kind: "non-blocking", text: "new text" });
		expect(c.units.map((u) => u.id)).toEqual(["U1", "U3"]);
	});

	test("a dropped entry removes a body unit; the others stay", () => {
		const c = readChange(FIXTURE_BODY, [entry("unit-plan", "U3", { unit: "U3", title: "x", block: [], dropped: true })]);
		expect(c.units.map((u) => u.id)).toEqual(["U1"]);
	});

	test("a new body ignores body blocks", () => {
		const withBlocks = `${NEW_BODY}\n## Units\n\n${parseChange(FIXTURE_BODY).lines.map((l) => l.text).join("\n")}\n`;
		expect(isLegacyBody(NEW_BODY)).toBe(false);
		expect(readChange(NEW_BODY, [unitPlan("U1")]).units.map((u) => u.id)).toEqual(["U1"]);
		expect(readChange(withBlocks, [unitPlan("U1")]).units.length).toBeGreaterThan(0);
	});
});
