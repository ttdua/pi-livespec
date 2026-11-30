// Readers of gate records that keep working on records projected from `gates.jsonl` (design D7).

import { describe, expect, test } from "vitest";
import { type ChangeState } from "../../src/engine/state-types.ts";
import type { Phase } from "../../src/engine/pack-types.ts";
import { dispatchComment } from "../../src/subagents/records.ts";
import { phaseEntryStep } from "../../src/subagents/phase-entries.ts";
import { planGateNotes } from "../../src/subagents/sources-records.ts";
import type { Cx } from "../../src/subagents/source-kit.ts";
import { stateFor } from "../helpers/change-state.ts";
import { entryVersion } from "../../src/ledger/entry.ts";
import { gateEntry, gateRef, projectedGate, projectedRecords } from "../helpers/gate-entries.ts";
import { ledgerRecord } from "../helpers/ledger.ts";
import type { Pack } from "../../src/engine/pack-types.ts";

const SCOUT = dispatchComment({ role: "scout", attempt: 1, packet: "p", agentSource: "s", requested: { thinking: "low" }, effective: {}, status: "DONE", commits: [], notes: "n", discoveries: [], sources_used: [] });

function phase(id: string, requires: string[], over: Partial<Phase> = {}): Phase {
	return { id, requires, gate: "human", skills: { required: [], optional: [] }, outputs: [], redirects: [], checks: [], subagents: [], ...over };
}

const pack = { name: "t", version: 1, content: "", limits: {}, loops: {}, decisions: {}, init: { skills: [] }, phases: [phase("define", []), phase("plan", ["define"], { subagents: [{ role: "scout", mode: "always" }] })] } as unknown as Pack;

const withExecutor = (marked: ChangeState["marked"]): ChangeState => stateFor("plan", { marked, subagents: { executor: { ok: true, missing: [] }, turnsCompleted: 0, lanes: {}, unfamiliar: { change: false, units: {} } } });

describe("phaseStart on projected gate records", () => {
	test("a scout recorded before the projected define gate does not count for the plan phase", () => {
		const plan = pack.phases[1] as Phase;
		const before = [ledgerRecord(SCOUT), ...projectedGate("define")];
		expect(phaseEntryStep(pack, withExecutor(before), plan)?.dispatch).toEqual({ role: "scout", inline: false });
		const after = [...projectedGate("define"), ledgerRecord(SCOUT)];
		expect(phaseEntryStep(pack, withExecutor(after), plan)).toBeUndefined();
	});
});

describe("planGateNotes on projected gate records", () => {
	test("wraps the notes of a projected plan gate as an untrusted source", async () => {
		const records = projectedGate("plan", { result: { notes: "keep U2 small" } });
		const state = stateFor("plan", { marked: records });
		const cx = { ctx: { state }, target: { role: "implementer" }, reads: { comments: async () => [] } } as unknown as Cx;
		const placed = await planGateNotes.run(cx);
		expect(placed).toHaveLength(1);
		expect(placed[0]?.source).toMatchObject({ id: `ledger:${state.issue.number}/${records[2]?.ref}`, title: "Plan gate notes", untrusted: true });
		expect(placed[0]?.source.text).toContain("keep U2 small");
	});

	test("the source version is the version of the gate-result entry it was projected from", async () => {
		const entry = gateEntry("gate-result", "plan.gate-plan.1", { request: "gate-plan.1", phase: "plan", outcome: "approved", notes: "keep U2 small", by: "alice", at: "t", adapter: "forge", head_sha: "h", waivers: [], comment: "c1" });
		const records = projectedRecords([entry], [gateRef("c1", "approved", { target: "plan" })]);
		const cx = { ctx: { state: stateFor("plan", { marked: records }) }, target: { role: "implementer" }, reads: { comments: async () => [] } } as unknown as Cx;
		expect((await planGateNotes.run(cx))[0]?.source.version).toBe(entryVersion(entry));
	});
});
