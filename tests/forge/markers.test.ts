import { describe, expect, it } from "vitest";
import { ForgeError } from "../../src/forge/errors.ts";
import {
	assertOwnMarkedComment,
	filterMarked,
	isOwnMarked,
	parseGateComment,
	parseMarked,
	parseSurface,
	readMarkedComments,
	registerKind,
	writeMarked,
	writeSurface,
} from "../../src/forge/markers.ts";
import type { Comment, Forge, Version } from "../../src/forge/types.ts";

const VERSION = "gh:2026-11-14T10:00:00Z:x" as Version;

function comment(id: string, author: string, body: string): Comment {
	return { id, author, body, createdAt: "2026-11-14T10:00:00Z", updatedAt: "2026-11-14T10:00:00Z", version: VERSION };
}

/** Stub forge: only the members the marker API calls. */
function stubForge(login: string, comments: Comment[]): Forge {
	return {
		whoami: async () => ({ login }),
		listComments: async () => comments,
	} as unknown as Forge;
}

describe("writeMarked", () => {
	it("starts with the marker line and carries one fenced yaml block", () => {
		const body = writeMarked("stale", "u1", { ok: true });
		const lines = body.split("\n");
		expect(lines[0]).toBe("<!-- livespec:stale:u1 -->");
		expect(body.match(/```yaml/g)).toHaveLength(1);
		expect(body).toContain("```yaml\nok: true\n```");
	});

	it("throws for an unregistered kind", () => {
		expect(() => writeMarked("no-such-kind", "u1", {})).toThrow(/no-such-kind/);
	});

	it.each([
		["colon in kind", "review:lane"],
		["space in kind", "review lane"],
		["newline in kind", "review\nlane"],
	])("rejects a kind with %s", (_label, kind) => {
		expect(() => registerKind(kind)).toThrow(/kind/);
	});

	it.each([
		["colon in id", "u:1"],
		["space in id", "u 1"],
		["newline in id", "u\n1"],
		["empty id", ""],
	])("rejects an id with %s", (_label, id) => {
		expect(() => writeMarked("stale", id, {})).toThrow(/id/);
	});

	it("throws for data that cannot be serialized", () => {
		expect(() => writeMarked("stale", "u1", undefined)).toThrow(/serializ/);
	});
});

describe("round trip", () => {
	it("parses back the data that was written", () => {
		const data = { phase: "apply", items: [1, 2], nested: { a: "b" } };
		const parsed = parseMarked(writeMarked("gate", "g1", data));
		expect(parsed).toEqual({ kind: "gate", id: "g1", data });
	});

	it("returns null for a body without a marker", () => {
		expect(parseMarked("just a plain comment")).toBeNull();
	});
});

describe("token round trip", () => {
	it("keeps kind and id when a registered kind and a dotted id are written and parsed", () => {
		registerKind("review-lane");
		const parsed = parseMarked(writeMarked("review-lane", "r.1_a-b", { lane: "a" }));
		expect(parsed).toEqual({ kind: "review-lane", id: "r.1_a-b", data: { lane: "a" } });
	});
});

describe("registerKind", () => {
	it("makes a new kind writable", () => {
		registerKind("review-lane");
		const body = writeMarked("review-lane", "r1", { lane: "a" });
		expect(body.split("\n")[0]).toBe("<!-- livespec:review-lane:r1 -->");
	});
});

describe("core kinds", () => {
	const CORE = [
		"gate",
		"amendment",
		"question",
		"stale",
		"incomplete",
		"stuck",
	];

	it.each(CORE)("writes and parses back the %s kind", (kind) => {
		const data = { kind, value: 1 };
		expect(parseMarked(writeMarked(kind, "k1", data))).toEqual({ kind, id: "k1", data });
	});
});

describe("ledger kinds", () => {
	const LEDGER = ["decision", "dispatch", "finding-summary", "receipt", "unit-start", "counter"];

	it.each(LEDGER)("Ledger kind refused: %s cannot be written or registered", (kind) => {
		expect(() => writeMarked(kind, "u1", {})).toThrow(/live in the ledger/);
		expect(() => registerKind(kind)).toThrow(/live in the ledger/);
	});

	it("Old receipt comment: own ledger-kind comments are dropped with one warning per kind", async () => {
		const body = (id: string) => `<!-- livespec:receipt:${id} -->\n\`\`\`yaml\nok: true\n\`\`\``;
		const comments = [comment("c1", "naicoi", body("u1")), comment("c2", "naicoi", body("u2")), comment("c3", "naicoi", writeMarked("gate", "g1", {}))];
		const result = await readMarkedComments(stubForge("naicoi", comments), 7);
		expect(result.comments.map((c) => c.kind)).toEqual(["gate"]);
		expect(result.warnings).toEqual(["ignored 2 receipt comments: receipt records live in the ledger"]);
	});
});

describe("readMarkedComments", () => {
	it("returns the current account's marked comments with parsed data", async () => {
		const own = comment("c1", "naicoi", writeMarked("stale", "u1", { n: 1 }));
		const result = await readMarkedComments(stubForge("naicoi", [own]), 7);
		expect(result.comments).toEqual([
			{ ref: "c1", source: "forge", kind: "stale", id: "u1", author: "naicoi", data: { n: 1 }, createdAt: "2026-11-14T10:00:00Z" },
		]);
		expect(result.warnings).toEqual([]);
	});

	it("ignores a foreign marked comment and warns with its author", async () => {
		const foreign = comment("c2", "mallory", writeMarked("gate", "g1", { approved: true }));
		const result = await readMarkedComments(stubForge("naicoi", [foreign]), 7);
		expect(result.comments).toEqual([]);
		expect(result.warnings).toHaveLength(1);
		expect(result.warnings[0]).toContain("mallory");
	});

	it("ignores a plain comment without a warning", async () => {
		const plain = comment("c3", "naicoi", "looks good to me");
		const result = await readMarkedComments(stubForge("naicoi", [plain]), 7);
		expect(result.comments).toEqual([]);
		expect(result.warnings).toEqual([]);
	});
});

describe("assertOwnMarkedComment", () => {
	it("accepts a marked comment written by the current account", async () => {
		const own = comment("c1", "naicoi", writeMarked("stale", "u1", {}));
		await expect(assertOwnMarkedComment(stubForge("naicoi", []), own)).resolves.toBeUndefined();
	});

	it("refuses a comment written by another account with ForgeError", async () => {
		const foreign = comment("c2", "mallory", writeMarked("stale", "u1", {}));
		const error = await assertOwnMarkedComment(stubForge("naicoi", []), foreign).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ForgeError);
	});

	it("refuses a plain comment even from the current account", async () => {
		const plain = comment("c3", "naicoi", "hand-written note");
		await expect(assertOwnMarkedComment(stubForge("naicoi", []), plain)).rejects.toBeInstanceOf(ForgeError);
	});
});

describe("surface markers", () => {
	const surface = writeSurface("status", "# Status\n\n- U1 done");

	it("Not a record: an own surface comment is not returned and raises no warning", () => {
		const result = filterMarked([comment("s1", "naicoi", surface)], "naicoi");
		expect(result.comments).toEqual([]);
		expect(result.warnings).toEqual([]);
	});

	it("Foreign surface comment ignored: no record and no warning", () => {
		const result = filterMarked([comment("s2", "mallory", surface)], "naicoi");
		expect(result.comments).toEqual([]);
		expect(result.warnings).toEqual([]);
	});

	it("Edit allowed: assertOwnMarkedComment resolves for an own surface comment and rejects a foreign one", async () => {
		await expect(assertOwnMarkedComment(stubForge("naicoi", []), comment("s1", "naicoi", surface))).resolves.toBeUndefined();
		await expect(assertOwnMarkedComment(stubForge("naicoi", []), comment("s2", "mallory", surface))).rejects.toBeInstanceOf(ForgeError);
	});

	it("Nested marker refused: a line starting with the marker prefix throws", () => {
		expect(() => writeSurface("status", "a\n<!-- livespec:gate:plan -->")).toThrow();
	});

	it("round trip: parseSurface returns the name", () => {
		expect(parseSurface(writeSurface("status", "x"))).toBe("status");
	});

	it("parseMarked of a surface body is null", () => {
		expect(parseMarked(writeSurface("status", "x"))).toBeNull();
	});
});

describe("prose gate comment", () => {
	const PROSE = "<!-- livespec:gate:define.a1b2c3d -->\n## 🚦 Define gate — waiting for you";
	const YAML = "\n```yaml\na: 1\n```";

	it("is not a record, with or without a yaml block", () => {
		expect(parseMarked(PROSE)).toBeNull();
		expect(parseMarked(PROSE + YAML)).toBeNull();
	});

	it("parses target, head7, state and items", () => {
		expect(parseGateComment(PROSE)).toEqual({ target: "define", head7: "a1b2c3d", state: "pending", items: [] });
		expect(parseGateComment(PROSE.replace("🚦 Define gate — waiting for you", "✏️ Define gate — changes requested"))?.state).toBe("changes");
		expect(parseGateComment(PROSE.replace("🚦", "✅"))?.state).toBe("approved");
		expect(parseGateComment(PROSE.replace("🚦", "⚪"))?.state).toBe("superseded");
	});

	it("takes items only from table rows and bold list items", () => {
		const body = `${PROSE}\n\n| F1 | x |\n- **C1** text\nsee C2 and F3 here`;
		expect(parseGateComment(body)?.items).toEqual(["F1", "C1"]);
	});

	it("a legacy gate record stays a record and is not a prose gate", () => {
		const body = "<!-- livespec:gate:plan.req1 -->\n```yaml\na: 1\n```";
		expect(parseMarked(body)).toEqual({ kind: "gate", id: "plan.req1", data: { a: 1 } });
		expect(parseGateComment(body)).toBeNull();
	});

	it("filterMarked warns for a foreign one and drops an own one", () => {
		const foreign = filterMarked([comment("g1", "mallory", PROSE)], "naicoi");
		expect(foreign.comments).toEqual([]);
		expect(foreign.warnings).toHaveLength(1);
		expect(filterMarked([comment("g2", "naicoi", PROSE)], "naicoi")).toEqual({ comments: [], warnings: [] });
	});

	it("isOwnMarked is true for an own prose gate comment only", () => {
		expect(isOwnMarked(PROSE, "naicoi", "naicoi")).toBe(true);
		expect(isOwnMarked(PROSE, "mallory", "naicoi")).toBe(false);
	});

	it("gate ledger kinds cannot be written or registered", () => {
		expect(() => writeMarked("gate-result", "x", {})).toThrow();
		expect(() => registerKind("gate-answer")).toThrow();
	});
});

describe("migrated ledger-kind comments", () => {
	const body = (id: string) => `<!-- livespec:receipt:${id} -->\n\`\`\`yaml\nok: true\n\`\`\``;

	it("Migrated comment: ignored without a warning when an entry holds its id in from", () => {
		const result = filterMarked([comment("501", "naicoi", body("u1"))], "naicoi", new Set(["501"]));
		expect(result.comments).toEqual([]);
		expect(result.warnings).toEqual([]);
	});

	it("only the migrated comment is skipped; an unmigrated one still warns", () => {
		const result = filterMarked([comment("501", "naicoi", body("u1")), comment("502", "naicoi", body("u2"))], "naicoi", new Set(["501"]));
		expect(result.warnings).toEqual(["ignored 1 receipt comments: receipt records live in the ledger"]);
	});
});
