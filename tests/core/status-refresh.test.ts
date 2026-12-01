import { describe, expect, test } from "vitest";
import { STATUS_CLOSE, STATUS_OPEN } from "../../src/core/sections.ts";
import { refreshStatus, StatusConflict, statusFacts } from "../../src/core/status-refresh.ts";
import type { Issue, Version, WriteResult } from "../../src/forge/types.ts";
import { stateFor } from "../helpers/change-state.ts";
import { ledgerFixtureChange, NEW_BODY } from "../helpers/ledger-change.ts";

const URL = "https://github.com/o/r/issues/7";
const snapshot = (over: Parameters<typeof stateFor>[1] = {}) =>
	stateFor("build", { change: ledgerFixtureChange(), issue: { number: 7, title: "t", labels: [], state: "open", url: URL }, pr: { number: 41, state: "open", merged: false, draft: true }, ...over });

const v = (n: number): Version => `v:${n}` as Version;

/** A forge holding one issue body; `edits` are human edits applied before each of the next writes. */
function fakeForge(body: string, edits: string[] = []) {
	let current = body;
	let version = 1;
	const writes: string[] = [];
	const issue = (): Issue => ({ number: 7, title: "t", body: current, labels: [], state: "open", author: "a", updatedAt: "u", version: v(version) });
	return {
		writes,
		body: () => current,
		supportsAlerts: () => true,
		getIssue: async () => issue(),
		updateIssueBody: async (_n: number, next: string, expect: Version): Promise<WriteResult<Issue>> => {
			const edit = edits.shift();
			if (edit !== undefined) {
				current = current.replace("Sliding window counter in memory.", `Sliding window counter in memory. ${edit}`);
				version += 1;
			}
			if (expect !== v(version)) return { status: "conflict", current: v(version), changed: ["body"] };
			current = next;
			version += 1;
			writes.push(next);
			return { status: "written", item: issue(), check: "strict" };
		},
	};
}

describe("statusFacts", () => {
	test("Status note content: phase, units from the ledger, PR link, next action", () => {
		expect(statusFacts(snapshot())).toEqual({ phase: "build", unitsDone: 1, unitsTotal: 2, pr: { number: 41, url: "https://github.com/o/r/issues/41" }, next: "answer Q1" });
	});

	test("closed issue and no units", () => {
		const f = statusFacts(snapshot({ change: { ...ledgerFixtureChange(), units: [], questions: [] }, issue: { number: 7, title: "t", labels: [], state: "closed" }, pr: undefined }));
		expect(f).toEqual({ phase: "build", unitsDone: 0, unitsTotal: 0, next: "nothing; the change is closed", closed: true });
	});
});

describe("refreshStatus", () => {
	test("writes the note from the snapshot; every line outside the region is unchanged", async () => {
		const forge = fakeForge(NEW_BODY);
		await refreshStatus(forge, 7, snapshot());
		const out = forge.body();
		expect(out).toContain(STATUS_OPEN);
		expect(out).toContain("1 of 2 units done");
		expect(out).toContain("[#41](https://github.com/o/r/issues/41)");
		const inside = out.slice(out.indexOf(STATUS_OPEN), out.indexOf(STATUS_CLOSE) + STATUS_CLOSE.length + 1);
		expect(out.replace(inside, "")).toBe(NEW_BODY);
	});

	test("a second refresh with the same facts writes nothing", async () => {
		const forge = fakeForge(NEW_BODY);
		await refreshStatus(forge, 7, snapshot());
		await refreshStatus(forge, 7, snapshot());
		expect(forge.writes).toHaveLength(1);
	});

	test("one conflict is retried over a fresh read and keeps the human edit", async () => {
		const forge = fakeForge(NEW_BODY, ["Edited on the web."]);
		await refreshStatus(forge, 7, snapshot());
		expect(forge.body()).toContain("Edited on the web.");
		expect(forge.body()).toContain(STATUS_OPEN);
	});

	test("Conflict on a status write: two conflicts report it; the next write succeeds", async () => {
		const forge = fakeForge(NEW_BODY, ["Edit one.", "Edit two."]);
		await expect(refreshStatus(forge, 7, snapshot())).rejects.toBeInstanceOf(StatusConflict);
		expect(forge.writes).toEqual([]);
		await refreshStatus(forge, 7, snapshot());
		expect(forge.body()).toContain("Edit two.");
		expect(forge.body()).toContain(STATUS_OPEN);
	});
});
