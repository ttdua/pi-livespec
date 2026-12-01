// The body half of `/livespec migrate-comments`: the new body from a legacy one, as pure text functions.

import { createHash } from "node:crypto";
import type { Change } from "../core/change.ts";
import { type Line, joinLines, splitLines } from "../core/lines.ts";
import { replaceSection } from "../core/sections.ts";
import { appendChangelog, renderAffectedSpecs, renderStatusNote, type StatusFacts, writeStatusNote } from "../core/status-note.ts";

const LEGACY_SECTION = /^## (Units|Questions|Proposal)\s*$/m;
const PLACEHOLDER = "—";

/** True while the body still holds a section the migration rewrites. */
export const needsRewrite = (body: string): boolean => LEGACY_SECTION.test(body);

export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Removes `## name` up to the next H2; every other line keeps its bytes. */
export function removeSection(body: string, name: string): string {
	const lines = splitLines(body);
	const start = lines.findIndex((l) => l.text === `## ${name}`);
	if (start === -1) return body;
	let end = start + 1;
	while (end < lines.length && !lines[end]!.text.startsWith("## ")) end++;
	const kept: Line[] = [...lines.slice(0, start), ...lines.slice(end)];
	const last = kept[kept.length - 1];
	// Dropping the final section leaves its predecessor's trailing blank line; trim it so the body ends on content.
	if (end === lines.length) while (kept.length > 0 && kept[kept.length - 1]!.text.trim() === "") kept.pop();
	else if (last === undefined) return "";
	return joinLines(kept);
}

function hasSection(body: string, name: string): boolean {
	return splitLines(body).some((l) => l.text === `## ${name}`);
}

function renameProposal(body: string): string {
	if (hasSection(body, "What changes")) return body;
	return joinLines(splitLines(body).map((l) => (l.text === "## Proposal" ? { ...l, text: "## What changes" } : l)));
}

export type RewriteInput = { body: string; change: Change; repoUrl?: string; facts: StatusFacts; alerts: boolean; date: string };

/** The new body: sections renamed, added and removed, the status note region and one Changelog line holding the old body's sha256. */
export function rewriteBody(i: RewriteInput): string {
	let body = renameProposal(i.body);
	body = removeSection(removeSection(body, "Units"), "Questions");
	for (const name of ["Why", "Out of scope"]) if (!hasSection(body, name)) body = replaceSection(body, name, PLACEHOLDER);
	// Without a repository URL the compare link would point nowhere, so it is left out with the branch.
	const forLinks = i.repoUrl === undefined ? { ...i.change, header: { ...i.change.header, branch: undefined } } : i.change;
	body = replaceSection(body, "Affected specs", renderAffectedSpecs(forLinks, i.repoUrl ?? ""));
	body = writeStatusNote(body, renderStatusNote(i.facts, i.alerts));
	return appendChangelog(body, i.date, `migrated to the ledger (old body sha256 ${sha256(i.body)})`);
}
