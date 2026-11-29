// A minimal GFM structure reader for the pull request body tests (no markdown dependency): fenced blocks are tracked
// the way CommonMark opens and closes them, and everything outside them is counted.

export type GfmFacts = {
	/** Task list items (`- [ ]`, `* [x]`, `1. [ ]`, in any indentation or quote) outside fenced blocks. */
	tasks: string[];
	/** Opening `<details>` tags and `<summary>` tags outside fenced blocks. */
	details: number;
	summaries: number;
	/** Any HTML comment opener outside fenced blocks. */
	comments: number;
	/** Lines of `Refs #<n>` outside fenced blocks. */
	refs: string[];
	/** Info strings of fenced blocks that were opened. */
	fences: string[];
	/** False when a fence is still open at the end. */
	balanced: boolean;
};

const OPEN = /^[ \t>]*?(?:(?:[-*+]|\d+[.)])[ \t]+)*[ \t>]*(`{3,}|~{3,})(.*)$/;
const TASK = /^[\s>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(?:[-*+]|\d+[.)])[ \t]+\[[ xX]\]/;

/** Reads the structure of `text`. */
export function readGfm(text: string): GfmFacts {
	const facts: GfmFacts = { tasks: [], details: 0, summaries: 0, comments: 0, refs: [], fences: [], balanced: true };
	let open: { char: string; len: number } | undefined;
	for (const line of text.split("\n")) {
		if (open !== undefined) {
			const close = new RegExp(`^[ \\t>]*${open.char === "\`" ? "`" : "~"}{${open.len},}[ \\t]*$`);
			if (close.test(line)) open = undefined;
			continue;
		}
		const fence = OPEN.exec(line);
		if (fence?.[1] !== undefined && !(fence[1].startsWith("`") && (fence[2] ?? "").includes("`"))) {
			open = { char: fence[1][0] as string, len: fence[1].length };
			facts.fences.push((fence[2] ?? "").trim());
			continue;
		}
		if (TASK.test(line)) facts.tasks.push(line);
		facts.details += (line.match(/<details[\s>]/gi) ?? []).length;
		facts.summaries += (line.match(/<summary[\s>]/gi) ?? []).length;
		facts.comments += (line.match(/<!--/g) ?? []).length;
		if (/^Refs #\d+$/.test(line)) facts.refs.push(line);
	}
	facts.balanced = open === undefined;
	return facts;
}
