import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";
import { isLedgerKind } from "../../src/core/record-kinds.ts";
import { registerKind } from "../../src/forge/markers.ts";
import { collectAppendInputHelpers, scanLedgerCommentWrites } from "./ledger-kinds-scan.ts";

const ROOT = join(import.meta.dirname, "..", "..");

/** Every `.ts` file under `src/`, read as `{ path, text }` with a repo-relative path. */
function sourceFiles(): { path: string; text: string }[] {
	const dir = join(ROOT, "src");
	return readdirSync(dir, { recursive: true, encoding: "utf8" })
		.filter((f) => f.endsWith(".ts"))
		.map((f) => ({ path: relative(ROOT, join(dir, f)), text: readFileSync(join(dir, f), "utf8") }));
}

describe("ledger kinds are never forge comments", () => {
	test("writeMarked with a ledger kind literal is flagged", () => {
		const text = `import { writeMarked } from "./markers.ts";\n\nexport const x = writeMarked("decision", "d1", {});\n`;
		expect(scanLedgerCommentWrites([{ path: "src/a.ts", text }])).toEqual(["src/a.ts:3"]);
	});

	test("the unit and question kinds are ledger kinds, not markers", () => {
		for (const k of ["unit-plan", "unit-done", "question-open"]) {
			expect(isLedgerKind(k)).toBe(true);
			expect(() => registerKind(k)).toThrow();
		}
	});

	test("registerKind with a ledger kind literal is flagged", () => {
		const text = `registerKind('receipt');\n`;
		expect(scanLedgerCommentWrites([{ path: "src/b.ts", text }])).toEqual(["src/b.ts:1"]);
	});

	test("createComment of an AppendInput helper is flagged", () => {
		const text = [
			"export function decisionComment(r: Rec): AppendInput {",
			"\treturn { kind: \"decision\", id: r.id, data: r };",
			"}",
			"",
			"export async function run(f: Forge) {",
			"\tawait f.createComment(n, decisionComment(r));",
			"}",
		].join("\n");
		expect(scanLedgerCommentWrites([{ path: "src/c.ts", text }])).toEqual(["src/c.ts:6"]);
	});

	test("createComment of an arrow AppendInput helper is flagged", () => {
		const text = "const dispatchComment = (d: Data): AppendInput => ({ kind: \"dispatch\", id: d.id, data: d });\nawait createComment(n, dispatchComment(d));\n";
		expect(scanLedgerCommentWrites([{ path: "src/d.ts", text }])).toEqual(["src/d.ts:2"]);
	});

	test("createComment of a helper declared in another file is flagged", () => {
		const decl = "export function decisionComment(r: Rec): AppendInput {\n\treturn { kind: \"decision\", id: r.id, data: r };\n}\n";
		const caller = "import { decisionComment } from \"./records.ts\";\n\nawait f.createComment(n, decisionComment(r));\n";
		expect(
			scanLedgerCommentWrites([
				{ path: "src/records.ts", text: decl },
				{ path: "src/run.ts", text: caller },
			]),
		).toEqual(["src/run.ts:3"]);
	});

	test("createComment of a helper with an object-literal parameter is flagged", () => {
		const text = [
			"export function aggregateComment(data: { round: number; head: string; reviews: string[] }): AppendInput {",
			"\treturn { kind: \"receipt\", id: data.head, data };",
			"}",
			"await f.createComment(n, aggregateComment({ round: 1, head: \"h\", reviews: [] }));",
		].join("\n");
		expect(scanLedgerCommentWrites([{ path: "src/g.ts", text }])).toEqual(["src/g.ts:4"]);
	});

	test("writeMarked with a same-file constant holding a ledger kind is flagged", () => {
		const text = "const K = \"receipt\";\nwriteMarked(K, \"id\", {});\n";
		expect(scanLedgerCommentWrites([{ path: "src/h.ts", text }])).toEqual(["src/h.ts:2"]);
	});

	test("collects AppendInput helper names from real src", () => {
		const names = collectAppendInputHelpers(sourceFiles());
		expect(names).toEqual(expect.arrayContaining(["decisionComment", "dispatchComment", "aggregateComment"]));
	});

	test("a clean fixture reports nothing", () => {
		const text = [
			"export function surfaceBody(s: Surface): string {",
			"\treturn writeMarked(\"surface\", \"status\", s);",
			"}",
			"export function receiptRecord(r: Rec): AppendInput {",
			"\treturn { kind: \"receipt\", id: r.id, data: r };",
			"}",
			"await createComment(n, surfaceBody(s));",
			"await appendRecord(w, n, receiptRecord(r));",
		].join("\n");
		expect(scanLedgerCommentWrites([{ path: "src/e.ts", text }])).toEqual([]);
	});

	test("every src/**/*.ts file is clean", () => {
		expect(scanLedgerCommentWrites(sourceFiles())).toEqual([]);
	});
});
