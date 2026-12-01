// Parser of one unit block (heading, field lines, optional status line), shared by the body
// reader and the ledger `unit-plan` reader so `unitDigest` sees the same lines either way.

import type { Unit } from "./change.ts";
import type { Line } from "./lines.ts";

export const UNIT_HEADING = /^### (U\d+) — (.*)$/;
const STATUS = /^- \[[ xX]\] \S.*$/;
const FIELD = /^(Covers|Difficulty|Tags|Files|Done means|Scenarios|Depends|Fixes|Verify|Kind):[ \t]*(.*?)\s*$/;
const LABELLED = /^- \[([^\]\s][^\]]*)\]\s+(.*?)\s*$/;

export function splitList(value: string): string[] {
	return value
		.split(",")
		.map((s) => s.trim())
		.filter((s) => s !== "" && s !== "—");
}

function bracketList(value: string): string[] {
	const m = /^\[(.*)\]$/.exec(value.trim());
	return splitList(m ? (m[1] as string) : value);
}

export function parseUnit(lines: Line[], start: number, end: number, withStatus = true): Unit {
	const head = UNIT_HEADING.exec((lines[start] as Line).text);
	// The status line is the block's last line; any other checkbox line is a list item.
	const statusLine = withStatus && STATUS.test((lines[end] as Line).text) ? end : -1;
	const statusText = statusLine === -1 ? "" : (lines[statusLine] as Line).text;
	const unit: Unit = {
		id: head?.[1] as string,
		title: (head?.[2] as string).trim(),
		covers: [],
		files: [],
		doneMeans: [],
		scenarios: [],
		depends: [],
		fixes: [],
		done: statusText.startsWith("- [x]"),
		raw: {},
		source: "body",
		block: lines.slice(start, statusLine === -1 ? end + 1 : statusLine).map((l) => l.text),
	};
	let list: "Done means" | "Scenarios" | undefined;
	for (let i = start + 1; i <= end; i++) {
		if (i === statusLine) continue;
		const text = (lines[i] as Line).text;
		const f = FIELD.exec(text);
		if (f) {
			applyField(unit, f[1] as string, f[2] as string);
			list = f[1] === "Done means" || f[1] === "Scenarios" ? f[1] : undefined;
			continue;
		}
		const item = LABELLED.exec(text);
		if (list && item) {
			const label = item[1] as string;
			const rest = item[2] as string;
			if (list === "Done means") unit.doneMeans.push({ label, text: rest });
			else unit.scenarios.push({ label, ref: rest });
			(unit.raw[list] ??= []).push(text.trimEnd());
		}
	}
	return unit;
}

function applyField(unit: Unit, name: string, value: string): void {
	switch (name) {
		case "Covers":
			unit.covers = splitList(value);
			break;
		case "Difficulty":
			unit.difficulty = value;
			break;
		case "Tags":
			unit.tags = bracketList(value);
			break;
		case "Files":
			unit.files = splitList(value);
			break;
		case "Depends":
			unit.depends = splitList(value);
			break;
		case "Fixes":
			unit.fixes = splitList(value);
			break;
		case "Verify": {
			const m = /^`(.*)`$/.exec(value);
			unit.verify = m ? (m[1] as string) : value;
			break;
		}
		case "Kind":
			if (value === "refactor") unit.kind = "refactor";
			break;
	}
	if (name !== "Done means" && name !== "Scenarios") unit.raw[name] = [value];
	else unit.raw[name] = [];
}

/** The `Unit` of a `unit-plan` entry: `block` is the body lines after the heading, no status line. */
export function unitFromBlock(id: string, title: string, block: string[]): Unit {
	const lines: Line[] = [`### ${id} — ${title}`, ...block].map((text) => ({ text, eol: "\n" }));
	return { ...parseUnit(lines, 0, lines.length - 1, false), source: "ledger" };
}
