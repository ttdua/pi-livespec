// Tick and untick of one change line of an initiative body; every other byte stays (unit done state is a ledger entry).

import { CHANGE_ENTRY, parseInitiative } from "./initiative.ts";
import { withInitiativeCounts } from "./initiative-note.ts";
import { type Line, joinLines } from "./lines.ts";

export class TickError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TickError";
	}
}

function replaceLine(lines: Line[], index: number, text: string): string {
	const out = lines.slice();
	out[index] = { text, eol: (lines[index] as Line).eol };
	return joinLines(out);
}

function flipChange(body: string, n: number, checked: boolean): string {
	const init = parseInitiative(body);
	const entry = init.changes.find((c) => c.number === n);
	if (!entry) throw new TickError(`change #${n} not found`);
	if (entry.checked === checked) throw new TickError(`change #${n} is already ${checked ? "checked" : "unchecked"}`);
	const text = (init.lines[entry.line] as Line).text;
	if (!CHANGE_ENTRY.test(text)) throw new TickError(`change #${n} line is malformed`);
	// The initiative status note's counts follow the flipped checkbox in the same write.
	return withInitiativeCounts(replaceLine(init.lines, entry.line, text.replace(/^- \[[ x]\]/, checked ? "- [x]" : "- [ ]")));
}

export function tickChange(body: string, n: number): string {
	return flipChange(body, n, true);
}
export function untickChange(body: string, n: number): string {
	return flipChange(body, n, false);
}
