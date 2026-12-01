import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TickError, tickChange, untickChange } from "../../src/core/tick.ts";

const initiative = readFileSync(new URL("../fixtures/initiative-body.md", import.meta.url), "utf8");

function diffLines(a: string, b: string): number[] {
	const x = a.split("\n");
	const y = b.split("\n");
	expect(y).toHaveLength(x.length);
	return x.flatMap((l, i) => (l === y[i] ? [] : [i]));
}

describe("tick", () => {
	it("tick one change line", () => {
		const out = tickChange(initiative, 34);
		const d = diffLines(initiative, out);
		expect(d).toHaveLength(1);
		expect(out.split("\n")[d[0] as number]).toBe("- [x] #34 add-request-context — Depends: —");
		expect(untickChange(out, 34)).toBe(initiative);
		expect(() => tickChange(out, 34)).toThrow(TickError);
	});

	it("missing change", () => {
		expect(() => tickChange(initiative, 99)).toThrow(TickError);
	});
});
