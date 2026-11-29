import { describe, expect, test } from "vitest";
import { parseChange } from "../../src/core/change.ts";
import { renderPullRequest, renderStatus, surfaceInput } from "../../src/ship/pr-surface.ts";
import { FIXTURE_BODY, stateFor } from "../helpers/change-state.ts";
import { readGfm } from "../helpers/gfm.ts";

const withBody = (text: string) => stateFor("build", { change: parseChange(text) }, text);
const render = (text: string) => renderPullRequest(surfaceInput(withBody(text))).body;
const proposal = (p: string): string => render(FIXTURE_BODY.replace("Limit each client IP.", p));

/** U1 and U3 are the units of the fixture. */
function expectStructure(body: string): void {
	const facts = readGfm(body);
	expect(facts.tasks).toHaveLength(2);
	expect(facts.details).toBe(2);
	expect(facts.summaries).toBe(2);
	expect(facts.comments).toBe(0);
	expect(facts.balanced).toBe(true);
	expect(facts.fences).toEqual([]);
	expect(facts.refs).toEqual(["Refs #7"]);
}

describe("GFM structure of the body", () => {
	test("the plain body has the expected structure", () => expectStructure(render(FIXTURE_BODY)));

	test.each([
		["unclosed yaml fence", "Intro\n```yaml"],
		["unclosed tilde fence", "Intro\n~~~"],
		["fence in a quote", "Intro\n> ```yaml"],
		["fence in a list item", "Intro\n- ```yaml"],
		["indented fence", "Intro\n   ```"],
		["task with 1 space", "Intro\n * [ ] sneaky"],
		["task with 3 spaces", "Intro\n   * [ ] sneaky"],
		["task with 0 spaces", "Intro\n+ [x] sneaky"],
		["ordered task", "Intro\n1) [ ] sneaky"],
		["nested task", "Intro\n- - [ ] sneaky"],
		["quoted task", "Intro\n> - [ ] sneaky"],
		["details open", "Intro <details><summary>x</summary>"],
		["details close", "Intro </details>"],
		["html comment", "Intro <!-- unclosed"],
		["raw html block", "<pre>\nIntro"],
		["marker line", "Intro\n<!-- livespec:gate:x -->"],
	])("%s in the Proposal", (_name, text) => expectStructure(proposal(text)));

	test.each([
		["unclosed fence in a unit title", FIXTURE_BODY.replace("Rate limit per IP", "x ```yaml")],
		["task in a unit title", FIXTURE_BODY.replace("Rate limit per IP", "- [ ] x")],
		["details in a unit title", FIXTURE_BODY.replace("Rate limit per IP", "</details><details>")],
		["fence in Verify", FIXTURE_BODY.replace("`npm test -- ratelimit`", "```yaml")],
	])("%s", (_name, text) => expectStructure(render(text)));

	test("durable docs and review input cannot swallow the footer", () => {
		const input = { ...surfaceInput(withBody(FIXTURE_BODY)), durableDocs: "| a | b |\n```yaml\n- [ ] x", review: "Round 1\n~~~\n<details>" };
		const facts = readGfm(renderPullRequest(input).body);
		expect(facts.tasks).toHaveLength(2);
		expect(facts.balanced).toBe(true);
		expect(facts.fences).toEqual([]);
		expect(facts.details).toBe(2);
		expect(facts.refs).toEqual(["Refs #7"]);
	});

	test("the helper itself sees an unclosed fence", () => {
		const facts = readGfm("a\n```yaml\n- [ ] x\nRefs #1");
		expect(facts).toMatchObject({ balanced: false, fences: ["yaml"], tasks: [], refs: [] });
	});
});

describe("M5 status table labels", () => {
	test("a bracket in a check name or a receipt ref cannot start a link", () => {
		const state = withBody(FIXTURE_BODY);
		state.evidence.receipts = { U1: [{ unit: "U1", commits: ["a1b2c3d"], commentId: "r[x](http://evil)" } as never] };
		const out = renderStatus(surfaceInput(state, { state: "success", checks: [{ name: "a[b](http://evil)", state: "success" }, { name: "c[d", state: "success", url: "https://ci/1" }] }));
		const row = out.split("\n").find((l) => l.startsWith("| U1"))!;
		expect(row).not.toContain("](http://evil)");
		expect(row).toContain("a&#91;b&#93;");
		expect(row).toContain("r&#91;x&#93;");
		expect(row).toContain("[c&#91;d](https://ci/1)");
	});
});

describe("I6 title and promotion", () => {
	test.each(["WIP: x", "[wip] x", "Wip:x"])("a leading %s is stripped from the rendered title", (t) => {
		const input = { ...surfaceInput(withBody(FIXTURE_BODY)), title: t };
		expect(renderPullRequest(input).title).toBe("x");
	});

	test("promote throws when markReady returns a pull request that still reads as a draft", async () => {
		const { promote } = await import("../../src/ship/promote.ts");
		const pr = { number: 5, draft: true } as never;
		const forge = { markReady: async () => ({ number: 5, draft: true }), requestReviewers: async () => { throw new Error("must not be called"); } } as never;
		await expect(promote(forge, pr, ["alice"], "me")).rejects.toThrow("still reads as a draft");
	});

	test("promote requests reviewers only after the ready read", async () => {
		const { promote } = await import("../../src/ship/promote.ts");
		const calls: string[] = [];
		const forge = { markReady: async () => (calls.push("ready"), { number: 5, draft: false }), requestReviewers: async () => void calls.push("reviewers") } as never;
		await promote(forge, { number: 5, draft: true } as never, ["alice"], "me");
		expect(calls).toEqual(["ready", "reviewers"]);
	});
});
