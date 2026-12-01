// The field lines of a planned unit, in fixture field order: the `block` of its `unit-plan` ledger entry.

import type { Unit } from "./change.ts";
import { unitFromBlock } from "./unit-parse.ts";

export type UnitInput = {
	title: string;
	covers: string[];
	files: string[];
	done_means: { label: string; text: string }[];
	scenarios: { label: string; ref: string }[];
	depends: string[];
	verify: string;
	kind?: "refactor";
	/** `finding:<ref>:<index>` references of the unit's `Fixes` field. */
	fixes?: string[];
	extra_tags?: string[];
};

export type RenderableUnit = UnitInput & { id: string; difficulty: string; tags: string[] };

/** The unit's block: every field line after the heading, without line endings and without a status line. */
export function renderUnitBlock(u: RenderableUnit): string[] {
	const lines = [
		`Covers: ${u.covers.join(", ")}`,
		`Difficulty: ${u.difficulty}`,
		`Tags: [${u.tags.join(", ")}]`,
		`Files: ${u.files.join(", ")}`,
		"Done means:",
		...u.done_means.map((d) => `- [${d.label}] ${d.text}`),
		"Scenarios:",
		...u.scenarios.map((s) => `- [${s.label}] ${s.ref}`),
		`Depends: ${u.depends.length > 0 ? u.depends.join(", ") : "—"}`,
		`Verify: \`${u.verify}\``,
	];
	if (u.fixes && u.fixes.length > 0) lines.push(`Fixes: ${u.fixes.join(", ")}`);
	if (u.kind) lines.push(`Kind: ${u.kind}`);
	return lines;
}

/** The heading line of a unit. */
export const unitHeading = (id: string, title: string): string => `### ${id} — ${title}`;

/** The heading and the block: what a reviewer reads for the unit. */
export function renderUnit(u: RenderableUnit): string[] {
	return [unitHeading(u.id, u.title), ...renderUnitBlock(u)];
}

/** The `Unit` the rendered block reads back as, with the ledger's field parser. */
export function renderedUnit(u: RenderableUnit): Unit {
	return unitFromBlock(u.id, u.title, renderUnitBlock(u));
}
