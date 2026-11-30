// The disputed-conclusion refusal reads the define gate result from records projected out of `gates.jsonl` (design D7).

import { describe, expect, test } from "vitest";
import { parseChange } from "../../src/core/change.ts";
import { behaviorConclusionComment } from "../../src/docs/behavior-change.ts";
import { disputeRefusal } from "../../src/docs/behavior-record.ts";
import { deriveLocks } from "../../src/engine/locks.ts";
import { FIXTURE_BODY, stateFor } from "../helpers/change-state.ts";
import { projectedGate } from "../helpers/gate-entries.ts";
import { ledgerRecord } from "../helpers/ledger.ts";

const ITEM = { capability: "rate-limit", files: ["src/limit/cap.ts"] };
const UNCHANGED = [{ capability: "rate-limit", outcome: "unchanged" as const, rationale: "cap is internal" }];

function disputed(notes: string) {
	const earlier = ledgerRecord(behaviorConclusionComment(ITEM, { outcome: "unchanged", reason: "cap is internal" }));
	const marked = [earlier, ...projectedGate("define", { result: { outcome: "changes_requested", notes } })];
	return stateFor("define", { marked, lock: deriveLocks(parseChange(FIXTURE_BODY), marked) });
}

describe("disputeRefusal on projected gate records", () => {
	test("refuses an unchanged restatement after a projected changes_requested naming the capability", () => {
		expect(disputeRefusal(disputed("rate-limit behavior changed"), [ITEM], UNCHANGED)).toContain("new rationale");
	});

	test("accepts a new rationale", () => {
		const entries = [{ ...UNCHANGED[0], rationale: "moved to config" }] as typeof UNCHANGED;
		expect(disputeRefusal(disputed("rate-limit behavior changed"), [ITEM], entries)).toBeUndefined();
	});

	test("notes that do not name the capability do not dispute", () => {
		expect(disputeRefusal(disputed("tighten wording"), [ITEM], UNCHANGED)).toBeUndefined();
	});
});
