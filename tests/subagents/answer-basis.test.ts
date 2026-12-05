// Tests the forge-backed basis facts the answer guard reads: answered questions, approved amendments, unit files, stuck reports.
import { describe, expect, it } from "vitest";
import type { MarkedComment } from "../../src/forge/markers.ts";
import { basisFacts } from "../../src/subagents/answer-basis.ts";
import { stateFor } from "../helpers/change-state.ts";
import { ledgerFixtureChange } from "../helpers/ledger-change.ts";

let seq = 0;
const marked = (kind: string, id: string, data: unknown): MarkedComment => ({ source: "forge", ref: `c${++seq}`, kind, id, author: "bot", data });

const request = (id: string, subject: string): MarkedComment => marked("request", id, { subject, kind: "gate", mode: "blocking" });
const answer = (id: string, subject: string): MarkedComment => marked("answer", id, { request: { subject }, answer: {}, verdict: "valid" });
const amendment = (id: string, unit: string, outcome: string, over: object = {}): MarkedComment =>
	marked("amendment", id, { request: id, action: "edit", unit, outcome, by: "alice", at: "t", adapter: "forge", ...over });
const stuck = (id: string): MarkedComment => marked("stuck", id, { where: "w", tried: [], hypothesis: "h", options: [], recommended: "A" });

describe("basisFacts", () => {
	it("answeredQuestions holds the checked questions only", () => {
		expect([...basisFacts(stateFor("build")).answeredQuestions]).toEqual(["Q2"]);
	});

	it("unitFiles returns the unit's Files, undefined for an unknown unit", () => {
		const facts = basisFacts(stateFor("build"));
		expect(facts.unitFiles("U3")).toEqual(["src/middleware/ratelimit.ts", "test/ratelimit.test.ts"]);
		expect(facts.unitFiles("U9")).toBeUndefined();
	});

	it("reads unitFiles and answeredQuestions from a body with no ## Units (ledger units and questions)", () => {
		const facts = basisFacts(stateFor("build", { change: ledgerFixtureChange() }));
		expect([...facts.answeredQuestions]).toEqual(["Q2"]);
		expect(facts.unitFiles("U3")).toEqual(["src/middleware/ratelimit.ts", "test/ratelimit.test.ts"]);
	});

	it("approvedAmends maps an approved amendment's subject to its unit", () => {
		const facts = basisFacts(stateFor("build", { marked: [request("r1", "amend:1"), amendment("r1", "U1", "approved_with_notes"), request("r2", "amend:2"), amendment("r2", "U2", "approved")] }));
		expect([...facts.approvedAmends]).toEqual([["amend:1", "U1"], ["amend:2", "U2"]]);
	});

	it("approvedAmends reads the subject from the answer when the request comment is gone", () => {
		const facts = basisFacts(stateFor("build", { marked: [answer("r2", "amend:2"), amendment("r2", "U2", "approved")] }));
		expect(facts.approvedAmends.get("amend:2")).toBe("U2");
	});

	it("approvedAmends omits superseded, changes_requested and unmatched amendments", () => {
		const facts = basisFacts(stateFor("build", { marked: [
			request("r1", "amend:1"), amendment("r1", "U1", "approved", { superseded: true }),
			request("r2", "amend:2"), amendment("r2", "U2", "changes_requested"),
			amendment("r3", "U3", "approved"),
			request("r4", "gate:plan"), amendment("r4", "U3", "approved"),
		] }));
		expect(facts.approvedAmends.size).toBe(0);
	});

	it("stuckSince is true only when an own stuck report follows the position", () => {
		const facts = basisFacts(stateFor("build", { marked: [stuck("S1"), marked("counter", "pad", {}), marked("stuck", "S1-answer", {}), marked("counter", "pad2", {})] }));
		expect(facts.stuckSince(0)).toBe(false);
		expect(facts.stuckSince(1)).toBe(false);
		const later = basisFacts(stateFor("build", { marked: [marked("counter", "pad", {}), stuck("S2")] }));
		expect(later.stuckSince(0)).toBe(true);
		expect(later.stuckSince(1)).toBe(false);
	});
});
