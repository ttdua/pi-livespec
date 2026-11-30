import { describe, expect, test } from "vitest";
import { projectGateEntry } from "../../src/ledger/gate-records.ts";
import { gateEntry, gateRef } from "../helpers/gate-entries.ts";

const REQUEST = { id: "gate-define.1", kind: "gate", subject: "gate:define", mode: "blocking", head_sha: "h", snapshot: { target: "define" }, summary: "s" };
const result = (over: Record<string, unknown> = {}) => ({ request: "gate-define.1", phase: "define", outcome: "approved", notes: "", by: "alice", at: "t", adapter: "forge", head_sha: "h", waivers: [], comment: "c1", ...over });
const none = new Set<number>();

describe("projectGateEntry", () => {
	test("gate-request reads as one request record", () => {
		const e = gateEntry("gate-request", "define.gate-define.1", { request: REQUEST, surface: { kind: "issue", number: 7 }, comment: "c1" });
		const { record } = projectGateEntry(e, [], none);
		expect(record).toMatchObject({ kind: "request", id: "gate-define.1", source: "ledger", stored: "gate-request", ref: e.ref, data: REQUEST });
	});

	test("gate-answer reads as an answer record keyed by the request id", () => {
		const data = { request: REQUEST, answer: { status: "answered" }, verdict: "valid" };
		const { record } = projectGateEntry(gateEntry("gate-answer", "define.gate-define.1", data), [], none);
		expect(record).toMatchObject({ kind: "answer", id: "gate-define.1", stored: "gate-answer", data });
	});

	test("a self result is a gate record with no comment", () => {
		const data = result({ by: "livespec", comment: undefined, adapter: "livespec" });
		expect(projectGateEntry(gateEntry("gate-result", "define.self-x", data), [], none).record).toMatchObject({ kind: "gate", stored: "gate-result" });
	});

	test("a self result counts only for a phase whose gate is self", () => {
		const e = gateEntry("gate-result", "define.self-x", result({ by: "livespec", comment: undefined, adapter: "livespec" }));
		expect(projectGateEntry(e, [], none, new Set(["define"])).record).toMatchObject({ kind: "gate" });
		const refused = projectGateEntry(e, [], none, new Set(["plan"]));
		expect(refused.record).toBeUndefined();
		expect(refused.warning).toMatch(/define.*not a self gate/);
	});

	test("a human result counts when its comment is settled to the matching state", () => {
		const e = gateEntry("gate-result", "define.gate-define.1", result());
		expect(projectGateEntry(e, [gateRef("c1", "approved")], none).record).toMatchObject({ kind: "gate", id: "define.gate-define.1", data: { outcome: "approved" } });
	});

	test("a pending comment gives no gate record and no warning", () => {
		expect(projectGateEntry(gateEntry("gate-result", "define.r", result()), [gateRef("c1", "pending")], none)).toEqual({});
	});

	test("changes_requested needs ✏️, dismissed and superseded need ⚪", () => {
		const cases: [Record<string, unknown>, "approved" | "changes" | "superseded"][] = [
			[{ outcome: "changes_requested" }, "changes"],
			[{ outcome: "dismissed" }, "superseded"],
			[{ superseded: true }, "superseded"],
		];
		for (const [over, state] of cases) {
			const e = gateEntry("gate-result", "define.r", result(over));
			expect(projectGateEntry(e, [gateRef("c1", state)], none).record?.kind).toBe("gate");
			expect(projectGateEntry(e, [gateRef("c1", "approved")], none).record).toMatchObject({ kind: "gate", data: { superseded: true } });
		}
	});

	test("a missing comment gives a superseded gate record and a warning", () => {
		const out = projectGateEntry(gateEntry("gate-result", "define.r", result()), [], none);
		expect(out.record).toMatchObject({ kind: "gate", data: { superseded: true, outcome: "approved" } });
		expect(out.warning).toBe("gate comment c1 of define is missing");
	});

	test("an entry that is not a gate entry projects nothing", () => {
		expect(projectGateEntry(gateEntry("gate-result", "define.r", "junk"), [], none)).toEqual({});
	});
});

describe("gate-request decoding at the ledger boundary", () => {
	test.each([
		["unknown surface kind", { kind: "repo", number: 7 }],
		["fractional number", { kind: "issue", number: 7.5 }],
		["string number", { kind: "pull", number: "7" }],
	])("a gate-request with a %s reads as no request", (_n, surface) => {
		const e = gateEntry("gate-request", "define.gate-define.1", { request: REQUEST, surface, comment: "c1" });
		expect(projectGateEntry(e, [], none)).toEqual({});
	});
});
