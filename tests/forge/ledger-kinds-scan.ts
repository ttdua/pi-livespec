// Static check (design D12, ledger-store "No ledger"): ledger kinds are never written as forge comments.
// Flags `writeMarked("<kind>"` / `registerKind("<kind>"` for each LEDGER_KINDS literal, and `createComment(`
// whose argument calls a function declared to return `AppendInput`. Pure: the caller supplies the files.

import { LEDGER_KINDS } from "../../src/core/record-kinds.ts";

export type SourceFile = { path: string; text: string };

const KIND_CALL = new RegExp(`\\b(?:writeMarked|registerKind)\\(\\s*["'\`](?:${LEDGER_KINDS.join("|")})["'\`]`, "g");
const HELPER_DECL = /(?:function\s+(\w+)|const\s+(\w+)\s*=)[^\n{=]*\):\s*AppendInput\b/g;
const CREATE_COMMENT = /\bcreateComment\(/g;

/** 1-based line of `index` in `text`. */
const lineOf = (text: string, index: number): number => text.slice(0, index).split("\n").length;

/** Names of functions in `text` declared to return `AppendInput`. */
function appendInputHelpers(text: string): string[] {
	return [...text.matchAll(HELPER_DECL)].map((m) => m[1] ?? m[2] ?? "");
}

/** The text of the call arguments that open at `start` (just after `(`), up to the matching `)`. */
function argumentsText(text: string, start: number): string {
	let depth = 1;
	for (let i = start; i < text.length; i++) {
		if (text[i] === "(") depth++;
		else if (text[i] === ")" && --depth === 0) return text.slice(start, i);
	}
	return text.slice(start);
}

function kindWrites(file: SourceFile): string[] {
	return [...file.text.matchAll(KIND_CALL)].map((m) => `${file.path}:${lineOf(file.text, m.index ?? 0)}`);
}

function appendInputComments(file: SourceFile): string[] {
	const helpers = appendInputHelpers(file.text);
	if (helpers.length === 0) return [];
	return [...file.text.matchAll(CREATE_COMMENT)]
		.filter((m) => {
			const args = argumentsText(file.text, (m.index ?? 0) + m[0].length);
			return helpers.some((h) => new RegExp(`\\b${h}\\(`).test(args));
		})
		.map((m) => `${file.path}:${lineOf(file.text, m.index ?? 0)}`);
}

export function scanLedgerCommentWrites(files: SourceFile[]): string[] {
	return files.flatMap((f) => [...kindWrites(f), ...appendInputComments(f)]);
}
