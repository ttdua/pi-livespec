import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseChange, serializeChange } from "../../src/core/change.ts";

const fixture = readFileSync(new URL("../fixtures/change-body.md", import.meta.url), "utf8");
const original = readFileSync(new URL("../fixtures/change-body-original.md", import.meta.url), "utf8");

describe("change", () => {
	it("example body round trip", () => {
		expect(serializeChange(parseChange(original))).toBe(original);
		const u = parseChange(original).units.find((x) => x.id === "U3");
		expect(u).toMatchObject({
			title: "Rate limit per IP",
			covers: ["rate-limit/Requirement: Per-IP cap"],
			difficulty: "medium",
			tags: ["security", "api"],
			files: ["src/middleware/ratelimit.ts", "test/ratelimit.test.ts"],
			depends: ["U1"],
			verify: "npm test -- ratelimit",
			done: false,
		});
		expect(u?.block?.at(-1)).toBe("Verify: `npm test -- ratelimit`");
		expect(u?.doneMeans).toEqual([{ label: "cap", text: "the 101st request within 60 s from one IP gets 429" }]);
		expect(u?.scenarios).toEqual([{ label: "cap", ref: "test/ratelimit.test.ts › rejects 101st request" }]);
	});

	it("a done-means item is not mistaken for the status line", () => {
		const c = parseChange("## Units\n### U1 — a\nDone means:\n- [x] shipped\nVerify: `npm test`\n");
		expect(c.units[0]).toMatchObject({ done: false, block: ["### U1 — a", "Done means:", "- [x] shipped", "Verify: `npm test`"] });
		expect(c.units[0]?.doneMeans).toEqual([{ label: "x", text: "shipped" }]);
	});

	it("keeps malformed status lines tolerant, with raw text exposed", () => {
		const c = parseChange("## Units\n### U1 — a\n- [ ] done\n\n### U2 — b\n- [x] pending\n");
		expect(c.units[0]).toMatchObject({ done: false, block: ["### U1 — a"] });
		expect(c.units[1]).toMatchObject({ done: true, block: ["### U2 — b"] });
	});

	it("round trips CRLF, empty and unterminated last unit", () => {
		const crlf = fixture.replace(/\n/g, "\r\n");
		expect(serializeChange(parseChange(crlf))).toBe(crlf);
		expect(serializeChange(parseChange(""))).toBe("");
		const cut = fixture.slice(0, fixture.indexOf("\n## Durable docs")).trimEnd();
		const c = parseChange(cut);
		expect(serializeChange(c)).toBe(cut);
		expect(c.units[1]?.done).toBe(false);
		expect(c.units[1]?.block?.at(-1)).toBe("Verify: `npm test -- ratelimit`");
	});

	it("optional ownership lines", () => {
		const c = parseChange("Base: abc\nBranch: livespec/x\nCapabilities: new [], modified []\n\n## Units\n");
		expect(c.header.initiative).toBeUndefined();
		expect(c.header.depends).toBeUndefined();
		expect(c.header.pr).toBeUndefined();
		expect(c.header.base).toBe("abc");
		const full = parseChange(fixture);
		expect(full.header.initiative).toBe("#12");
		expect(full.header.depends).toEqual(["#34"]);
		expect(full.header.pr).toBe("#41");
		expect(full.header.branch).toBe("livespec/per-ip-cap");
		expect(full.header.productImpact).toBe("none — internal limit only");
	});

	it("capabilities line", () => {
		expect(parseChange(fixture).header.capabilities).toEqual({ new: [], modified: ["rate-limit"] });
	});

	it("unknown section kept", () => {
		const text = `${fixture}\n## Notes\nFree text.\n`;
		const c = parseChange(text);
		expect(serializeChange(c)).toBe(text);
		expect(c.units).toHaveLength(2);
		expect(c.durableDocs).toHaveLength(5);
		expect(c.durableDocs[0]).toEqual({ file: "specs/<capability>/spec.md", status: "updated" });
	});

	it("open and answered questions", () => {
		const [q1, q2] = parseChange(fixture).questions;
		expect(q1).toMatchObject({ id: "Q1", kind: "blocking", checked: false });
		expect(q1?.answer).toBeUndefined();
		expect(q2).toMatchObject({ id: "Q2", kind: "non-blocking", checked: true, answer: "yes" });
		expect(q2?.text).toBe("Should the window be configurable?");
	});

	it("example unit fields", () => {
		const u = parseChange(fixture).units.find((x) => x.id === "U3");
		expect(u).toMatchObject({
			title: "Rate limit per IP",
			covers: ["rate-limit/Requirement: Per-IP cap"],
			difficulty: "medium",
			tags: ["security", "api"],
			files: ["src/middleware/ratelimit.ts", "test/ratelimit.test.ts"],
			depends: ["U1"],
			verify: "npm test -- ratelimit",
			done: false,
		});
		expect(u?.doneMeans).toEqual([{ label: "cap", text: "the 101st request within 60 s from one IP gets 429" }]);
		expect(u?.scenarios).toEqual([{ label: "cap", ref: "test/ratelimit.test.ts › rejects 101st request" }]);
	});

	it("depends dash", () => {
		const u = parseChange(fixture).units.find((x) => x.id === "U1");
		expect(u?.depends).toEqual([]);
		expect(u?.done).toBe(true);
		expect(u?.tags).toEqual([]);
	});

	it("kind refactor", () => {
		const text = fixture.replace("Verify: `npm test -- ratelimit`\n", "Verify: `npm test -- ratelimit`\nKind: refactor\n");
		expect(parseChange(text).units[1]?.kind).toBe("refactor");
	});

	it("Fixes parses into fixes and the block round trips", () => {
		const line = "Fixes: finding:fs~ab12cd34:0, finding:fs~ab12cd34:1";
		const text = fixture.replace("Verify: `npm test -- ratelimit`\n", `Verify: \`npm test -- ratelimit\`\n${line}\n`);
		const c = parseChange(text);
		expect(c.units[1]?.fixes).toEqual(["finding:fs~ab12cd34:0", "finding:fs~ab12cd34:1"]);
		expect(c.units[0]?.fixes).toEqual([]);
		expect(serializeChange(c)).toBe(text);
	});

	it("tolerates missing fields", () => {
		const c = parseChange("## Units\n### U10 — Bare\nCovers: a/Requirement: b\n");
		const u = c.units[0];
		expect(u?.id).toBe("U10");
		expect(u?.files).toEqual([]);
		expect(u?.verify).toBeUndefined();
		expect(u?.difficulty).toBeUndefined();
		expect(u?.block).toEqual(["### U10 — Bare", "Covers: a/Requirement: b"]);
	});
});

describe("what-and-why body", () => {
	it("a legacy body with Proposal, Questions and Units still parses", () => {
		const c = parseChange(fixture);
		expect(c.units.length).toBeGreaterThan(0);
		expect(c.questions.length).toBeGreaterThan(0);
		expect(c.statusRegion).toBeUndefined();
		expect(serializeChange(c)).toBe(fixture);
	});

	it("finds the status region and still reads the ownership lines", () => {
		const body = "Depends: —\nCapabilities: new [], modified [a]\n<!-- livespec:status -->\n> x\n<!-- /livespec:status -->\n\n## Why\n";
		const c = parseChange(body);
		expect(c.statusRegion).toEqual({ start: 2, end: 4 });
		expect(c.header.capabilities).toEqual({ new: [], modified: ["a"] });
		expect(serializeChange(c)).toBe(body);
	});
});
