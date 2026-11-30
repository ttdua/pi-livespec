import { describe, expect, test } from "vitest";
import { gateSurface, pendingProseGates, proseGateOn, requestedSurface } from "../../src/interaction/gate-surface.ts";
import { gateEntry, gateRef, projectedRecords } from "../helpers/gate-entries.ts";
import { readRequests } from "../../src/interaction/requests.ts";
import { stateFor } from "../helpers/change-state.ts";
import type { ChangeState } from "../../src/engine/state-types.ts";

const pr = (state: "open" | "closed") => ({ number: 41, state, merged: false, draft: false });

describe("gateSurface", () => {
	test("review and ship with an open pull request go on it", () => {
		const s = stateFor("ship", { pr: pr("open") });
		expect(gateSurface(s, "ship")).toEqual({ kind: "pull", number: 41 });
		expect(gateSurface(s, "review")).toEqual({ kind: "pull", number: 41 });
	});

	test("a closed pull request or no PR line gives the issue", () => {
		expect(gateSurface(stateFor("ship", { pr: pr("closed") }), "ship")).toEqual({ kind: "issue", number: 7 });
		expect(gateSurface(stateFor("ship"), "ship")).toEqual({ kind: "issue", number: 7 });
	});

	test("define, plan and new-dependency go on the issue even with an open pull request", () => {
		const s = stateFor("ship", { pr: pr("open") });
		for (const target of ["define", "plan", "new-dependency"]) expect(gateSurface(s, target)).toEqual({ kind: "issue", number: 7 });
	});
});

const REQUEST = (target: string) => ({ id: `gate-${target}.1`, kind: "gate", subject: `gate:${target}`, mode: "blocking", head_sha: "h", snapshot: { target, failingWaivable: [] }, summary: "s" });

function withPending(target: string, surface: { kind: "issue" | "pull"; number: number } = { kind: "issue", number: 7 }): ChangeState {
	const request = REQUEST(target);
	const entries = [gateEntry("gate-request", `${target}.${request.id}`, { request, surface, comment: "c1" })];
	const marked = projectedRecords(entries);
	return stateFor("define", { marked, requests: readRequests(marked), gateComments: [{ ...gateRef("c1", "pending", { target, number: surface.number, kind: surface.kind }) }] });
}

describe("pending prose gates", () => {
	test("a pending gate-request is a prose gate on its comment's surface", () => {
		const s = withPending("define");
		expect(pendingProseGates(s)).toEqual([{ requestId: "gate-define.1", target: "define", surface: { kind: "issue", number: 7 } }]);
		const gates = pendingProseGates(s);
		expect(proseGateOn(gates, { kind: "issue", number: 7 })?.target).toBe("define");
		expect(proseGateOn(gates, { kind: "pull", number: 41 })).toBeUndefined();
		expect(proseGateOn(gates, { kind: "issue", number: 7 }, "gate-define.1")).toBeUndefined();
	});

	test("the surface is the one the gate-request names, not the one of a same-target comment elsewhere", () => {
		const s = withPending("ship", { kind: "pull", number: 41 });
		const other = { ...s, gateComments: [gateRef("c9", "pending", { target: "ship", number: 7, kind: "issue" }), ...s.gateComments] };
		expect(pendingProseGates(other)).toEqual([{ requestId: "gate-ship.1", target: "ship", surface: { kind: "pull", number: 41 } }]);
		expect(requestedSurface(s.marked, "gate-ship.1")).toEqual({ kind: "pull", number: 41 });
		expect(requestedSurface(s.marked, "nope")).toBeUndefined();
	});

	test("a legacy request comment is not a prose gate", () => {
		expect(pendingProseGates(stateFor("define"))).toEqual([]);
	});
});
