import { describe, expect, test } from "vitest";
import { MemoryWorld } from "../forge/memory-forge.ts";
import { publishSurface } from "../../src/ship/publish-surface.ts";
import type { Forge, PullRequest, WriteResult } from "../../src/forge/types.ts";
import { BOT_LOGIN, OTHER_LOGIN } from "../forge/world.ts";

const status = (text: string) => `<!-- livespec:surface:status -->\n${text}`;
const rendered = (text: string) => ({ title: "t", body: `body ${text}`, status: status(text) });

async function setup() {
	const world = new MemoryWorld();
	const pr = await world.forge.createPullRequest({ head: "b", base: "main", title: "t", body: "", draft: true });
	return { world, forge: world.forge, pr: pr.number };
}
const statuses = async (forge: Forge, pr: number) => (await forge.listComments(pr)).filter((c) => c.body.startsWith("<!-- livespec:surface:status"));

describe("publishSurface", () => {
	test("creates the status comment when missing and writes the body", async () => {
		const { forge, pr } = await setup();
		const out = await publishSurface(forge, pr, rendered("one"), BOT_LOGIN);
		expect(out).toEqual({ body: "written", status: "written" });
		expect((await forge.getPullRequest(pr)).body).toBe("body one");
		expect(await statuses(forge, pr)).toHaveLength(1);
	});

	test("Edited in place", async () => {
		const { forge, pr } = await setup();
		await publishSurface(forge, pr, rendered("one"), BOT_LOGIN);
		await publishSurface(forge, pr, rendered("two"), BOT_LOGIN);
		const found = await statuses(forge, pr);
		expect(found).toHaveLength(1);
		expect(found[0]?.body).toContain("two");
	});

	test("two existing: the oldest is edited, the other left", async () => {
		const { forge, pr } = await setup();
		const first = await forge.createComment(pr, status("old1"));
		await forge.createComment(pr, status("old2"));
		await publishSurface(forge, pr, rendered("new"), BOT_LOGIN);
		const found = await statuses(forge, pr);
		expect(found.find((c) => c.id === first.id)?.body).toContain("new");
		expect(found.filter((c) => c.body.includes("old2"))).toHaveLength(1);
	});

	test("a status comment of another account is ignored", async () => {
		const { world, forge, pr } = await setup();
		await world.postComment(pr, OTHER_LOGIN, status("theirs"));
		await publishSurface(forge, pr, rendered("mine"), BOT_LOGIN);
		expect(await statuses(forge, pr)).toHaveLength(2);
	});

	test("Body write conflicts twice", async () => {
		const { forge, pr } = await setup();
		let attempts = 0;
		const conflicting = Object.create(forge, {
			updatePullRequest: { value: async (): Promise<WriteResult<PullRequest>> => { attempts++; return { status: "conflict", current: "x" as never, changed: ["body"] }; } },
		}) as Forge;
		const out = await publishSurface(conflicting, pr, rendered("one"), BOT_LOGIN);
		expect(attempts).toBe(2);
		expect(out.body).toBe("failed");
		expect(out.status).toBe("written");
		expect(out.message).toMatch(/pull request body/);
	});

	test("first body write conflicts, second succeeds", async () => {
		const { forge, pr } = await setup();
		let calls = 0;
		const once = Object.create(forge, {
			updatePullRequest: {
				value: async (n: number, p: { title?: string; body?: string }, expect: never): Promise<WriteResult<PullRequest>> =>
					++calls === 1 ? { status: "conflict", current: "x" as never, changed: ["body"] } : forge.updatePullRequest(n, p, expect),
			},
		}) as Forge;
		const out = await publishSurface(once, pr, rendered("one"), BOT_LOGIN);
		expect(calls).toBe(2);
		expect(out.body).toBe("written");
		expect((await forge.getPullRequest(pr)).body).toBe("body one");
	});

	test("a throwing forge write is reported, not thrown", async () => {
		const { forge, pr } = await setup();
		const broken = Object.create(forge, { createComment: { value: async () => { throw new Error("boom"); } } }) as Forge;
		const out = await publishSurface(broken, pr, rendered("one"), BOT_LOGIN);
		expect(out).toMatchObject({ body: "written", status: "failed" });
		expect(out.message).toContain("boom");
	});
});
