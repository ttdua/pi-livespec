import { afterEach, describe, expect, test } from "vitest";
import { parseChange } from "../../src/core/change.ts";
import { splitLines } from "../../src/core/lines.ts";
import { sectionText } from "../../src/core/sections.ts";
import type { Forge } from "../../src/forge/types.ts";
import { setSession } from "../../src/hooks/session-store.ts";
import type { MemoryWorld } from "../forge/memory-forge.ts";
import { CHANGE_BRANCH, cardText, resumeBody } from "../hooks/helpers.ts";
import { withAffectedSpecs } from "../../src/core/status-note.ts";
import { planWrite, postconditionFailure, type PlannedWrite } from "../../src/tools/spec-write-rules.ts";
import { withoutLegacySections } from "../helpers/legacy-to-ledger.ts";
import { MEMORY_WEB_URL } from "../forge/memory-forge.ts";
import { cleanupDirs, textOf, toolHarness } from "./helpers.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

const DEFINE_LABELS = ["livespec", "livespec:phase/define"];
const PROPOSAL = "Cap each client IP at 100 requests per minute.";

type BodyOf = (head: string) => string;

/** The fixture body in the new format, its `## Affected specs` already rendered: a write changes only its own section. */
const newBody: BodyOf = (head) => withAffectedSpecs(withoutLegacySections(resumeBody(head)), MEMORY_WEB_URL);

async function defineChange(body: BodyOf = newBody, forge?: (world: MemoryWorld) => Forge) {
	const h = await toolHarness({ branch: CHANGE_BRANCH, ...(forge ? { forge } : {}) });
	const before = body(h.head);
	const n = await h.world.seedIssue({ title: "per-ip-cap", body: before, labels: DEFINE_LABELS });
	return { ...h, n, before };
}

const texts = (body: string) => splitLines(body).map((l) => l.text + l.eol);

/** Lines before `## <from>` and from `## <until>` on. */
function outside(body: string, from: string, until: string): { head: string[]; tail: string[] } {
	const lines = texts(body);
	const start = lines.findIndex((l) => l.replace(/\r?\n$/, "") === `## ${from}`);
	const end = lines.findIndex((l) => l.replace(/\r?\n$/, "") === `## ${until}`);
	return { head: lines.slice(0, start), tail: lines.slice(end) };
}

describe("spec_write", () => {
	test("Write proposal", async () => {
		const h = await defineChange((head) => newBody(head).replace(/## Affected specs\n[\s\S]*?(?=## Design)/, "## Affected specs\n\n"));
		const out = await h.call("spec_write", { section: "Proposal", content: `${PROPOSAL}\n` });
		expect(out.isError).toBe(false);
		const after = await h.world.bodyOf(h.n);
		expect(sectionText(after, "What changes")).toBe(PROPOSAL);
		expect(outside(after, "What changes", "Affected specs")).toEqual(outside(h.before, "What changes", "Affected specs"));
	});

	test("What changes, Why and Out of scope are written by name", async () => {
		const h = await defineChange((head) => newBody(head).replace(/## Affected specs\n[\s\S]*?(?=## Design)/, "## Affected specs\n\n"));
		for (const [section, content] of [["What changes", PROPOSAL], ["Why", "Abuse from one IP."], ["Out of scope", "—"]] as const) {
			const out = await h.call("spec_write", { section, content });
			expect(out.isError, textOf(out)).toBe(false);
			expect(sectionText(await h.world.bodyOf(h.n), section)).toBe(content);
			expect(sectionText(await h.world.bodyOf(h.n), "Affected specs")).toBe("");
		}
		const headings = splitLines(await h.world.bodyOf(h.n)).filter((l) => l.text.startsWith("## ")).map((l) => l.text);
		expect(headings).toEqual(["## Why", "## What changes", "## Out of scope", "## Affected specs", "## Design", "## Durable docs"]);
	});

	test("Affected specs is rendered from Capabilities with the spec diff link", async () => {
		const h = await defineChange((head) => withoutLegacySections(resumeBody(head)));
		const out = await h.call("spec_write", { section: "Capabilities", content: "new [per-ip-cap], modified [rate-limit]" });
		expect(out.isError, textOf(out)).toBe(false);
		const affected = sectionText(await h.world.bodyOf(h.n), "Affected specs") ?? "";
		expect(affected).toContain("- `per-ip-cap` (new)");
		expect(affected).toContain("- `rate-limit`");
		expect(affected).toContain(`[Spec diff](${MEMORY_WEB_URL}/compare/${h.head}...livespec/per-ip-cap)`);
	});

	test("Write on a legacy body", async () => {
		const h = await defineChange(resumeBody);
		const out = await h.call("spec_write", { section: "Design", content: "x" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("/livespec migrate-comments");
		expect(await h.world.bodyOf(h.n)).toBe(h.before);
	});

	test("Create missing section", async () => {
		const h = await defineChange((head) => newBody(head).replace("## Design\nSliding window counter in memory.\n\n", ""));
		const out = await h.call("spec_write", { section: "Design", content: "Fixed window per IP in a map." });
		expect(out.isError).toBe(false);
		const after = await h.world.bodyOf(h.n);
		const headings = splitLines(after).filter((l) => l.text.startsWith("## ")).map((l) => l.text);
		// `## Design` is added after `## Out of scope` (here after `## Affected specs`, which follows it).
		expect(headings).toEqual(["## What changes", "## Affected specs", "## Design", "## Durable docs"]);
		expect(sectionText(after, "Design")).toBe("Fixed window per IP in a map.");
		const lines = texts(after);
		const designAt = lines.indexOf("## Design\n");
		const docsAt = lines.indexOf("## Durable docs\n");
		const old = texts(h.before);
		const oldDocsAt = old.indexOf("## Durable docs\n");
		expect(lines.slice(0, designAt)).toEqual(old.slice(0, oldDocsAt));
		expect(lines.slice(docsAt)).toEqual(old.slice(oldDocsAt));
	});

	test("unterminated final line gains one EOL when a section is appended", async () => {
		const h = await defineChange(() => "Capabilities: new [], modified []\nProduct impact: —");
		const out = await h.call("spec_write", { section: "Design", content: PROPOSAL });
		expect(out.isError, textOf(out)).toBe(false);
		expect(await h.world.bodyOf(h.n)).toBe(`Capabilities: new [], modified []\nProduct impact: —\n\n## Design\n${PROPOSAL}\n`);
	});

	test("Conflict", async () => {
		let world!: MemoryWorld;
		let n = 0;
		const racing = (w: MemoryWorld): Forge => {
			world = w;
			return new Proxy(w.forge, {
				get(target, prop, receiver) {
					const value = Reflect.get(target, prop, receiver);
					if (prop !== "updateIssueBody" || typeof value !== "function") return typeof value === "function" ? value.bind(target) : value;
					return async (...args: unknown[]) => {
						await world.editBodyBehindBack(n, `${await world.bodyOf(n)}edited elsewhere\n`);
						return value.apply(target, args);
					};
				},
			});
		};
		const h = await defineChange(newBody, racing);
		n = h.n;
		const out = await h.call("spec_write", { section: "Proposal", content: PROPOSAL });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("conflict");
		expect(textOf(out)).toContain("body");
		const after = await h.world.bodyOf(h.n);
		expect(after).toBe(`${h.before}edited elsewhere\n`);
	});

	test("CRLF body keeps every other line byte-identical", async () => {
		const h = await defineChange((head) => newBody(head).replaceAll("\n", "\r\n"));
		const out = await h.call("spec_write", { section: "Design", content: "Line one.\nLine two." });
		expect(out.isError).toBe(false);
		const after = await h.world.bodyOf(h.n);
		expect(after).toContain("## Design\r\nLine one.\r\nLine two.\r\n\r\n## Durable docs\r\n");
		expect(outside(after, "Design", "Durable docs")).toEqual(outside(h.before, "Design", "Durable docs"));
	});

	test("Invalid capabilities", async () => {
		const h = await defineChange();
		const out = await h.call("spec_write", { section: "Capabilities", content: "new [Rate Limit], modified []" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("Rate Limit");
		expect(await h.world.bodyOf(h.n)).toBe(h.before);
	});

	test("capability names with bad hyphens are refused", async () => {
		const h = await defineChange();
		for (const content of ["new [-bad], modified []", "new [], modified [bad--name]", "new [a], modified"]) {
			const out = await h.call("spec_write", { section: "Capabilities", content });
			expect(out.isError).toBe(true);
		}
		expect(await h.world.bodyOf(h.n)).toBe(h.before);
	});

	test("valid capabilities are written to the header line", async () => {
		const h = await defineChange();
		const out = await h.call("spec_write", { section: "Capabilities", content: "new [per-ip-cap], modified [rate-limit, request-context]" });
		expect(out.isError).toBe(false);
		const after = await h.world.bodyOf(h.n);
		expect(parseChange(after).header.capabilities).toEqual({ new: ["per-ip-cap"], modified: ["rate-limit", "request-context"] });
		// The header line, and `## Affected specs` rendered from it; nothing else.
		expect(after).toBe(withAffectedSpecs(h.before.replace("Capabilities: new [], modified [rate-limit]", "Capabilities: new [per-ip-cap], modified [rate-limit, request-context]"), MEMORY_WEB_URL));
	});

	test("Product impact is written to the header line", async () => {
		const h = await defineChange();
		const out = await h.call("spec_write", { section: "Product impact", content: "clients over the cap get 429" });
		expect(out.isError).toBe(false);
		expect(await h.world.bodyOf(h.n)).toBe(
			h.before.replace("Product impact: none — internal limit only", "Product impact: clients over the cap get 429"),
		);
	});

	test("Heading inside content", async () => {
		const h = await defineChange();
		const out = await h.call("spec_write", { section: "Design", content: "Intro.\n## Units\nsneaky" });
		expect(out.isError).toBe(true);
		const empty = await h.call("spec_write", { section: "Proposal", content: " \n" });
		expect(empty.isError).toBe(true);
		expect(await h.world.bodyOf(h.n)).toBe(h.before);
	});

	test("Unsupported section", async () => {
		const h = await defineChange();
		const out = await h.call("spec_write", { section: "Units", content: "### U1 — x" });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("plan_units");
		const other = await h.call("spec_write", { section: "Questions", content: "x" });
		expect(other.isError).toBe(true);
		expect(await h.world.bodyOf(h.n)).toBe(h.before);
	});

	test("Read-only", async () => {
		const h = await defineChange();
		await h.session.refresh();
		await h.world.makeUnreachable();
		const out = await h.call("spec_write", { section: "Proposal", content: PROPOSAL });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("read-only");
		await h.world.restore();
		expect(await h.world.bodyOf(h.n)).toBe(h.before);
	});

	test("After a write tool", async () => {
		const h = await defineChange((head) => newBody(head).replace("Limit each client IP.\n", ""));
		await h.session.refresh();
		expect(await cardText(h.pi, h.ctx)).toContain("Write What changes with spec_write.");
		const out = await h.call("spec_write", { section: "Proposal", content: PROPOSAL });
		expect(out.isError).toBe(false);
		expect(await cardText(h.pi, h.ctx)).not.toContain("Write What changes with spec_write.");
	});
});

function planned(section: string, content: string): PlannedWrite {
	const plan = planWrite(section, content);
	if (!plan.ok) throw new Error(plan.message);
	return plan.write;
}

describe("spec_write postconditions", () => {
	const UNTERMINATED = "Product impact: —\n\n## What changes\nOld.\n\n## Design\nD.\n\n## Durable docs\n| a | b |";

	test("another outside-line change is refused", () => {
		const before = newBody("f".repeat(40));
		const w = planned("Proposal", PROPOSAL);
		const good = before.replace("Limit each client IP.", PROPOSAL);
		expect(postconditionFailure(before, good, w)).toBeUndefined();
		expect(postconditionFailure(before, good.replace("Sliding window counter in memory.", "Tampered."), w)).toContain("outside");
		expect(postconditionFailure(before, good.replace("Initiative: #12\n", "Initiative: #12\r\n"), w)).toContain("outside");
		expect(postconditionFailure(before, good.replace("## Durable docs\n", "\n## Durable docs\n"), w)).toContain("outside");
	});

	test("the final line may not gain an EOL when nothing is appended after it", () => {
		const w = planned("Proposal", PROPOSAL);
		const good = UNTERMINATED.replace("Old.", PROPOSAL);
		expect(postconditionFailure(UNTERMINATED, good, w)).toBeUndefined();
		expect(postconditionFailure(UNTERMINATED, `${good}\n`, w)).toContain("outside");
		const header = planned("Product impact", "users see 429");
		const headerGood = UNTERMINATED.replace("Product impact: —", "Product impact: users see 429");
		expect(postconditionFailure(UNTERMINATED, headerGood, header)).toBeUndefined();
		expect(postconditionFailure(UNTERMINATED, `${headerGood}\n`, header)).toContain("Product impact");
	});

	test("an appended section may add only the one separator replaceSection emits", () => {
		const before = "Capabilities: new [], modified []\n\n";
		const w = planned("Proposal", PROPOSAL);
		expect(postconditionFailure(before, `${before}## What changes\n${PROPOSAL}\n`, w)).toBeUndefined();
		expect(postconditionFailure(before, `${before}\n## What changes\n${PROPOSAL}\n`, w)).toContain("outside");
	});
});
