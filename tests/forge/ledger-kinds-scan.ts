// Static check (design D12, ledger-store "No ledger"): ledger kinds are never written as forge comments.
// Flags, per file:
//   - `writeMarked(` / `registerKind(` whose first argument is a LEDGER_KINDS literal, or an identifier
//     declared in the same file as `const X = "<ledger kind>"`;
//   - `createComment(` whose arguments call any function declared to return `AppendInput`
//     (collected across ALL files, so cross-file builders such as decisionComment are covered).
// Pure: the caller supplies the files.
//
// Known limit: this is a regex scan, not a parser. It does not follow aliases, re-exports, computed
// or template-built marker strings, or kinds assigned through other files. Parentheses inside string
// literals in a helper's arguments (e.g. `decisionComment("a)")`) can unbalance the scan and hide a call.
// A kind hidden that way is not caught; keep marker kinds as literals next to their writer.

import { LEDGER_KINDS } from "../../src/core/record-kinds.ts";

export type SourceFile = { path: string; text: string };

const KINDS = LEDGER_KINDS.join("|");
const KIND_LITERAL = `["'\`](?:${KINDS})["'\`]`;
const KIND_CONST_DECL = new RegExp(`\\bconst\\s+(\\w+)\\s*=\\s*${KIND_LITERAL}`, "g");
const CREATE_COMMENT = /\bcreateComment\(/g;
const DECL_HEAD = /(?:\bfunction\s+(\w+)|\bconst\s+(\w+)\s*=)/g;

/** 1-based line of `index` in `text`. */
const lineOf = (text: string, index: number): number => text.slice(0, index).split("\n").length;

/** Text from `start` (just after an opening `(`) up to its matching `)`. */
function balancedText(text: string, start: number): string {
	let depth = 1;
	for (let i = start; i < text.length; i++) {
		if (text[i] === "(") depth++;
		else if (text[i] === ")" && --depth === 0) return text.slice(start, i);
	}
	return text.slice(start);
}

/** Names of functions declared in `text` whose return type is `AppendInput`. Parameters may hold braces, `=`, or `:`. */
function appendInputHelpers(text: string): string[] {
	const names: string[] = [];
	for (const m of text.matchAll(DECL_HEAD)) {
		const name = m[1] ?? m[2];
		const open = text.indexOf("(", (m.index ?? 0) + m[0].length);
		if (open < 0) continue;
		const after = text.slice(open + 1 + balancedText(text, open + 1).length + 1);
		if (/^\s*:\s*AppendInput\b/.test(after)) names.push(name);
	}
	return names;
}

/** Names of `const` bindings in `text` that hold a ledger kind literal. */
function kindConstants(text: string): string[] {
	return [...text.matchAll(KIND_CONST_DECL)].map((m) => m[1]);
}

function kindWrites(file: SourceFile): string[] {
	const consts = kindConstants(file.text);
	const first = `(?:${KIND_LITERAL}${consts.length ? `|(?:${consts.join("|")})\\b` : ""})`;
	const pattern = new RegExp(`\\b(?:writeMarked|registerKind)\\(\\s*${first}`, "g");
	return [...file.text.matchAll(pattern)].map((m) => `${file.path}:${lineOf(file.text, m.index ?? 0)}`);
}

function appendInputComments(file: SourceFile, helpers: RegExp | null): string[] {
	if (!helpers) return [];
	return [...file.text.matchAll(CREATE_COMMENT)]
		.filter((m) => helpers.test(balancedText(file.text, (m.index ?? 0) + m[0].length)))
		.map((m) => `${file.path}:${lineOf(file.text, m.index ?? 0)}`);
}

/** Names of every function declared to return `AppendInput` across `files`. */
export function collectAppendInputHelpers(files: SourceFile[]): string[] {
	return [...new Set(files.flatMap((f) => appendInputHelpers(f.text)))];
}

export function scanLedgerCommentWrites(files: SourceFile[]): string[] {
	const names = collectAppendInputHelpers(files);
	const helpers = names.length ? new RegExp(`\\b(?:${names.join("|")})\\(`) : null;
	return files.flatMap((f) => [...kindWrites(f), ...appendInputComments(f, helpers)]);
}
