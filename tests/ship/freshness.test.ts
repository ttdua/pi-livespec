import { describe, expect, test } from "vitest";
import { parseChange } from "../../src/core/change.ts";
import { gateDigest } from "../../src/engine/locks.ts";
import { writeSurface } from "../../src/forge/markers.ts";
import type { Comment } from "../../src/forge/types.ts";
import { humanVoices, proseShipBaseline, shipStaleness, writerVoices } from "../../src/ship/freshness.ts";
import { FIXTURE_BODY, stateFor } from "../helpers/change-state.ts";
import { projectedGate } from "../helpers/gate-entries.ts";

const comment = (id: string, createdAt: string, updatedAt = createdAt, author = "human", body = "hi"): Comment => ({ id, author, body, createdAt, updatedAt, version: "v" as Comment["version"] });
const MARKED = "<!-- livespec:gate:x -->\n```yaml\na: 1\n```";
const GATE = comment("g1", "2026-01-02T00:00:00Z", "2026-01-02T00:00:00Z", "me", MARKED);

function shipState(digest = gateDigest(FIXTURE_BODY)) {
	const gate = { outcome: "approved" as const, superseded: false, at: "", waivers: [], notes: "", request: "r1", commentId: "g1" };
	return stateFor("ship", {
		lock: { locked: undefined, frozen: [], staleUnits: [], gates: { ship: gate } },
		marked: [{ source: "forge", ref: "q1", kind: "request", id: "r1", author: "me", data: { gate_digest: digest } }],
	});
}

const shipStale = (...a: Parameters<typeof shipStaleness>): string | undefined => shipStaleness(...a)?.reason;

describe("shipStale", () => {
	test("the forge approval comment created before the gate comment is fresh", () => {
		expect(shipStale(shipState(), GATE, [comment("a1", "2026-01-01T00:00:00Z")])).toBeUndefined();
	});
	test("a human comment created after the gate comment is stale", () => {
		expect(shipStale(shipState(), GATE, [comment("a2", "2026-01-03T00:00:00Z")])).toContain("a2");
	});
	test("a human comment edited after the gate comment is stale", () => {
		expect(shipStale(shipState(), GATE, [comment("a1", "2026-01-01T00:00:00Z", "2026-01-04T00:00:00Z")])).toContain("a1");
	});
	test("a different issue digest is stale", () => {
		expect(shipStale(shipState("0".repeat(64)), GATE, [])).toContain("changed");
	});
	test("an in-session approval reads the digest from the answer record", () => {
		const gate = { outcome: "approved" as const, superseded: false, at: "", waivers: [], notes: "", request: "r1", commentId: "g1" };
		const answer = { ref: "a9", source: "forge" as const, kind: "answer", id: "r1", author: "me", data: { request: { gate_digest: gateDigest(FIXTURE_BODY) } } };
		const state = stateFor("ship", { lock: { locked: undefined, frozen: [], staleUnits: [], gates: { ship: gate } }, marked: [answer] });
		expect(shipStale(state, GATE, [])).toBeUndefined();
	});
	test("a missing gate comment or request record names the ship gate", () => {
		expect(shipStale(shipState(), undefined, [])).toContain("ship gate");
		expect(shipStale(stateFor("ship"), GATE, [])).toContain("ship gate");
	});
});

describe("writerVoices since the gate", () => {
	test("only comments after the gate comment trigger a permission lookup", async () => {
		const looked: string[] = [];
		const old = comment("o1", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z", "oldtimer");
		const edited = comment("e1", "2026-01-01T00:00:00Z", "2026-01-04T00:00:00Z", "editor");
		const fresh = comment("n1", "2026-01-03T00:00:00Z", "2026-01-03T00:00:00Z", "newbie");
		const out = await writerVoices([old, edited, fresh], "me", async (l) => { looked.push(l); return "write"; }, GATE);
		expect(looked.sort()).toEqual(["editor", "newbie"]);
		expect(out.map((c) => c.id)).toEqual(["e1", "n1"]);
	});
	test("an old commenter whose permission cannot be read does not block", async () => {
		const old = comment("o1", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z", "oldtimer");
		expect(await writerVoices([old], "me", async () => { throw new Error("boom"); }, GATE)).toEqual([]);
	});
});

describe("writerVoices", () => {
	const perms: Record<string, string> = { alice: "write", bob: "read", boss: "admin" };
	const permission = async (login: string): Promise<string> => perms[login] ?? "none";
	test("own marked comments and authors without write access do not count", async () => {
		const own = comment("s1", "2026-01-05T00:00:00Z", "2026-01-05T00:00:00Z", "me", MARKED);
		const all = [comment("h1", "t", "t", "alice"), comment("h2", "t", "t", "bob"), comment("h3", "t", "t", "boss"), own];
		expect((await writerVoices(all, "me", permission)).map((c) => c.id)).toEqual(["h1", "h3"]);
	});
	test("keeps own plain comments when the account can write", async () => {
		const plain = comment("2", "t", "t", "me", "plain");
		expect((await writerVoices([plain], "me", async () => "admin")).map((c) => c.id)).toEqual(["2"]);
	});
	test("own and foreign surface comments are not human voices", async () => {
		const surface = writeSurface("status", "# Status");
		const own = comment("s1", "t", "t", "me", surface);
		const foreign = comment("s2", "t", "t", "alice", surface);
		const writable = async (login: string): Promise<string> => (login === "me" ? "write" : permission(login));
		expect((await writerVoices([own, foreign], "me", writable)).map((c) => c.id)).toEqual(["s2"]);
	});
	test("a failed permission read rejects", async () => {
		await expect(writerVoices([comment("h1", "t", "t", "alice")], "me", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
	});
});

describe("I1 the PR line written by change_ship", () => {
	const withoutPr = FIXTURE_BODY.replace("PR: #41\n", "");
	const withPr = FIXTURE_BODY;
	const state = (body: string, digest: string) => ({ ...shipState(digest), change: parseChange(body) });
	const gateComment = GATE;

	test("a request digest without the line is not stale once only that line was added", () => {
		expect(shipStaleness(state(withPr, gateDigest(withoutPr)), gateComment, [])).toBeUndefined();
	});
	test("another edit of the issue is still stale", () => {
		const edited = withPr.replace("## Proposal", "## Proposal\nextra");
		expect(shipStaleness(state(edited, gateDigest(withoutPr)), gateComment, [])).toMatchObject({ kind: "digest" });
	});
});

describe("own prose gate comment is not a human voice", () => {
	test("even after a settlement edit", async () => {
		const pending = "<!-- livespec:gate:ship.a1b2c3d -->\n## 🚦 Ship gate — waiting for you";
		const settled = "<!-- livespec:gate:ship.a1b2c3d -->\n## ✅ Ship gate — approved\nAnswered by alice via github";
		const edited = comment("p1", "2026-01-03T00:00:00Z", "2026-01-09T00:00:00Z", "me", settled);
		expect(humanVoices([comment("p0", "t", "t", "me", pending), edited], "me")).toEqual([]);
	});
});

describe("requestDigest on projected gate records", () => {
	const gate = { outcome: "approved" as const, superseded: false, at: "", waivers: [], notes: "", request: "r1", commentId: "g1" };
	test("the digest comes from the projected request record", () => {
		const records = projectedGate("ship", { request: { gate_digest: gateDigest(FIXTURE_BODY) } });
		const request = records[0]?.id as string;
		expect(shipStaleness(stateFor("ship", { lock: { locked: undefined, frozen: [], staleUnits: [], gates: { ship: { ...gate, request } } }, marked: records }), GATE, [])).toBeUndefined();
	});

	test("a stale digest on a projected request is reported", () => {
		const records = projectedGate("ship", { request: { gate_digest: "0".repeat(64) } });
		const request = records[0]?.id as string;
		const state = stateFor("ship", { lock: { locked: undefined, frozen: [], staleUnits: [], gates: { ship: { ...gate, request } } }, marked: records });
		expect(shipStaleness(state, GATE, [])?.kind).toBe("digest");
	});
});

describe("prose ship gate baseline (design D9c)", () => {
	const proseState = (replies: string[] = []) => {
		// The answer time in the data (`at`) is earlier than the write time of the entry, which is the baseline.
		const records = projectedGate("ship", { request: { gate_digest: gateDigest(FIXTURE_BODY) }, result: { at: "2026-01-01T00:00:00Z", comment: "c1", replies } });
		const gate = records.find((m) => m.kind === "gate");
		if (gate) gate.createdAt = "2026-01-05T00:00:00Z";
		const lockGate = { outcome: "approved" as const, superseded: false, at: "", waivers: [], notes: "", request: records[0]?.id as string, commentId: gate?.ref as string };
		return stateFor("ship", { lock: { locked: undefined, frozen: [], staleUnits: [], gates: { ship: lockGate } }, marked: records });
	};
	test("the baseline is the result's at; the gate comment and recorded replies are excluded", () => {
		const base = proseShipBaseline(proseState(["c9"]));
		expect(base?.gateComment.createdAt).toBe("2026-01-05T00:00:00Z");
		expect([...(base?.exclude ?? [])].sort()).toEqual(["c1", "c9"]);
	});
	test("nothing else: fresh; a human comment after the result: stale", () => {
		const state = proseState();
		const base = proseShipBaseline(state)?.gateComment;
		expect(shipStaleness(state, base, [])).toBeUndefined();
		expect(shipStaleness(state, base, [comment("x", "2026-01-06T00:00:00Z")])).toMatchObject({ kind: "comment" });
	});
	test("a legacy gate has no prose baseline", () => {
		expect(proseShipBaseline(shipState())).toBeUndefined();
	});
});
