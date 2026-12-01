import { seedChange } from "../helpers/legacy-to-ledger.ts";
// approver-adapters "Answer on the forge", "Adapter configuration" and "Gate quiet period" through `spec_gate define`:
// the gate comment is always posted, the in-session ask opens in parallel, and the forge pick reads the answer once.

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import { parseGateComment } from "../../src/forge/markers.ts";
import { setSession } from "../../src/hooks/session-store.ts";
import { pollApprovals } from "../../src/interaction/poll.ts";
import { BRIEFING } from "../helpers/briefing.ts";
import { gateLedger, gateTitle, latestGateRequest, reactOnGate } from "../helpers/approve-gate.ts";
import { pickByLabel } from "../helpers/menu.ts";
import { commitAll, writeIn } from "../helpers/repo.ts";
import type { FakeUI, SelectFn } from "../hooks/fake-pi.ts";
import { CHANGE_BRANCH, resumeBody } from "../hooks/helpers.ts";
import { cleanupDirs, textOf, type ToolHarness, toolHarness } from "./helpers.ts";

afterEach(async () => {
	setSession(undefined);
	await cleanupDirs();
});

const SPEC = readFileSync(new URL("../fixtures/rate-limit.spec.md", import.meta.url), "utf8");
const FORGE_PICK = "Answer on the forge";
type Gate = ToolHarness & { n: number };

/** A define change whose every check passes; `config` replaces the project config. */
async function defineChange(o: { ui?: FakeUI; config?: string } = {}): Promise<Gate> {
	const h = await toolHarness({ branch: CHANGE_BRANCH, ...(o.ui ? { ui: o.ui } : {}), ...(o.config ? { config: o.config } : {}) });
	const base = h.git("rev-parse", "HEAD");
	await writeIn(h.root, "specs/rate-limit/spec.md", SPEC);
	commitAll(h.root, "spec");
	const n = await seedChange(h, { title: "per-ip-cap", body: resumeBody(base), labels: ["livespec", "livespec:phase/define"] });
	await h.session.refresh();
	return { ...h, n };
}

async function phaseOf(h: Gate): Promise<string[]> {
	return (await h.world.forge.getIssue(h.n)).labels.filter((l) => l.startsWith("livespec:phase/"));
}

/** A human who, when the gate summary shows, first runs `before` (e.g. reacts on the web), then picks `label`. */
function human(label: string, before: (h: Gate) => Promise<void> = async () => {}, holder: { h?: Gate } = {}): { ui: FakeUI; holder: { h?: Gate }; shown: string[] } {
	const shown: string[] = [];
	const select: SelectFn = async (title, options) => {
		if (title === "Add notes?") return "No notes";
		shown.push(title);
		if (holder.h) await before(holder.h);
		return pickByLabel(options, label);
	};
	return { ui: { hasUI: true, select }, holder, shown };
}

async function gateWith(label: string, before?: (h: Gate) => Promise<void>, config?: string) {
	const asked = human(label, before);
	const h = await defineChange({ ui: asked.ui, ...(config ? { config } : {}) });
	asked.holder.h = h;
	return { h, shown: asked.shown };
}

describe("dispatchGate", () => {
	test("Default chain and a gate", async () => {
		let commentsAtDialog = -1;
		const { h, shown } = await gateWith(FORGE_PICK, async (g) => {
			commentsAtDialog = (await g.world.forge.listComments(g.n)).filter((c) => parseGateComment(c.body) !== null).length;
		});
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect(shown).toHaveLength(1);
		expect(commentsAtDialog).toBe(1);
		expect(await gateLedger(h, "gate-request")).toHaveLength(1);
	});

	test("Gate without UI", async () => {
		const h = await defineChange();
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect(h.ctx.ui.select).not.toHaveBeenCalled();
		expect(textOf(out)).toContain("pending on the forge");
		const gates = (await h.world.forge.listComments(h.n)).filter((c) => parseGateComment(c.body) !== null);
		expect(gates).toHaveLength(1);
		expect(gates[0]?.body).toContain("Your reaction counts after 2 minutes");
		expect(await phaseOf(h)).toEqual(["livespec:phase/define"]);
	});

	test("read-only forge refuses and asks nothing", async () => {
		const asked = human("approve");
		const h = await defineChange({ ui: asked.ui });
		asked.holder.h = h;
		h.session.accountBlock = "blocked for the test";
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError).toBe(true);
		expect(asked.shown).toEqual([]);
		expect(await gateLedger(h, "gate-request")).toEqual([]);
	});

	test("Pick the forge in the dialog", async () => {
		const { h } = await gateWith(FORGE_PICK, (g) => reactOnGate(g, "define").then(() => undefined));
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect(textOf(out)).toContain("approved by");
		const [result] = await gateLedger(h, "gate-result");
		expect(result).toMatchObject({ phase: "define", outcome: "approved", adapter: "forge", by: "alice" });
		expect(await gateTitle(h, "define")).toBe("## ✅ Define gate — approved");
		expect(await phaseOf(h)).toEqual(["livespec:phase/plan"]);
	});

	test("Forge pick skips the quiet period", async () => {
		const tenSecondsAgo = () => new Date(Date.now() - 10_000).toISOString();
		const { h } = await gateWith(FORGE_PICK, (g) => reactOnGate(g, "define", { at: tenSecondsAgo() }).then(() => undefined));
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect((await gateLedger(h, "gate-result"))[0]).toMatchObject({ outcome: "approved", adapter: "forge" });
	});

	test("Forge picked before answering", async () => {
		const { h } = await gateWith(FORGE_PICK);
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect(textOf(out)).toContain("pending on the forge");
		expect(await gateLedger(h, "gate-answer")).toEqual([]);
		expect(await phaseOf(h)).toEqual(["livespec:phase/define"]);
	});

	test("Esc leaves the gate pending and reads no forge answer, even with a 👍 on it", async () => {
		const { h } = await gateWith(undefined as unknown as string, (g) => reactOnGate(g, "define", { at: new Date(Date.now() - 10_000).toISOString() }).then(() => undefined));
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect(textOf(out)).toContain("pending on the forge");
		expect(await gateLedger(h, "gate-answer")).toEqual([]);
		expect(await phaseOf(h)).toEqual(["livespec:phase/define"]);
	});

	test("Forge pick on a gate whose HEAD moved supersedes it instead of applying the 👍", async () => {
		const { h } = await gateWith(FORGE_PICK, async (g) => {
			await reactOnGate(g, "define");
			await writeIn(g.root, "src/moved.ts", "x\n");
			commitAll(g.root, "moved");
		});
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect((await gateLedger(h, "gate-result"))[0]).toMatchObject({ superseded: true });
		expect(await gateTitle(h, "define")).toBe("## ⚪ Define gate — superseded");
		expect(await phaseOf(h)).toEqual(["livespec:phase/define"]);
	});

	test("In-session answer settles the comment", async () => {
		const { h } = await gateWith("approve");
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect((await gateLedger(h, "gate-result"))[0]).toMatchObject({ outcome: "approved", adapter: "in-session" });
		expect(await gateTitle(h, "define")).toBe("## ✅ Define gate — approved");
		expect(await phaseOf(h)).toEqual(["livespec:phase/plan"]);
	});

	test("In-session answer first", async () => {
		const { h } = await gateWith("approve");
		await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		await reactOnGate(h, "define", { down: true, reply: "no" });
		await pollApprovals(h.session);
		const results = await gateLedger(h, "gate-result");
		expect(results).toHaveLength(1);
		expect(results[0]).toMatchObject({ outcome: "approved", adapter: "in-session" });
		expect(await gateLedger(h, "gate-answer")).toHaveLength(1);
	});

	test("Forge answer first", async () => {
		// A parallel session completes the gate from a 👍 while this session's dialog is open.
		const { h } = await gateWith("approve", async (g) => {
			await reactOnGate(g, "define");
			const other = await toolHarnessPoll(g);
			await other;
		});
		const out = await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect(out.isError, textOf(out)).toBe(false);
		expect(textOf(out)).toContain("already answered on the forge");
		const answers = await gateLedger(h, "gate-answer");
		expect(answers).toHaveLength(1);
		expect((answers[0]?.answer as { adapter?: string }).adapter).toBe("forge");
		expect(await gateLedger(h, "gate-result")).toHaveLength(1);
	});

	test("No adapter available: spec_question still refuses", async () => {
		const h = await defineChange();
		await h.world.forge.updateIssueBody(h.n, (await h.world.bodyOf(h.n)).replace("- [x] Q1 (blocking)", "- [ ] Q1 (blocking)"), (await h.world.forge.getIssue(h.n)).version);
		await h.session.refresh();
		const before = (await h.world.forge.listComments(h.n)).length;
		const out = await h.call("spec_question", { text: "Per IP or per token?", candidates: [{ label: "per IP", description: "One cap per IP." }, { label: "per token", description: "One cap per token." }], recommended: "A", rationale: "The spec names IPs." });
		expect(out.isError).toBe(true);
		expect(textOf(out)).toContain("interaction.adapter");
		expect((await h.world.forge.listComments(h.n)).length).toBe(before);
	});
});

/** Another session's poll, simulated with this session's poll while the dialog is open: it completes the forge answer. */
async function toolHarnessPoll(h: Gate): Promise<void> {
	await h.session.refresh();
	await pollApprovals(h.session);
}

describe("gate comment surface", () => {
	test("the gate request names the issue as surface for define", async () => {
		const h = await defineChange();
		await h.call("spec_gate", { target: "define", briefing: BRIEFING });
		expect((await latestGateRequest(h, "define")).surface).toEqual({ kind: "issue", number: h.n });
	});
});
