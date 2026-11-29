// Tests of the build feedback round (pull-request-feedback "Build feedback round", design D7): routing to pending
// units, check recovery and the routing question, through the real poll on a draft pull request.
import { afterEach, describe, expect, test } from "vitest";
import { parseChange } from "../../src/core/change.ts";
import { setSession } from "../../src/hooks/session-store.ts";
import { pollFeedback } from "../../src/ship/feedback-poll.ts";
import { finishGateRefusal } from "../../src/subagents/finish-gate.ts";
import { findingKey, type FindingSummaryData } from "../../src/subagents/records.ts";
import { runChangePush } from "../../src/tools/change-push.ts";
import { commitAll, withTrailer, writeIn } from "../helpers/repo.ts";
import { cleanupDirs, textOf, type ToolHarness } from "../tools/helpers.ts";
import { FORGE_CHAIN, marked, shipReady } from "../tools/ship-fixture.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

const U2 = ["### U2 — Header", "Covers: rate-limit/Requirement: Per-IP cap", "Difficulty: low", "Tags: []", "Files: src/header.ts", "Done means:", "- [hdr] header", "Scenarios:", "- [hdr] test/limit.test.ts › header", "Depends: —", "Verify: `true`", "- [ ] pending", ""].join("\n");

/** `build` with U1 done and U2 pending (U1 owns `src/limit.ts`), its draft opened by `change_push`. */
async function drafted(): Promise<ToolHarness & { pr: number }> {
	const h = await shipReady({ phase: "build", noShipGate: true, config: FORGE_CHAIN, body: (b) => b.replace("\n## Durable docs", `\n${U2}\n## Durable docs`) });
	await push(h);
	await h.world.setPermission("alice", "write");
	const card = h.session.card;
	if (card.kind !== "change" || card.state.pr === undefined) throw new Error("no draft");
	return { ...h, pr: card.state.pr.number };
}

async function push(h: ToolHarness): Promise<string> {
	const out = await runChangePush({}, { poll: async () => ({ skipped: true }) });
	expect(out.isError, textOf(out)).toBeFalsy();
	return h.git("rev-parse", "HEAD");
}

/** Commits U2 work with its trailer and pushes it to the draft; returns the new pushed head. */
async function u2Commit(h: ToolHarness, text = "export const h = 1;\n"): Promise<string> {
	await writeIn(h.root, "src/header.ts", text);
	commitAll(h.root, withTrailer("header", "U2"));
	await h.session.refresh();
	return push(h);
}

type Entry = { ref: string; data: FindingSummaryData };
const prEntries = async (h: ToolHarness): Promise<Entry[]> =>
	(await marked(h)).filter((m) => m.kind === "finding-summary" && (m.data as { subject?: string }).subject === "pull-request").map((m) => ({ ref: m.ref, data: m.data as FindingSummaryData }));

function state(h: ToolHarness) {
	const card = h.session.card;
	if (card.kind !== "change") throw new Error("no change card");
	return card.state;
}

const finishRefusal = (h: ToolHarness, unit: string) => {
	if (!h.session.pack.ok) throw new Error("no pack");
	return finishGateRefusal(state(h), h.session.pack.pack, unit, h.session.git);
};

describe("build feedback round", () => {
	test("Failing check blocks its unit", async () => {
		const h = await drafted();
		const pushed = await u2Commit(h);
		await h.world.seedStatus(pushed, { name: "ci/test", state: "failure" });
		expect(await pollFeedback(h.session)).toEqual({ ingested: 1 });
		const [entry] = await prEntries(h);
		expect(entry?.data).toMatchObject({ unit: "U2", head: pushed, feedback_keys: [`check:${pushed}:ci/test`] });
		expect(entry?.data.findings).toEqual([expect.objectContaining({ severity: "CRITICAL", location: "check:ci/test" })]);
		expect(state(h).phase).toEqual({ kind: "ok", id: "build" });
		expect((await marked(h)).filter((m) => m.kind === "review-run" || m.kind === "stale")).toEqual([]);
		const refusal = await finishRefusal(h, "U2");
		expect(refusal).toContain("check:ci/test");
		expect(refusal).toContain(entry?.ref);
	});

	test("Check passes later", async () => {
		const h = await drafted();
		const first = await u2Commit(h);
		await h.world.seedStatus(first, { name: "ci/test", state: "failure" });
		expect(await pollFeedback(h.session)).toEqual({ ingested: 1 });
		const second = await u2Commit(h, "export const h = 2;\n");
		await h.world.seedStatus(second, { name: "ci/test", state: "success" });
		expect(await pollFeedback(h.session)).toEqual({ ingested: 0 });
		const entries = await prEntries(h);
		expect(entries).toHaveLength(2);
		expect(entries[1]?.data).toMatchObject({ unit: "U2", head: second, findings: [], feedback_keys: [`check-passed:${second}:ci/test`] });
		expect(await finishRefusal(h, "U2")).toBeUndefined();
		// The recovery is written once.
		expect(await pollFeedback(h.session)).toEqual({ ingested: 0 });
		expect(await prEntries(h)).toHaveLength(2);
	});

	test("Conversation comment in build: a unit-less needs-decision entry and one non-blocking question", async () => {
		const h = await drafted();
		await h.world.postComment(h.pr, "alice", "should the cap be per user?");
		expect(await pollFeedback(h.session)).toEqual({ ingested: 1 });
		const [entry] = await prEntries(h);
		expect(entry?.data.unit).toBeUndefined();
		expect(entry?.data.findings).toEqual([expect.objectContaining({ scope: "needs-decision" })]);
		const questions = parseChange(await h.world.bodyOf(h.n)).questions;
		expect(questions).toHaveLength(1);
		expect(questions[0]?.kind).toBe("non-blocking");
		expect(questions[0]?.text).toContain(`finding:${findingKey(entry?.ref ?? "", 0)}`);
		expect(await pollFeedback(h.session)).toEqual({ ingested: 0 });
		expect(parseChange(await h.world.bodyOf(h.n)).questions).toHaveLength(1);
	});

	test("Review comment on a done unit: the finding has no unit", async () => {
		const h = await drafted();
		await h.world.seedReviewComment(h.pr, { author: "alice", path: "src/limit.ts", line: 12, body: "off by one" });
		expect(await pollFeedback(h.session)).toEqual({ ingested: 1 });
		const [entry] = await prEntries(h);
		expect(entry?.data.unit).toBeUndefined();
		expect(entry?.data.findings).toEqual([expect.objectContaining({ location: "src/limit.ts:12", scope: "in-change" })]);
	});

	test("a review comment on a pending unit's file goes to that unit", async () => {
		const h = await drafted();
		await h.world.seedReviewComment(h.pr, { author: "alice", path: "src/header.ts", line: 3, body: "name it" });
		expect(await pollFeedback(h.session)).toEqual({ ingested: 1 });
		expect((await prEntries(h))[0]?.data.unit).toBe("U2");
	});

	test("a failing check with no trailered commit has no unit", async () => {
		const h = await drafted();
		const pushed = state(h).pr?.pushedHead ?? "";
		await h.world.seedStatus(pushed, { name: "ci/lint", state: "failure" });
		expect(await pollFeedback(h.session)).toEqual({ ingested: 1 });
		expect((await prEntries(h))[0]?.data.unit).toBeUndefined();
	});

	test("I3: a question lost after the append is raised by the next poll, holding the comment text", async () => {
		const h = await drafted();
		await h.world.postComment(h.pr, "alice", "should the cap be per user?");
		const real = h.world.forge.updateIssueBody.bind(h.world.forge);
		let failing = true;
		h.world.forge.updateIssueBody = async (...a: Parameters<typeof real>) => {
			if (failing) throw new Error("body write failed");
			return real(...a);
		};
		expect(await pollFeedback(h.session)).toEqual({ ingested: 1 });
		expect(await prEntries(h)).toHaveLength(1);
		expect(parseChange(await h.world.bodyOf(h.n)).questions).toHaveLength(0);
		failing = false;
		expect(await pollFeedback(h.session)).toEqual({ ingested: 0 });
		const questions = parseChange(await h.world.bodyOf(h.n)).questions;
		expect(questions).toHaveLength(1);
		expect(questions[0]?.text).toContain("should the cap be per user?");
		expect(await prEntries(h)).toHaveLength(1);
		expect(await pollFeedback(h.session)).toEqual({ ingested: 0 });
		expect(parseChange(await h.world.bodyOf(h.n)).questions).toHaveLength(1);
	});
});
