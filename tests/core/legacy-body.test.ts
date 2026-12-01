import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changeBody } from "../../src/core/change-body.ts";
import { parseChange } from "../../src/core/change.ts";
import { isLegacyBody } from "../../src/core/legacy-body.ts";

const legacy = readFileSync(new URL("../fixtures/change-body.md", import.meta.url), "utf8");

describe("isLegacyBody", () => {
	it("is true for a body with ## Units or ## Questions", () => {
		expect(isLegacyBody(legacy)).toBe(true);
		expect(isLegacyBody("## Questions\n- [ ] Q1 (blocking): a\n")).toBe(true);
		expect(isLegacyBody("## Units\n")).toBe(true);
	});

	it("is false for a new body, and for a mention inside prose", () => {
		expect(isLegacyBody(changeBody({ depends: [], proposal: "See ## Units later" }))).toBe(false);
	});

	it("a legacy body still parses its units and questions", () => {
		const c = parseChange(legacy);
		expect(c.units.length).toBeGreaterThan(0);
		expect(c.questions.length).toBeGreaterThan(0);
	});
});
