// The status note region, the Changelog and the Affected specs section of a change body: pure text functions.

import { renderAlert } from "../forge/alerts.ts";
import { type Change, declaredCapabilities, parseChange } from "./change.ts";
import { type Eol, type Line, joinLines, splitLines } from "./lines.ts";
import { STATUS_CLOSE, STATUS_OPEN, replaceSection, sectionText, statusRegionOf } from "./sections.ts";

export type StatusFacts = {
	phase: string;
	unitsDone?: number;
	unitsTotal?: number;
	pr?: { number: number; url: string };
	next: string;
	closed?: boolean;
};

const CHANGELOG = "## Changelog";

/** The note: one line each for phase, units, pull request (when known) and the next human action. */
export function renderStatusNote(f: StatusFacts, alerts: boolean): string {
	const units = f.unitsTotal === undefined || f.unitsTotal === 0 ? "not planned yet" : `${f.unitsDone ?? 0} of ${f.unitsTotal} units done`;
	const rows = [`- **Phase:** ${f.closed === true ? "closed" : f.phase}`, `- **Units:** ${units}`];
	if (f.pr) rows.push(`- **Pull request:** [#${f.pr.number}](${f.pr.url})`);
	rows.push(`- **Next:** ${f.next}`);
	return renderAlert("note", rows.join("\n"), alerts);
}

const isH2 = (l: Line): boolean => l.text.startsWith("## ");

function eolOf(lines: Line[]): "\n" | "\r\n" {
	return (lines.find((l) => l.eol !== "")?.eol || "\n") as "\n" | "\r\n";
}

function withEol(texts: string[], eol: Eol): Line[] {
	return texts.map((text) => ({ text, eol }));
}

/**
 * Rewrites the text between the status markers, or inserts the region after the ownership lines and before the
 * first `##` section. Every line outside the region keeps its bytes.
 */
export function writeStatusNote(body: string, note: string): string {
	const lines = splitLines(body);
	const eol = eolOf(lines);
	const inner = withEol(note.replace(/(\r?\n)+$/, "").split(/\r?\n/), eol);
	const region = statusRegionOf(lines);
	if (region) return joinLines([...lines.slice(0, region.start + 1), ...inner, ...lines.slice(region.end)]);
	const h2 = lines.findIndex(isH2);
	let at = h2 === -1 ? lines.length : h2;
	while (at > 0 && lines[at - 1]!.text.trim() === "") at--;
	const head = lines.slice(0, at);
	const last = head[head.length - 1];
	if (last && last.eol === "") head[head.length - 1] = { text: last.text, eol };
	const block = withEol([STATUS_OPEN], eol).concat(inner, withEol([STATUS_CLOSE], at === lines.length ? "" : eol));
	return joinLines([...head, ...block, ...lines.slice(at)]);
}

/** Appends `- <date> — <text>` to `## Changelog`, creating the section when absent; earlier lines stay untouched. */
export function appendChangelog(body: string, date: string, text: string): string {
	const entry = `- ${date} — ${text}`;
	const lines = splitLines(body);
	const start = lines.findIndex((l) => l.text === CHANGELOG);
	if (start === -1) return replaceSection(body, "Changelog", entry);
	let end = start + 1;
	while (end < lines.length && !isH2(lines[end]!)) end++;
	let at = end;
	while (at > start + 1 && lines[at - 1]!.text.trim() === "") at--;
	const eol = eolOf(lines);
	const head = lines.slice(0, at);
	const prev = head[head.length - 1]!;
	if (prev.eol === "") head[head.length - 1] = { text: prev.text, eol };
	const tail = lines.slice(at);
	const finalLine = at === lines.length ? "" : eol;
	return joinLines([...head, { text: entry, eol: finalLine }, ...tail]);
}

/** The `## Affected specs` content: the capabilities of the `Capabilities` line, plus a diff link once `Branch` exists. */
export function renderAffectedSpecs(change: Change, repoUrl?: string): string {
	const { capabilities, base, branch } = change.header;
	const rows = [...(capabilities?.new ?? []).map((n) => `- \`${n}\` (new)`), ...(capabilities?.modified ?? []).map((n) => `- \`${n}\``)];
	if (declaredCapabilities(change).length === 0) rows.push("—");
	if (repoUrl !== undefined && branch !== undefined && base !== undefined) rows.push("", `[Spec diff](${repoUrl.replace(/\/+$/, "")}/compare/${base}...${branch})`);
	return rows.join("\n");
}

/** Re-renders the derived section after its ownership lines change. */
export function withAffectedSpecs(body: string, repoUrl: string | undefined): string {
	const change = parseChange(body);
	const content = renderAffectedSpecs(change, repoUrl);
	return sectionText(body, "Affected specs") === content ? body : replaceSection(body, "Affected specs", content);
}

const ISSUE_PATH = /\/issues\/\d+\/?$/;

/** The repository web URL from an issue URL, or undefined. */
export const repoUrlOf = (issueUrl: string | undefined): string | undefined => (issueUrl !== undefined && ISSUE_PATH.test(issueUrl) ? issueUrl.replace(ISSUE_PATH, "") : undefined);
