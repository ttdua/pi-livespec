import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";
import { scanLedgerCommentWrites } from "./ledger-kinds-scan.ts";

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
