import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { formatMigrateComments, MigrateRefusal, runMigrateComments, type MigrateDeps } from "../../src/commands/migrate-comments.ts";
import { parseChange } from "../../src/core/change.ts";
import { unitDigest } from "../../src/core/digest.ts";
import { readChange } from "../../src/core/read-change.ts";
import { writeMarked } from "../../src/forge/markers.ts";
import { readOwnRecords } from "../../src/ledger/records.ts";
import { unresolvedBlocking } from "../../src/subagents/records.ts";
import { matchesRef } from "../../src/ledger/merge.ts";
import { offline } from "../ledger/fixtures.ts";
import { LEGACY_BODY, legacyChange, type Legacy, oldComment, post } from "../helpers/migrate-comments.ts";

const deps = (l: Legacy, over: Partial<MigrateDeps> = {}): MigrateDeps => ({ forge: l.forge, ledger: l.ledger, writable: true, now: () => new Date("2026-12-01T09:00:00Z"), ...over });
const entries = async (l: Legacy) => (await l.ledger.read(l.n)).entries;
const bodyOf = (l: Legacy) => l.world.bodyOf(l.n);
const counts = (r: { appended: Record<string, number> }) => Object.fromEntries(Object.entries(r.appended).filter(([, c]) => c > 0));

const DECISION = (id: string) => oldComment("decision", id, { choice: "A" });
const RECEIPT = (id: string) => oldComment("receipt", id, { unit: "U1", head: "abc" });

async function seedComments(l: Legacy): Promise<string[]> {
	return post(l, [DECISION("d1"), writeMarked("stale", "s1", { reason: "r" }), RECEIPT("U1"), DECISION("d2"), "plain human comment", oldComment("receipt", "U3", { unit: "U3" }), DECISION("d3")]);
}

describe("migrate-comments", () => {
	test("Open change migrated with no lost state: counts per kind, from and at", async () => {
		const l = await legacyChange();
		const ids = await seedComments(l);
		const r = await runMigrateComments(l.n, deps(l));
		expect(counts(r)).toEqual({ decision: 3, receipt: 2, "unit-plan": 2, "unit-done": 1, "question-open": 2 });
		expect(r.bodyRewritten).toBe(true);
		const es = await entries(l);
		const migrated = es.filter((e) => e.from !== undefined);
		expect(migrated.map((e) => [e.kind, e.id, e.from])).toEqual([["decision", "d1", ids[0]], ["receipt", "U1", ids[2]], ["decision", "d2", ids[3]], ["receipt", "U3", ids[5]], ["decision", "d3", ids[6]]]);
		const comments = await l.forge.listComments(l.n);
		for (const e of migrated) expect(e.at).toBe(comments.find((c) => c.id === e.from)!.createdAt);
	});

	test("Entries anchored in comment order: after is the latest own comment before it", async () => {
		const l = await legacyChange({ answerQ2: false });
		const ids = await seedComments(l);
		await runMigrateComments(l.n, deps(l));
		const after = Object.fromEntries((await entries(l)).filter((e) => e.from !== undefined).map((e) => [e.from, e.after]));
		expect(after).toEqual({ [ids[0]!]: undefined, [ids[2]!]: ids[1], [ids[3]!]: ids[1], [ids[5]!]: ids[1], [ids[6]!]: ids[1] });
	});

	test("Merged list places a migrated receipt after its anchor and before the next own comment", async () => {
		const l = await legacyChange();
		const [c7, c8, c9] = await post(l, [writeMarked("stale", "s1", { reason: "r" }), RECEIPT("U1"), writeMarked("stale", "s2", { reason: "r" })]);
		await runMigrateComments(l.n, deps(l));
		const own = await readOwnRecords(l.forge, l.ledger, l.n);
		const order = own.records.filter((m) => m.source === "ledger" ? m.kind === "receipt" : m.ref === c7 || m.ref === c9).map((m) => m.from ?? m.ref);
		expect(order).toEqual([c7, c8, c9]);
		expect(own.records.findIndex((m) => m.from === c8)).toBeLessThan(own.records.findIndex((m) => m.ref === c9));
	});

	test("Units, ticks and questions become unit-plan (with block), unit-done and question-open", async () => {
		const l = await legacyChange();
		await runMigrateComments(l.n, deps(l));
		const es = await entries(l);
		const plan = es.find((e) => e.kind === "unit-plan" && e.id === "U3")!;
		const old = parseChange(LEGACY_BODY).units.find((u) => u.id === "U3")!;
		expect((plan.data as { block: string[] }).block).toEqual((old.block ?? []).slice(1));
		expect(es.filter((e) => e.kind === "unit-done").map((e) => [e.id, e.data])).toEqual([["U1", { unit: "U1", done: true }]]);
		expect(es.filter((e) => e.kind === "question-open").map((e) => [e.id, e.data])).toEqual([
			["Q1", { class: "blocking", text: "Which header carries the client IP behind the proxy?" }],
			["Q2", { class: "non-blocking", text: "Should the window be configurable?" }],
		]);
	});

	test("Body rewritten: sections, placeholders, status note and Changelog with the old body sha256", async () => {
		const l = await legacyChange();
		await runMigrateComments(l.n, deps(l));
		const body = await bodyOf(l);
		expect(body).not.toMatch(/^## (Units|Questions|Proposal)$/m);
		expect(body).toMatch(/^## What changes\nLimit each client IP\./m);
		expect(body).toMatch(/^## Why\n—$/m);
		expect(body).toMatch(/^## Out of scope\n—$/m);
		expect(body).toMatch(/^## Affected specs\n- `rate-limit`/m);
		expect(body).toContain("<!-- livespec:status -->");
		expect(body).toContain(`- 2026-12-01 — migrated to the ledger (old body sha256 ${createHash("sha256").update(LEGACY_BODY).digest("hex")})`);
		expect(body).toContain("## Design\nSliding window counter in memory.");
	});

	test("Digests survive: migrated unit digests equal the locked digests and nothing is frozen", async () => {
		const l = await legacyChange();
		const locked = Object.fromEntries(parseChange(LEGACY_BODY).units.map((u) => [u.id, unitDigest(u)]));
		await runMigrateComments(l.n, deps(l));
		const change = readChange(await bodyOf(l), await entries(l));
		expect(Object.fromEntries(change.units.map((u) => [u.id, unitDigest(u)]))).toEqual(locked);
		expect(change.units.map((u) => [u.id, u.done])).toEqual([["U1", true], ["U3", false]]);
	});

	test("References still resolve through from", async () => {
		const l = await legacyChange();
		const [summary] = await post(l, [oldComment("finding-summary", "review.1", { role: "reviewer" })]);
		await runMigrateComments(l.n, deps(l));
		const own = await readOwnRecords(l.forge, l.ledger, l.n);
		const found = own.records.find((m) => m.kind === "finding-summary")!;
		expect(matchesRef(found, summary!)).toBe(true);
		expect(found.from).toBe(summary);
	});

	test("A rebuttal naming the old comment id resolves the migrated findings", async () => {
		const l = await legacyChange();
		const finding = { severity: "CRITICAL", kind: "bug", location: "src/a.ts:1", description: "d" };
		const [summary] = await post(l, [oldComment("finding-summary", "review.1", { role: "reviewer", unit: "U3", subject: "U3", round: 1, status: "DONE", findings: [finding] })]);
		await runMigrateComments(l.n, deps(l));
		await l.ledger.append(l.n, { kind: "finding-summary", id: "rebuttal.1", data: { rebuts: summary, items: [{ index: 0, reason: "r", evidence: "e" }] } });
		const own = await readOwnRecords(l.forge, l.ledger, l.n);
		expect(unresolvedBlocking(own.records, "U3", new Set(), new Set())).toEqual([]);
	});

	test("Old comments untouched and no warning for migrated ones", async () => {
		const l = await legacyChange();
		const ids = await seedComments(l);
		const before = await Promise.all(ids.map((id) => l.world.commentBodyOf(id)));
		await runMigrateComments(l.n, deps(l));
		expect(await Promise.all(ids.map((id) => l.world.commentBodyOf(id)))).toEqual(before);
		const own = await readOwnRecords(l.forge, l.ledger, l.n);
		expect(own.warnings.filter((w) => w.includes("live in the ledger"))).toEqual([]);
	});

	test("A ledger-kind comment not migrated still warns", async () => {
		const l = await legacyChange();
		await post(l, [DECISION("d1")]);
		const own = await readOwnRecords(l.forge, l.ledger, l.n);
		expect(own.warnings).toContain("ignored 1 decision comments: decision records live in the ledger");
	});

	test("Rerun is a no-op", async () => {
		const l = await legacyChange();
		await seedComments(l);
		await runMigrateComments(l.n, deps(l));
		const body = await bodyOf(l);
		const count = (await entries(l)).length;
		const again = await runMigrateComments(l.n, deps(l));
		expect(counts(again)).toEqual({});
		expect(again.bodyRewritten).toBe(false);
		expect(await bodyOf(l)).toBe(body);
		expect((await entries(l)).length).toBe(count);
	});

	test("Failed body write resumes", async () => {
		const l = await legacyChange();
		await seedComments(l);
		let fail = true;
		const forge = new Proxy(l.forge, { get: (t, k) => (k === "updateIssueBody" ? async (...a: Parameters<typeof t.updateIssueBody>) => { if (fail) throw new Error("network down"); return t.updateIssueBody(...a); } : (t as never)[k as never]) });
		await expect(runMigrateComments(l.n, deps(l, { forge }))).rejects.toThrow("network down");
		expect(await bodyOf(l)).toBe(LEGACY_BODY);
		const count = (await entries(l)).length;
		fail = false;
		const r = await runMigrateComments(l.n, deps(l, { forge }));
		expect(counts(r)).toEqual({});
		expect(r.bodyRewritten).toBe(true);
		expect((await entries(l)).length).toBe(count);
		expect(await bodyOf(l)).not.toContain("## Units");
	});

	test("Two concurrent runs append each entry once", async () => {
		const l = await legacyChange();
		await seedComments(l);
		const settled = await Promise.allSettled([runMigrateComments(l.n, deps(l)), runMigrateComments(l.n, deps(l))]);
		expect(settled.some((s) => s.status === "fulfilled")).toBe(true);
		const es = await entries(l);
		const keys = es.map((e) => `${e.kind}:${e.id}`);
		expect(new Set(keys).size).toBe(keys.length);
		expect(es.filter((e) => e.from !== undefined)).toHaveLength(5);
	});

	test("A partly migrated ledger fills only the missing entries", async () => {
		const l = await legacyChange();
		await l.ledger.append(l.n, { kind: "unit-plan", id: "U1", data: { unit: "U1", title: "Request context", block: ["x"] } });
		const r = await runMigrateComments(l.n, deps(l));
		expect(counts(r)).toEqual({ "unit-plan": 1, "unit-done": 1, "question-open": 2 });
	});

	test("A legacy body without Why or Out of scope gets placeholders; existing ones stay", async () => {
		const body = LEGACY_BODY.replace("## Proposal", "## Why\nBecause.\n\n## Proposal");
		const l = await legacyChange({ body });
		await runMigrateComments(l.n, deps(l));
		const out = await bodyOf(l);
		expect(out).toContain("## Why\nBecause.");
		expect(out).toMatch(/^## Out of scope\n—$/m);
	});

	describe("refusals write nothing", () => {
		const refused = async (l: Legacy, over: Partial<MigrateDeps> = {}, match: RegExp) => {
			await post(l, [DECISION("d1")]);
			await expect(runMigrateComments(l.n, deps(l, over))).rejects.toThrow(match);
			await expect(runMigrateComments(l.n, deps(l, over))).rejects.toBeInstanceOf(MigrateRefusal);
			expect(await bodyOf(l)).toBe(LEGACY_BODY);
			expect(await entries(l)).toEqual([]);
		};

		test("closed change", async () => refused(await legacyChange({ state: "closed" }), {}, /closed/));
		test("not a livespec change", async () => refused(await legacyChange({ labels: ["bug"] }), {}, /not a livespec change/));
		test("read-only forge", async () => {
			const l = await legacyChange();
			await refused(l, { writable: false }, /read-only/);
		});
		test("failed ledger fetch with no known ledger", async () => {
			const l = await legacyChange();
			offline(l.clone);
			await refused(l, {}, /could not be fetched/);
		});
		test("pending gate request", async () => {
			const l = await legacyChange();
			await post(l, [oldComment("request", "gate-plan.1", { subject: "gate:plan", kind: "gate", mode: "blocking" })]);
			await refused(l, {}, /open request \(gate:plan\)/);
		});
		test("pending amendment request", async () => {
			const l = await legacyChange();
			await post(l, [oldComment("request", "amend-1.1", { subject: "amend:1", kind: "gate", mode: "blocking" })]);
			await refused(l, {}, /amend:1/);
		});
	});

	test("A foreign marked comment is not migrated", async () => {
		const l = await legacyChange();
		await post(l, [DECISION("evil")], "mallory");
		const r = await runMigrateComments(l.n, deps(l));
		expect(r.appended.decision).toBe(0);
	});

	describe("skipped comments", () => {
		const proxied = (l: Legacy, mapper: (c: Awaited<ReturnType<Legacy["forge"]["listComments"]>>[number]) => Awaited<ReturnType<Legacy["forge"]["listComments"]>>[number]) =>
			new Proxy(l.forge, { get: (t, k) => (k === "listComments" ? async (n: number) => (await t.listComments(n)).map(mapper) : (t as never)[k as never]) });

		test.each([
			["a receipt without a unit", oldComment("receipt", "R1", { head: "abc" }), /unit/],
			["a unit-start without a unit", oldComment("unit-start", "S1", { head: "abc" }), /unit/],
			["a receipt with an invalid unit name", oldComment("receipt", "R2", { unit: "a b" }), /unit/],
		])("%s is reported and the body is kept", async (_name, bad, reason) => {
			const l = await legacyChange();
			const [good, skipped] = await post(l, [DECISION("d1"), bad]);
			const r = await runMigrateComments(l.n, deps(l));
			expect(r.skipped).toEqual([{ id: skipped, reason: expect.stringMatching(reason) }]);
			expect(r.appended.decision).toBe(1);
			expect((await entries(l)).filter((e) => e.from !== undefined).map((e) => e.from)).toEqual([good]);
			expect(r.bodyRewritten).toBe(false);
			expect(await bodyOf(l)).toBe(LEGACY_BODY);
			const text = formatMigrateComments(l.n, r);
			expect(text).toContain(skipped!);
			expect(text).toMatch(/not rewritten/);
		});

		test("an unreadable creation time is skipped like an invalid entry", async () => {
			const l = await legacyChange();
			const [id] = await post(l, [DECISION("d1")]);
			const r = await runMigrateComments(l.n, deps(l, { forge: proxied(l, (c) => ({ ...c, createdAt: "" })) }));
			expect(r.skipped.map((s) => s.id)).toEqual([id]);
			expect(r.bodyRewritten).toBe(false);
			expect((await entries(l)).filter((e) => e.from !== undefined)).toEqual([]);
		});

		test("a question answered in the body without a question result comment is skipped and the body is kept", async () => {
			const l = await legacyChange({ answerQ2: false });
			const r = await runMigrateComments(l.n, deps(l));
			expect(r.skipped).toEqual([{ id: "question Q2", reason: expect.stringMatching(/without a `question` result comment/) }]);
			expect(r.bodyRewritten).toBe(false);
			expect(await bodyOf(l)).toBe(LEGACY_BODY);
			expect((await entries(l)).some((e) => e.kind === "question-open" && e.id === "Q2")).toBe(false);
		});

		test("fixing the comment lets the next run rewrite the body", async () => {
			const l = await legacyChange();
			const [bad] = await post(l, [oldComment("receipt", "R1", { head: "abc" })]);
			await runMigrateComments(l.n, deps(l));
			await l.world.editCommentBehindBack(bad!, oldComment("receipt", "R1", { unit: "U1", head: "abc" }));
			const r = await runMigrateComments(l.n, deps(l));
			expect(r.skipped).toEqual([]);
			expect(r.bodyRewritten).toBe(true);
		});
	});

	test("append ignores `from` and `at`: only appendMigrated sets them", async () => {
		const l = await legacyChange();
		const input = { kind: "decision", id: "d9", data: { choice: "A" }, from: "501", at: "2001-01-01T00:00:00.000Z" };
		const e = await l.ledger.append(l.n, input as never);
		expect(e.from).toBeUndefined();
		expect(e.at).not.toBe(input.at);
	});

	test("at is ISO 8601 UTC even for an offset creation time", async () => {
		const l = await legacyChange();
		const [id] = await post(l, [DECISION("d1")]);
		const forge = new Proxy(l.forge, { get: (t, k) => (k === "listComments" ? async (n: number) => (await t.listComments(n)).map((c) => ({ ...c, createdAt: "2026-11-30T10:15:30+08:00" })) : (t as never)[k as never]) });
		await runMigrateComments(l.n, deps(l, { forge }));
		expect((await entries(l)).find((e) => e.from === id)!.at).toBe("2026-11-30T02:15:30.000Z");
	});

	describe("the body rewrite converges", () => {
		const shapes: [string, (b: string) => string][] = [
			["Units heading with trailing whitespace", (b) => b.replace("## Units", "## Units  ")],
			["Questions heading with trailing whitespace", (b) => b.replace("## Questions", "## Questions ")],
			["both What changes and an empty Proposal", (b) => b.replace("## Proposal\n", "## What changes\nLimit each client IP.\n\n## Proposal\n\n").replace("Limit each client IP.\n## Design", "## Design")],
		];
		test.each(shapes)("%s: a second run writes nothing", async (_n, shape) => {
			const body = shape(LEGACY_BODY);
			expect(body).not.toBe(LEGACY_BODY);
			const l = await legacyChange({ body });
			await runMigrateComments(l.n, deps(l));
			const once = await bodyOf(l);
			expect(once).not.toMatch(/^## (Units|Questions|Proposal)\s*$/m);
			const again = await runMigrateComments(l.n, deps(l));
			expect(again.bodyRewritten).toBe(false);
			expect(await bodyOf(l)).toBe(once);
		});

		test("Proposal text is merged under What changes", async () => {
			const body = LEGACY_BODY.replace("## Proposal\nLimit each client IP.\n", "## What changes\nFirst.\n\n## Proposal\nSecond.\n\n");
			const l = await legacyChange({ body });
			await runMigrateComments(l.n, deps(l));
			const out = await bodyOf(l);
			expect(out).toMatch(/^## What changes\nFirst\.\n\nSecond\./m);
			expect(out).not.toContain("## Proposal");
		});
	});

	test("A stale body version is reported and the entries stay", async () => {
		const l = await legacyChange();
		const forge = new Proxy(l.forge, { get: (t, k) => (k === "getIssue" ? async (n: number) => { const issue = await t.getIssue(n); await l.world.editBodyBehindBack(n, `${issue.body}\nedited`); return issue; } : (t as never)[k as never]) });
		await expect(runMigrateComments(l.n, deps(l, { forge }))).rejects.toThrow(/changed while it was migrated/);
		expect((await entries(l)).map((e) => e.kind)).toContain("unit-plan");
	});
});
