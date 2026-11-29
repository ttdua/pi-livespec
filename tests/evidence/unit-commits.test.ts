import { execFileSync } from "node:child_process";
import { describe, expect, test } from "vitest";
import { createGit } from "../../src/engine/git.ts";
import type { ChangeState } from "../../src/engine/state-types.ts";
import { unitCommits, unitTip } from "../../src/evidence/unit-commits.ts";
import { commitAll, makeRepo, writeIn } from "../helpers/repo.ts";

const run = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

async function commit(root: string, file: string, message: string): Promise<string> {
	await writeIn(root, file, `${message}\n`);
	commitAll(root, message);
	return run(root, "rev-parse", "HEAD");
}

async function base(): Promise<{ root: string; pre: string }> {
	const root = await makeRepo();
	return { root, pre: await commit(root, "README.md", "init") };
}

describe("unitCommits", () => {
	test("linear commits with trailers, oldest first", async () => {
		const { root, pre } = await base();
		const a = await commit(root, "a.ts", "one\n\nLivespec-Unit: U2");
		const b = await commit(root, "b.ts", "two\n\nLivespec-Unit: U2");
		const c = await commit(root, "c.ts", "three");
		expect(await unitCommits(createGit(root), pre, c)).toEqual([{ sha: a, unit: "U2" }, { sha: b, unit: "U2" }, { sha: c }]);
	});

	test("a merge of a side branch contributes only the first-parent non-merge commits", async () => {
		const { root, pre } = await base();
		run(root, "checkout", "-q", "-b", "side");
		await commit(root, "s1.ts", "side one");
		await commit(root, "s2.ts", "side two");
		run(root, "checkout", "-q", "-");
		const own = await commit(root, "own.ts", "own\n\nLivespec-Unit: U2");
		run(root, "merge", "--no-ff", "-q", "-m", "merge side", "side");
		const tip = run(root, "rev-parse", "HEAD");
		expect(await unitCommits(createGit(root), pre, tip)).toEqual([{ sha: own, unit: "U2" }]);
	});

	test("a trailer outside the last paragraph is ignored", async () => {
		const { root, pre } = await base();
		const a = await commit(root, "a.ts", "one\n\nLivespec-Unit: U2\n\nclosing words");
		expect(await unitCommits(createGit(root), pre, a)).toEqual([{ sha: a }]);
	});
});

describe("unitTip", () => {
	const state = (head: string, merged?: Record<string, string>): ChangeState => ({ git: { head }, subagents: { mergedLaneHeads: merged } }) as unknown as ChangeState;

	test("the merged lane head, else HEAD", () => {
		expect(unitTip(state("h", { U2: "lane" }), "U2")).toBe("lane");
		expect(unitTip(state("h", { U2: "lane" }), "U3")).toBe("h");
		expect(unitTip(state("h"), "U2")).toBe("h");
	});
});
