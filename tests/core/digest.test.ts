import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Unit, parseChange, serializeChange } from "../../src/core/change.ts";
import { unitDigest } from "../../src/core/digest.ts";
import { unitFromBlock } from "../../src/core/unit-parse.ts";

const fixture = readFileSync(new URL("../fixtures/change-body.md", import.meta.url), "utf8");
const digestOf = (text: string, id = "U3") => {
	const u = parseChange(text).units.find((x) => x.id === id);
	if (!u) throw new Error("no unit");
	return unitDigest(u);
};

describe("digest", () => {
	it("stable under reserialization", () => {
		expect(digestOf(serializeChange(parseChange(fixture)))).toBe(digestOf(fixture));
		expect(digestOf(fixture)).toMatch(/^[0-9a-f]{64}$/);
	});

	it("difficulty and tags excluded", () => {
		const a = fixture.replace("Difficulty: medium", "Difficulty: high");
		const b = fixture.replace("Tags: [security, api]", "Tags: [other]");
		expect(digestOf(a)).toBe(digestOf(fixture));
		expect(digestOf(b)).toBe(digestOf(fixture));
	});

	it("status excluded", () => {
		expect(digestOf(fixture.replace("Verify: `npm test -- ratelimit`\n- [ ] pending", "Verify: `npm test -- ratelimit`\n- [x] done"))).toBe(digestOf(fixture));
	});

	it("contract change alters digest", () => {
		expect(digestOf(fixture.replace("gets 429", "gets 503"))).not.toBe(digestOf(fixture));
		expect(digestOf(fixture.replace("Depends: U1", "Depends: —"))).not.toBe(digestOf(fixture));
		expect(digestOf(fixture.replace("Verify: `npm test -- ratelimit`", "Verify: `npm test -- ratelimit`\nKind: refactor"))).not.toBe(digestOf(fixture));
	});

	it("whitespace normalization", () => {
		const messy = fixture.replace(/\n/g, "  \r\n");
		expect(digestOf(messy)).toBe(digestOf(fixture));
	});

	it("unitFromBlock gives the digest of the body-parsed unit, with and without Fixes", () => {
		const bodyUnit = (text: string) => parseChange(text).units.find((x) => x.id === "U3") as Unit;
		const blockOf = (text: string) => {
			const lines = text.split("\n");
			const start = lines.findIndex((l) => l.startsWith("### U3"));
			const status = lines.findIndex((l, i) => i > start && l === "- [ ] pending");
			return { title: (lines[start] as string).replace(/^### U3 — /, ""), block: lines.slice(start + 1, status) };
		};
		for (const text of [fixture, fixture.replace("Depends: U1", "Depends: U1\nFixes: finding:r1:0")]) {
			const { title, block } = blockOf(text);
			const u = unitFromBlock("U3", title, block);
			expect(unitDigest(u)).toBe(unitDigest(bodyUnit(text)));
			expect(u.done).toBe(false);
			expect(u.doneMeans).toEqual([{ label: "cap", text: "the 101st request within 60 s from one IP gets 429" }]);
		}
		expect(unitFromBlock("U3", "t", ["Depends: —"]).depends).toEqual([]);
	});
});
