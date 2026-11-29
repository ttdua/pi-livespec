// Text taken from the issue is rewritten before it reaches the pull request surfaces: it cannot start a livespec
// marker line, close a `<details>` block, form a task list item, or carry a closing keyword (design D1).

const CLOSING = /\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\b(\s*:?\s*)((?:[\w.-]+\/[\w.-]+)?#\d+|https?:\/\/[^\s/]+\/[\w.-]+\/[\w.-]+\/issues\/\d+)/gi;
const UNSAFE_LINE = /^(<!-- livespec:|[\s>]*(?:[-*+]|\d+[.)])\s+\[[ xX]\])/;

/** Rewrites closing keywords before an issue reference to `Refs <ref>`. */
export function neutralizeClosing(text: string): string {
	return text.replace(CLOSING, "Refs $4");
}

/** Every closing phrase in `text` (a keyword before an issue reference), as written. */
export function closingReferences(text: string): string[] {
	return text.match(CLOSING) ?? [];
}

/** Block text: unsafe lines are indented by two spaces, `</details>` is defused, closing keywords are rewritten. */
export function escapeBlock(text: string): string {
	return neutralizeClosing(text)
		.replace(/<\/details\s*>/gi, "&lt;/details>")
		.split("\n")
		.map((line) => (UNSAFE_LINE.test(line) ? `  ${line}` : line))
		.join("\n");
}

/** One-line text (a title, a milestone): newlines collapse to spaces, then the block rules apply. */
export function escapeInline(text: string): string {
	return escapeBlock(text.replace(/\s*\r?\n\s*/g, " ").trim());
}

/** A table cell: inline text with pipes escaped. */
export function escapeCell(text: string): string {
	return escapeInline(text).replaceAll("|", "\\|");
}

/** A URL for a markdown link target: `)` and whitespace are percent-encoded. */
export function escapeUrl(url: string): string {
	return url.replace(/\)/g, "%29").replace(/\s/g, "%20").replace(/\|/g, "%7C");
}
