import { describe, expect, test } from "vitest";
import type { MarkedComment } from "../../src/forge/markers.ts";
import { milestones } from "../../src/ship/milestones.ts";
import { stateFor } from "../helpers/change-state.ts";

let n = 0;
const rec = (kind: string, id: string, data: unknown, minute = n++): MarkedComment => ({
	ref: `c${n}`, source: "forge", kind, id, author: "bot", data, createdAt: `2026-01-01T00:${String(minute).padStart(2, "0")}:00Z`,
});
const START = { unit: "U1", digest: "d", verify: "v", pre: { sha: "a" } };
const RECEIPT = { unit: "U1", digest: "d", verify: "v", pre: { sha: "a", exit: 1 }, post: { sha: "b", exit: 0 }, output: "", start: "s" };

describe("milestones", () => {
	test("one milestone per source", () => {
		const state = stateFor("build", {
			marked: [
				rec("unit-start", "U1.a", START),
				rec("receipt", "U1.b", RECEIPT),
				rec("decision", "progress.U3", { outcome: "stop" }),
				rec("finding-summary", "f1", { subject: "pull-request" }),
				rec("review-run", "review-run.1", { source: "pull-request" }),
				rec("ship", "ship.1.abcdef0123", { pr: 1, pushedHead: "abcdef0123", confirmed: [] }),
				rec("finding-summary", "f2", { subject: "change" }),
				rec("gate", "plan", {}),
			],
			evidence: { started: {}, receipts: {}, attempts: {}, blocked: { U3: "progress" }, untickedReceipts: [] },
		});
		expect(milestones(state).map((m) => m.text)).toEqual([
			"ready for review at abcdef0",
			"pull request feedback ingested",
			"pull request feedback ingested",
			"U3 blocked (progress)",
			"U1 done",
			"U1 started",
		]);
	});

	test("Milestone cap", () => {
		const marked = Array.from({ length: 20 }, (_, i) => rec("unit-start", `U1.${i}`, START, i));
		const result = milestones(stateFor("build", { marked }));
		expect(result).toHaveLength(15);
		expect(result[0]?.at).toBe("2026-01-01T00:19:00Z");
		expect(result[14]?.at).toBe("2026-01-01T00:05:00Z");
	});
});
