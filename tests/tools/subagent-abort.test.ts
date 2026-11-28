// Tests of `subagent_abort`: stops a waiting child, records ABORTED, and bounds repeated aborts.
import { afterEach, describe, expect, test } from "vitest";
import { setSession } from "../../src/hooks/session-store.ts";
import { claim, clearInFlight, targetKey } from "../../src/subagents/in-flight.ts";
import { unpublish } from "../subagents/fake-executor.ts";
import { cleanupDirs, textOf } from "./helpers.ts";
import { subagentHarness } from "./subagent-helpers.ts";
import { cardState } from "./unit-helpers.ts";

afterEach(async () => {
	clearInFlight();
	unpublish();
	setSession(undefined);
	await cleanupDirs();
});

const Q = (n: number) => ({ pendingQuestion: `Question ${n}?`, structuredQuestion: { topic: "fact" } });

async function asked(o: { unknownIds?: string[]; more?: number } = {}) {
	const records = Array.from({ length: 1 + (o.more ?? 0) }, (_, i) => Q(i + 1));
	const h = await subagentHarness({ executor: { records, ...(o.unknownIds === undefined ? {} : { unknownIds: o.unknownIds }) } });
	await h.call("subagent_dispatch", { role: "implementer", unit: "U1" });
	return h;
}

const statuses = async (h: Awaited<ReturnType<typeof asked>>) => (await h.ofKind("dispatch")).map((m) => (m.data as { status: string }).status);
const stuckReport = (h: Awaited<ReturnType<typeof asked>>) => h.seed("stuck", "S1", { reason: "x" });

describe("subagent_abort", () => {
	test("stop a child", async () => {
		const h = await asked();
		const out = await h.call("subagent_abort", { id: "agent-1", reason: "waits forever" });
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(h.fake.aborted).toEqual(["agent-1"]);
		expect(h.fake.spawned).toHaveLength(1);
		expect((await h.inLedger("dispatch")).at(-1)?.data).toMatchObject({ status: "ABORTED", agentId: "agent-1", reason: "waits forever" });
		expect(await h.commentsOf("dispatch")).toEqual([]);
		expect(cardState(h).step.pendingChild).toBeUndefined();
	});

	test("unknown to the executor", async () => {
		const h = await asked({ unknownIds: ["agent-1"] });
		const out = await h.call("subagent_abort", { id: "agent-1", reason: "gone" });
		expect(out.isError, textOf(out)).toBeFalsy();
		expect(h.fake.aborted).toEqual([]);
		expect(await statuses(h)).toContain("ABORTED");
	});

	test("abort call throws still records", async () => {
		const h = await asked();
		Object.assign(h.fake.service, { abort: () => { throw new Error("boom"); } });
		const out = await h.call("subagent_abort", { id: "agent-1", reason: "r" });
		expect(textOf(out)).toContain("abort call failed");
		expect(await statuses(h)).toContain("ABORTED");
	});

	test("refusals", async () => {
		const h = await asked();
		const before = (await h.marked()).length;
		const refuse = async (params: object, text?: string) => {
			const out = await h.call("subagent_abort", params);
			expect(out.isError).toBe(true);
			if (text !== undefined) expect(textOf(out)).toContain(text);
			expect(await h.marked()).toHaveLength(before);
		};
		await refuse({ id: "agent-9", reason: "r" }, "no child agent-9");
		await refuse({ id: "agent-1", reason: "  " }, "reason is empty");
		claim(targetKey(h.n, { role: "implementer", unit: "U1" }));
		await refuse({ id: "agent-1", reason: "r" }, "already running");
		expect(h.fake.aborted).toEqual([]);
	});

	test("no silent abort loop", async () => {
		const h = await asked({ more: 1 });
		expect((await h.call("subagent_abort", { id: "agent-1", reason: "r" })).isError).toBeFalsy();
		await h.call("subagent_dispatch", { role: "implementer", unit: "U1" });
		const second = h.fake.spawned.at(-1)?.id as string;
		const refused = await h.call("subagent_abort", { id: second, reason: "r" });
		expect(refused.isError).toBe(true);
		expect(textOf(refused)).toContain("spec_stuck");
		await stuckReport(h);
		const ok = await h.call("subagent_abort", { id: second, reason: "r" });
		expect(ok.isError, textOf(ok)).toBeFalsy();
	});

	test("over-budget child needs a stuck report", async () => {
		const h = await asked({ more: 3 });
		for (const n of [1, 2, 3]) expect((await h.call("subagent_answer", { id: "agent-1", answer: `a${n}` })).isError).toBeFalsy();
		const refused = await h.call("subagent_abort", { id: "agent-1", reason: "r" });
		expect(refused.isError).toBe(true);
		expect(textOf(refused)).toContain("spec_stuck");
		await stuckReport(h);
		expect((await h.call("subagent_abort", { id: "agent-1", reason: "r" })).isError).toBeFalsy();
	});

	test("not an attempt", async () => {
		const h = await asked({ more: 1 });
		await h.call("subagent_abort", { id: "agent-1", reason: "r" });
		await h.call("subagent_dispatch", { role: "implementer", unit: "U1" });
		expect(h.fake.spawned).toHaveLength(2);
		expect((await h.ofKind("dispatch")).map((m) => m.data as { status: string; attempt?: number }).filter((d) => d.status === "QUESTION").at(-1)?.attempt).toBe(1);
		expect(await statuses(h)).not.toContain("RETRY");
	});
});

describe("abort loop bound anchors", () => {
	test("a fresh child's abort after abort, stuck report and redispatch is allowed", async () => {
		const h = await asked({ more: 1 });
		expect((await h.call("subagent_abort", { id: "agent-1", reason: "r" })).isError).toBeFalsy();
		await stuckReport(h);
		await h.call("subagent_dispatch", { role: "implementer", unit: "U1" });
		const second = h.fake.spawned.at(-1)?.id as string;
		const ok = await h.call("subagent_abort", { id: second, reason: "r" });
		expect(ok.isError, textOf(ok)).toBeFalsy();
	});

	test("an over-budget child needs a stuck report after its latest question, not only after an old abort", async () => {
		const h = await asked({ more: 3 });
		await stuckReport(h);
		for (const n of [1, 2, 3]) await h.call("subagent_answer", { id: "agent-1", answer: `a${n}` });
		const refused = await h.call("subagent_abort", { id: "agent-1", reason: "r" });
		expect(refused.isError).toBe(true);
	});

	test("the card names only subagent_abort once a stuck report follows the over-budget question", async () => {
		const h = await asked({ more: 3 });
		for (const n of [1, 2, 3]) await h.call("subagent_answer", { id: "agent-1", answer: `a${n}` });
		expect(cardState(h).step.next).toContain("spec_stuck");
		await stuckReport(h);
		await h.seed("stuck", "S1-answer", { request: "stuck-S1.x", outcome: "approved", choice: "A", notes: "", by: "alice", at: "t", adapter: "forge" });
		const next = cardState(h).step.next;
		expect(next).toContain("subagent_abort agent-1");
		expect(next).not.toContain("spec_stuck");
	});
});
