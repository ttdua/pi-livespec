// Grep gate (design D1, D5): units and questions are read through `readChange` only. No source file outside the
// reader seam reads `.units` or `.questions` from a `parseChange(` result, directly or through a variable.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

const SRC = new URL("../../src/", import.meta.url).pathname;
const ALLOWED = new Set(["core/read-change.ts", "core/change.ts", "core/unit-parse.ts", "commands/migrate-comments.ts"]);

const CALL = String.raw`parseChange\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
const DIRECT = new RegExp(`${CALL}\\s*\\??\\.\\s*(?:units|questions)\\b|${CALL}\\s*\\??\\.?\\s*\\[\\s*["'\`](?:units|questions)["'\`]\\s*\\]`);
const BOUND = /(?:const|let|var)\s+(\w+)\s*=\s*parseChange\(/g;
const DESTRUCTURED = /(?:const|let|var)\s*\{[^}]*\b(?:units|questions)\b[^}]*\}\s*=\s*parseChange\(/;
const ALIAS = /\bparseChange\s+as\s+\w+/;
/** `parseChange(...)` passed as an argument to a callee that is not known to read the header only: it may read units. */
const HEADER_ONLY = "declaredCapabilities|initiativeNumber|dependencyNumbers|changeDependencies|readDependencyCtx";
const AS_ARGUMENT = new RegExp(`[(,]\\s*${CALL}(?!\\s*\\??\\.)`);
const HEADER_ONLY_CALL = new RegExp(`\\b(?:${HEADER_ONLY})\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\bparseChange\\(`, "g");

/** The `parseChange(` results that `text` reads units or questions from, as short descriptions. */
export function unitReads(text: string): string[] {
	const out: string[] = [];
	const direct = DIRECT.exec(text);
	if (direct) out.push(direct[0]);
	if (DESTRUCTURED.test(text)) out.push("{ units|questions } = parseChange(…)");
	if (ALIAS.test(text)) out.push("parseChange imported under an alias");
	if (AS_ARGUMENT.test(text.replace(HEADER_ONLY_CALL, ""))) out.push("parseChange(…) passed as an argument");
	for (const m of text.matchAll(BOUND)) {
		const name = m[1] as string;
		if (new RegExp(`\\b${name}(?:\\??\\.\\s*(?:units|questions)\\b|\\s*\\[\\s*["'\`](?:units|questions)["'\`]\\s*\\])`).test(text)) out.push(`${name} = parseChange(…); ${name}.units|questions`);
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
		expect(unitReads("import { parseChange as pc } from './change.ts';")).toHaveLength(1);
		expect(unitReads("const { units } = parseChange(body);")).toHaveLength(1);
		expect(unitReads("const u = parseChange(body)?.units;")).toHaveLength(1);
		expect(unitReads("const u = parseChange(body)['units'];")).toHaveLength(1);
		expect(unitReads("const c = parseChange(body);\nc?.questions;\nc['units'];")).toHaveLength(1);
		expect(unitReads("validateUnits(parseChange(next));")).toHaveLength(1);
		expect(unitReads("const h = parseChange(body).header;")).toEqual([]);
		expect(unitReads("x.flatMap((d) => (parseChange(body).header.depends ?? []));")).toEqual([]);
		expect(unitReads("initiativeNumber(parseChange(body)) === t;")).toEqual([]);
		expect(unitReads("changeDependencies(forge, { issue, change: parseChange(issue.body) });")).toEqual([]);
	});

	test("no source file outside the reader seam reads units or questions from parseChange", () => {
		const offenders = sourceFiles(SRC)
			.map((path) => ({ file: relative(SRC, path), reads: unitReads(readFileSync(path, "utf8")) }))
			.filter((f) => !ALLOWED.has(f.file) && f.reads.length > 0);
		expect(offenders).toEqual([]);
	});
});
