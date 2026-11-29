// Text taken from the issue is rewritten before it reaches the pull request surfaces: it cannot start a livespec
// marker line, open or close a `<details>` block, open a code fence, form a task list item, or carry a closing
// keyword (design D1, D15).

const CLOSING = /\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\b(\s*:?\s*)((?:[\w.-]+\/[\w.-]+)?#\d+|https?:\/\/[^\s/]+\/[\w.-]+\/[\w.-]+\/issues\/\d+)/gi;
// A task marker after any chain of quote and list markers (GFM accepts 0-3 spaces of indentation and nesting).
const TASK_ITEM = /^((?:[ \t>]*(?:[-*+]|\d+[.)])[ \t]+)+)\[([ xX])\]/;
// A run of three or more backticks or tildes can open a code fence; only an entity for its first character defuses it
// whatever precedes it (a backslash could itself be escaped by an earlier backslash).
const FENCE_RUN = /([`~])(?=\1{2})/g;
const FENCE_ENTITY: Record<string, string> = { "`": "&#96;", "~": "&#126;" };
// Raw HTML that opens a tag, a closing tag or a comment: `<details>`, `</summary>`, `<!-- livespec:` and any HTML block.
const HTML_OPEN = /<(?=[A-Za-z/!?])/g;

/** Rewrites closing keywords before an issue reference to `Refs <ref>`. */
export function neutralizeClosing(text: string): string {
	return text.replace(CLOSING, "Refs $4");
}

/** Every closing phrase in `text` (a keyword before an issue reference), as written. */
export function closingReferences(text: string): string[] {
	return text.match(CLOSING) ?? [];
}

/** One line of block text: no raw HTML, no fence-opening run, no task marker (design D15). */
function escapeLine(line: string): string {
	return line
		.replace(HTML_OPEN, "&lt;")
		.replace(FENCE_RUN, (c) => FENCE_ENTITY[c] ?? c)
		.replace(TASK_ITEM, "$1&#91;$2]");
}

/** Block text: every line is neutralized for the place it is rendered in, and closing keywords are rewritten. */
export function escapeBlock(text: string): string {
	return neutralizeClosing(text).split("\n").map(escapeLine).join("\n");
}

/** One-line text (a title, a milestone): newlines collapse to spaces, then the block rules apply. */
export function escapeInline(text: string): string {
	return escapeBlock(text.replace(/\s*\r?\n\s*/g, " ").trim());
}

/** A table cell or link label: inline text whose pipes and brackets are entities, so it cannot split the row or open a link. */
export function escapeCell(text: string): string {
	return escapeInline(text).replaceAll("|", "&#124;").replaceAll("[", "&#91;").replaceAll("]", "&#93;");
}

/** A URL for a markdown link target: `)` and whitespace are percent-encoded. */
export function escapeUrl(url: string): string {
	return url.replace(/\)/g, "%29").replace(/\s/g, "%20").replace(/\|/g, "%7C");
}
