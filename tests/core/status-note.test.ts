import { describe, expect, it } from "vitest";
import { changeBody, CHANGE_BODY_TEMPLATE } from "../../src/core/change-body.ts";
import { parseChange, serializeChange } from "../../src/core/change.ts";
import { parseInitiative, serializeInitiative } from "../../src/core/initiative.ts";
import { sectionText, setHeaderLine } from "../../src/core/sections.ts";
import { appendChangelog, renderAffectedSpecs, renderStatusNote, writeStatusNote } from "../../src/core/status-note.ts";

const OPEN = "<!-- livespec:status -->";
const CLOSE = "<!-- /livespec:status -->";
const FACTS = { phase: "build", unitsDone: 1, unitsTotal: 2, pr: { number: 41, url: "https://forge/o/r/pulls/41" }, next: "Review the draft pull request" };

describe("renderStatusNote", () => {
	it("shows phase, units, PR link and next action each on its own line", () => {
		const note = renderStatusNote(FACTS, true);
		expect(note.split("\n")[0]).toBe("> [!NOTE]");
		expect(note).toContain("build");
		expect(note).toContain("1 of 2 units done");
		expect(note).toContain("[#41](https://forge/o/r/pulls/41)");
		expect(note).toContain("Review the draft pull request");
		expect(note.split("\n").filter((l) => l.startsWith("> - "))).toHaveLength(4);
	});

	it("says not planned yet and omits the PR line without them", () => {
		const note = renderStatusNote({ phase: "define", next: "Answer the questions" }, false);
		expect(note.startsWith("> **Note:**")).toBe(true);
		expect(note).not.toContain("[!NOTE]");
		expect(note).toContain("not planned yet");
		expect(note).not.toContain("PR");
	});
});

describe("writeStatusNote", () => {
	const note = renderStatusNote(FACTS, true);

	it("inserts the region after the ownership lines and before ## Why", () => {
		const body = changeBody({ depends: [34], proposal: "P." });
		const out = writeStatusNote(body, note);
		const lines = out.split("\n");
		const open = lines.indexOf(OPEN);
		expect(lines[open - 1]).toBe("Product impact: —");
		expect(lines[lines.indexOf(CLOSE) + 1]).toBe("");
		expect(lines.indexOf(CLOSE)).toBeLessThan(lines.indexOf("## Why"));
		const parsed = parseChange(out);
		expect(parsed.header.depends).toEqual(["#34"]);
		expect(parsed.header.capabilities).toEqual({ new: [], modified: [] });
		expect(parsed.statusRegion).toBeDefined();
	});

	it("rewrites only the region and keeps a human-edited Design", () => {
		const first = writeStatusNote(changeBody({ depends: [], proposal: "P." }), note);
		const edited = first.replace("## Design\n", "## Design\nHuman wrote this.\n");
		const next = renderStatusNote({ ...FACTS, phase: "ship", unitsDone: 2 }, true);
		const out = writeStatusNote(edited, next);
		const strip = (s: string) => s.replace(new RegExp(`${OPEN}[\\s\\S]*?${CLOSE}`), "");
		expect(strip(out)).toBe(strip(edited));
		expect(out).toContain("2 of 2 units done");
		expect(out).not.toContain("1 of 2 units done");
		expect(sectionText(out, "Design")).toBe("Human wrote this.");
		expect(writeStatusNote(out, next)).toBe(out);
	});

	it("overwrites a human edit inside the region", () => {
		const first = writeStatusNote(changeBody({ depends: [], proposal: "" }), note);
		const tampered = first.replace("build", "hacked");
		expect(writeStatusNote(tampered, note)).toBe(first);
	});

	it("a header line set after the region stays above it", () => {
		const first = writeStatusNote(changeBody({ depends: [], proposal: "" }), note);
		const out = setHeaderLine(first, "Branch", "livespec/x");
		const lines = out.split("\n");
		expect(lines.indexOf("Branch: livespec/x")).toBeLessThan(lines.indexOf(OPEN));
	});

	it("a body without markers round-trips byte for byte", () => {
		const body = changeBody({ initiative: 3, depends: [1, 2], proposal: "P." });
		expect(serializeChange(parseChange(body))).toBe(body);
		const crlf = body.replace(/\n/g, "\r\n");
		expect(serializeChange(parseChange(crlf))).toBe(crlf);
	});

	it("an initiative body with a region round-trips", () => {
		const body = `${OPEN}\n> note\n${CLOSE}\nGoal: g\nCapabilities: [a]\n\n## Changes\n- [ ] #1 x — Depends: —\n`;
		expect(serializeInitiative(parseInitiative(body))).toBe(body);
		expect(parseInitiative(body).goal).toBe("g");
		expect(parseInitiative(body).changes).toHaveLength(1);
	});

	it("keeps CRLF line endings when inserting", () => {
		const body = changeBody({ depends: [], proposal: "" }).replace(/\n/g, "\r\n");
		const out = writeStatusNote(body, note);
		expect(out.replace(/\r\n/g, "")).not.toContain("\n");
	});
});

describe("appendChangelog", () => {
	it("adds one line and never edits earlier ones", () => {
		const body = changeBody({ depends: [], proposal: "" });
		const one = appendChangelog(body, "2026-12-02", "Amended U2");
		expect(sectionText(one, "Changelog")).toBe("- 2026-12-02 — Amended U2");
		const humanEdited = one.replace("Amended U2", "Amended U2 (edited by hand)");
		const two = appendChangelog(humanEdited, "2026-12-03", "Resumed");
		expect(sectionText(two, "Changelog")).toBe("- 2026-12-02 — Amended U2 (edited by hand)\n- 2026-12-03 — Resumed");
		expect(two.replace("- 2026-12-03 — Resumed\n", "")).toBe(humanEdited);
	});

	it("creates the section when absent", () => {
		const out = appendChangelog("Depends: —\n\n## Why\nx\n", "2026-12-02", "Migrated");
		expect(sectionText(out, "Changelog")).toBe("- 2026-12-02 — Migrated");
	});
});

describe("renderAffectedSpecs", () => {
	const base = (extra: string) => `Base: abc1234\n${extra}Depends: —\nCapabilities: new [fresh], modified [rate-limit]\nProduct impact: —\n`;
	it("adds the compare link only when a Branch line exists", () => {
		const withBranch = renderAffectedSpecs(parseChange(base("Branch: livespec/rate-limit\n")), "https://forge/o/r");
		expect(withBranch).toContain("`rate-limit`");
		expect(withBranch).toContain("`fresh` (new)");
		expect(withBranch).toContain("https://forge/o/r/compare/abc1234...livespec/rate-limit");
		const without = renderAffectedSpecs(parseChange(base("")), "https://forge/o/r");
		expect(without).toContain("`rate-limit`");
		expect(without).not.toContain("compare");
	});
});

describe("new body template", () => {
	it("has the seven sections and no Questions or Units", () => {
		const headings = CHANGE_BODY_TEMPLATE.split("\n").filter((l) => l.startsWith("## "));
		expect(headings).toEqual(["## Why", "## What changes", "## Out of scope", "## Affected specs", "## Design", "## Changelog", "## Durable docs"]);
		expect(CHANGE_BODY_TEMPLATE.startsWith("Depends: —\nCapabilities: new [], modified []\nProduct impact: —\n\n")).toBe(true);
		expect(CHANGE_BODY_TEMPLATE).not.toContain(OPEN);
	});

	it("changeBody puts the proposal under What changes", () => {
		expect(sectionText(changeBody({ depends: [], proposal: "Split from #1." }), "What changes")).toBe("Split from #1.");
	});
});
