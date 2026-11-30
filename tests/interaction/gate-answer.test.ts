import { describe, expect, it } from "vitest";
import type { Comment, Reaction, Version } from "../../src/forge/types.ts";
import type { Permission } from "../../src/interaction/forge-match.ts";
import { type GateAnswerInput, lateComments, readGateAnswer } from "../../src/interaction/gate-answer.ts";

const T0 = "2026-01-01T10:00:00Z";
const NOW = new Date("2026-01-01T12:00:00Z");
const MARKER = "<!-- livespec:gate:define.abc1234 -->";

const comment = (id: string, author: string, body: string, createdAt = "2026-01-01T10:00:10Z"): Comment => ({
	id,
	author,
	body,
	createdAt,
	updatedAt: createdAt,
	version: createdAt as Version,
});
const react = (content: string, author: string, createdAt = T0): Reaction => ({ content, author, createdAt });
const gate = comment("g", "plugin", MARKER, T0);
const perms = new Map<string, Permission>([
	["w", "write"],
	["w2", "admin"],
	["plugin", "write"],
	["r", "read"],
	["ci-bot[bot]", "write"],
]);

function read(over: Partial<GateAnswerInput>) {
	return readGateAnswer({ gate, comments: [gate], reactions: [], permissions: perms, recommended: "approve", items: ["C1", "C2", "F1"], now: NOW, quietMs: 0, ...over });
}
const withGate = (...c: Comment[]) => [gate, ...c];
const answerOf = (r: ReturnType<typeof read>) => {
	if (!("answer" in r)) throw new Error(`no answer: ${JSON.stringify(r)}`);
	return r.answer;
};

describe("readGateAnswer", () => {
	it("👍 approves, by the reactor, adapter forge", () => {
		const a = answerOf(read({ reactions: [react("+1", "w")] }));
		expect(a).toMatchObject({ status: "answered", outcome: "approved", by: "w", adapter: "forge", notes: "", at: NOW.toISOString(), reactors: ["w"], replies: [] });
		expect(a.choice).toBeUndefined();
		expect(a.answerComment).toBeUndefined();
	});

	it("👍 with a reply → approved_with_notes, answerComment is the first reply", () => {
		const r = comment("c1", "w", "Also log the user id.");
		const a = answerOf(read({ comments: withGate(r), reactions: [react("+1", "w")] }));
		expect(a).toMatchObject({ outcome: "approved_with_notes", notes: "Also log the user id.", answerComment: { id: "c1", author: "w" } });
	});

	it("reply + 👎 → changes_requested with items", () => {
		const r = comment("c1", "w", "C1: limit per API key instead");
		const a = answerOf(read({ comments: withGate(r), reactions: [react("-1", "w")] }));
		expect(a).toMatchObject({ outcome: "changes_requested", notes: "C1: limit per API key instead", replies: [{ id: "c1", author: "w", items: ["C1"] }] });
	});

	it("waiting rows", () => {
		const reply = comment("c1", "w", "C1: x");
		expect(read({ comments: withGate(reply) })).toEqual({ waiting: "replies-without-reaction" });
		expect(read({ reactions: [react("-1", "w")] })).toEqual({ waiting: "thumbs-down-without-reply" });
		expect(read({ reactions: [react("+1", "w"), react("-1", "w2")], comments: withGate(reply) })).toEqual({ waiting: "both-reactions" });
		expect(read({ reactions: [react("hooray", "w"), react("eyes", "w")] })).toEqual({});
		expect(read({ reactions: [react("+1", "r")] })).toEqual({});
	});

	it("plugin login counts for replies and reactions", () => {
		const r = comment("c1", "plugin", "looks wrong");
		expect(answerOf(read({ comments: withGate(r), reactions: [react("-1", "plugin")] })).outcome).toBe("changes_requested");
		expect(answerOf(read({ reactions: [react("+1", "plugin")] })).outcome).toBe("approved");
	});

	it("bot comment is no reply", () => {
		const a = answerOf(read({ comments: withGate(comment("c1", "ci-bot[bot]", "build ok")), reactions: [react("+1", "w")] }));
		expect(a).toMatchObject({ outcome: "approved", notes: "" });
	});

	it("an edited reply is read as it is now", () => {
		const r = comment("c1", "w", "C1: limit per API key instead");
		expect(read({ comments: withGate(comment("c1", "w", "looking at it now")) })).toEqual({ waiting: "replies-without-reaction" });
		expect(answerOf(read({ comments: withGate(r), reactions: [react("-1", "w")] })).notes).toBe("C1: limit per API key instead");
	});

	it("item prefix rules", () => {
		const r = comment("c1", "w", "c2: ok\nF9: what?\nC1 looks fine");
		const a = answerOf(read({ comments: withGate(r), reactions: [react("+1", "w")] }));
		expect(a.replies[0]?.items).toEqual(["C2"]);
		expect(a.notes).toBe("c2: ok\nF9: what?\nC1 looks fine");
	});

	it("a quoted marker still counts; own markers and commands do not", () => {
		const quote = comment("c1", "w", `> ${MARKER}\nplease split U2`);
		expect(answerOf(read({ comments: withGate(quote), reactions: [react("+1", "w")] })).outcome).toBe("approved_with_notes");
		const surface = comment("c2", "w", "<!-- livespec:surface:status -->\nx");
		const cmd = comment("c3", "w", "/livespec approve");
		expect(answerOf(read({ comments: withGate(surface, cmd), reactions: [react("+1", "w")] })).outcome).toBe("approved");
	});

	it("comments before the gate are ignored", () => {
		const early = comment("c0", "w", "early", "2026-01-01T09:00:00Z");
		expect(answerOf(read({ comments: [early, gate], reactions: [react("+1", "w")] })).outcome).toBe("approved");
	});

	it("two replies keep creation order and union items", () => {
		const a = answerOf(read({ comments: withGate(comment("c1", "w", "F1: fine"), comment("c2", "w2", "C2: please add a test")), reactions: [react("+1", "w")] }));
		expect(a.notes).toBe("F1: fine\n\nC2: please add a test");
		expect(a.replies.flatMap((r) => r.items)).toEqual(["F1", "C2"]);
	});

	it("recommended choice rides on 👍", () => {
		expect(answerOf(read({ recommended: "waive", reactions: [react("+1", "w")] })).choice).toBe("waive");
		expect(answerOf(read({ recommended: "accept", reactions: [react("+1", "w")] })).choice).toBe("accept");
	});

	it("by is the first counted reaction in forge order", () => {
		const a = answerOf(read({ reactions: [react("eyes", "r"), react("+1", "w2"), react("+1", "w")] }));
		expect(a.by).toBe("w2");
	});

	describe("quiet period", () => {
		const q = 120000;
		it("young 👍 waits", () => {
			expect(read({ quietMs: q, now: new Date("2026-01-01T10:01:00Z"), reactions: [react("+1", "w")] })).toEqual({ waiting: "quiet-period" });
		});
		it("later reply counts as notes", () => {
			const r = comment("c1", "w", "log the user id", "2026-01-01T10:01:30Z");
			const a = answerOf(read({ quietMs: q, now: new Date("2026-01-01T10:03:00Z"), comments: withGate(r), reactions: [react("+1", "w")] }));
			expect(a).toMatchObject({ outcome: "approved_with_notes", notes: "log the user id" });
		});
		it("👎 then reply", () => {
			const r = comment("c1", "w", "split U2", "2026-01-01T10:01:30Z");
			const a = answerOf(read({ quietMs: q, now: new Date("2026-01-01T10:03:00Z"), comments: withGate(r), reactions: [react("-1", "w")] }));
			expect(a.outcome).toBe("changes_requested");
		});
		it("quietMs 0 counts a fresh reaction", () => {
			expect(answerOf(read({ now: new Date("2026-01-01T10:00:59Z"), reactions: [react("+1", "w")] })).outcome).toBe("approved");
		});
	});
});

describe("lateComments", () => {
	it("only comments after the result and before the next gate", () => {
		const before = comment("a", "w", "x", "2026-01-01T10:59:59Z");
		const late = comment("b", "w", "wait", "2026-01-01T11:00:01Z");
		const next = comment("n", "plugin", "<!-- livespec:gate:plan.def5678 -->", "2026-01-01T11:30:00Z");
		const afterNext = comment("c", "w", "y", "2026-01-01T11:31:00Z");
		expect(lateComments({ gate, resultAt: "2026-01-01T11:00:00Z", next, comments: [gate, before, late, next, afterNext] }).map((c) => c.id)).toEqual(["b"]);
	});

	it("excludes livespec-marked comments, keeps plain ones", () => {
		const marked = comment("m", "w", "<!-- livespec:surface:status -->\nx", "2026-01-01T11:00:02Z");
		const plain = comment("p", "ci-bot[bot]", "build ok", "2026-01-01T11:00:03Z");
		expect(lateComments({ gate, resultAt: "2026-01-01T11:00:00Z", comments: [gate, marked, plain] }).map((c) => c.id)).toEqual(["p"]);
	});
});
