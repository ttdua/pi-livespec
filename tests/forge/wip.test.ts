import { describe, expect, it } from "vitest";
import { WIP_PREFIX, isWipTitle, stripWip } from "../../src/forge/wip.ts";

describe("wip title", () => {
	it("recognises the prefixes, case-insensitive", () => {
		expect(isWipTitle("WIP: x")).toBe(true);
		expect(isWipTitle("[wip] x")).toBe(true);
		expect(isWipTitle("wip: x")).toBe(true);
	});

	it("does not match words that start with wip", () => {
		expect(isWipTitle("Wipe")).toBe(false);
		expect(isWipTitle("x WIP: y")).toBe(false);
	});

	it("strips the marker and the spaces after it", () => {
		expect(stripWip("WIP:  Rate limit")).toBe("Rate limit");
		expect(stripWip("[WIP]Rate limit")).toBe("Rate limit");
		expect(stripWip("Rate limit")).toBe("Rate limit");
	});

	it("prefix is the one the adapters add", () => {
		expect(WIP_PREFIX).toBe("WIP: ");
		expect(isWipTitle(`${WIP_PREFIX}t`)).toBe(true);
	});
});
