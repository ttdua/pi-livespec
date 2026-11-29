import { afterEach, describe, expect, test } from "vitest";
import { defaultGitExec } from "../../src/engine/git-exec.ts";
import { createLedger } from "../../src/ledger/index.ts";
import { readOwnRecords } from "../../src/ledger/records.ts";
import { makeRepo } from "../helpers/repo.ts";
import { cleanupDirs } from "../tools/helpers.ts";
import { MemoryWorld } from "../forge/memory-forge.ts";
import { BOT_LOGIN } from "../forge/world.ts";

afterEach(async () => {
	await cleanupDirs();
});

describe("readOwnRecords", () => {
	test("No ledger", async () => {
		const root = await makeRepo();
		const world = new MemoryWorld();
		const n = await world.seedIssue({ title: "per-ip-cap", body: "", labels: ["livespec"] });
		const read = await readOwnRecords(world.forge, createLedger(defaultGitExec, root), n, { login: BOT_LOGIN });
		expect(read.records.filter((r) => r.source === "ledger")).toEqual([]);
		expect(read.warnings).toEqual([]);
	});
});
