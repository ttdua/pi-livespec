// Grep gate (design D1, D5): units and questions are read through `readChange` only. No source file outside the
// reader seam reads `.units` or `.questions` from a `parseChange(` result, directly or through a variable.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

const SRC = new URL("../../src/", import.meta.url).pathname;
const ALLOWED = new Set(["core/read-change.ts", "core/change.ts", "core/unit-parse.ts", "commands/migrate-comments.ts"]);

const DIRECT = /parseChange\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\.(units|questions)\b/;
const BOUND = /(?:const|let)\s+(\w+)\s*=\s*parseChange\(/g;

/** The `parseChange(` results that `text` reads units or questions from, as short descriptions. */
export function unitReads(text: string): string[] {
	const out: string[] = [];
	const direct = DIRECT.exec(text);
	if (direct) out.push(direct[0]);
	for (const m of text.matchAll(BOUND)) {
		const name = m[1] as string;
		if (new RegExp(`\\b${name}\\.(units|questions)\\b`).test(text)) out.push(`${name} = parseChange(…); ${name}.units|questions`);
	}
	return out;
}

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const path = join(dir, e.name);
		if (e.isDirectory()) return sourceFiles(path);
		return e.name.endsWith(".ts") ? [path] : [];
	});
}

describe("parseChange gate", () => {
	test("the scan finds direct and bound reads", () => {
		expect(unitReads("const u = parseChange(issue.body).units;")).toHaveLength(1);
		expect(unitReads("const q = parseChange(f(body)).questions.find((x) => x);")).toHaveLength(1);
		expect(unitReads("const change = parseChange(body);\nchange.questions.map(x);")).toHaveLength(1);
		expect(unitReads("const caps = parseChange(body).header.capabilities;")).toEqual([]);
		expect(unitReads("const c = readChange(body, entries).units;")).toEqual([]);
	});

	test("no source file outside the reader seam reads units or questions from parseChange", () => {
		const offenders = sourceFiles(SRC)
			.map((path) => ({ file: relative(SRC, path), reads: unitReads(readFileSync(path, "utf8")) }))
			.filter((f) => !ALLOWED.has(f.file) && f.reads.length > 0);
		expect(offenders).toEqual([]);
	});
});
