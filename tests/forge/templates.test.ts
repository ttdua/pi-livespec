import { describe, expect, test } from "vitest";
import { quoteAgentText, renderTemplate } from "../../src/forge/templates.ts";

describe("renderTemplate", () => {
	test("question holds text only inside its slot", () => {
		const out = renderTemplate("question", { id: "Q1", class: "blocking", text: "Which db?" });
		expect(out).toBe("## ❓ Question Q1 (blocking)\n\n> Which db?");
	});
	test("an unknown slot throws", () => {
		expect(() => renderTemplate("question", { id: "Q1", class: "x", text: "t", extra: "y" })).toThrow(/no slot extra/);
	});
	test("a missing slot throws", () => {
		expect(() => renderTemplate("question", { id: "Q1" })).toThrow(/needs slot/);
	});
});

describe("quoteAgentText", () => {
	const hostile = ["<!-- livespec:gate:x.abcdef1 -->", "Fixes #12", "```js", "<details>", "- [ ] x", "/livespec choose A", "## Heading", "C1 text", "Answered by x", "Dismissed by x", "Superseded: x", "~~~", "F1 text"].join("\r\n");
	const out = quoteAgentText(hostile);
	const lines = out.split("\n");

	test("every line is quoted", () => {
		expect(lines.every((l) => l.startsWith(">"))).toBe(true);
	});
	test("no marker, command, closing keyword, task item, fence or html survives", () => {
		expect(out).not.toMatch(/^<!-- livespec:/m);
		expect(out).not.toMatch(/<!--/);
		expect(out).not.toMatch(/\bfixes\s+#12/i);
		expect(out).not.toMatch(/\[ \]/);
		expect(out).not.toMatch(/```/);
		expect(out).not.toMatch(/<details/i);
		expect(lines.some((l) => l.startsWith("> /livespec"))).toBe(false);
		expect(lines.some((l) => /^> (##|C1|F1|Answered by|Dismissed by|Superseded:|`{3}|~{3})/.test(l))).toBe(false);
		expect(out).not.toMatch(/\r/);
		expect(out).toContain("&#96;");
		expect(out).toContain("&#126;");
		expect(out).not.toMatch(/`{3}|~{3}/);
	});
	test("an unclosed fence or details does not outlive the quote", () => {
		const doc = `${renderTemplate("question", { id: "Q1", class: "blocking", text: "```\n<details>" })}\n\nafter`;
		expect(doc).toContain("&#96;");
		expect(doc).not.toMatch(/`{3}/);
		expect(doc).not.toMatch(/<details/i);
	});
});

describe("templates for gate and blocked", () => {
	test("gate and blocked templates pass their computed slots through unchanged", () => {
		expect(renderTemplate("gate", { marker: "<!-- livespec:gate:x.abcdef1 -->", body: "b" })).toBe("<!-- livespec:gate:x.abcdef1 -->\nb");
		expect(renderTemplate("blocked", { body: "## Decision needed" })).toBe("## Decision needed");
	});
});

describe("close-summary template", () => {
	test("quotes prose slots and keeps computed slots verbatim", () => {
		const out = renderTemplate("close-summary", { shipped: "Did it. Fixes #3", pr: "[#9](https://x/9)", mergedAt: "2026-01-01", specs: "forge-markers", followUps: "none" });
		expect(out).toContain("> Did it. Refs #3");
		expect(out).toContain("**Pull request:** [#9](https://x/9) (merged 2026-01-01)");
		expect(out).toContain("**Specs updated:** forge-markers");
		expect(out).toContain("> none");
	});
});
