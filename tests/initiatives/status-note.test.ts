// change-initiatives "Initiative status note": the note sits after Goal and Capabilities and before ## Changes,
// shows the changes checked over all entries and the ready entries, and its counts follow a tick.

import { describe, expect, it } from "vitest";
import { initiativeBody, parseInitiative } from "../../src/core/initiative.ts";
import { renderInitiativeNote } from "../../src/core/initiative-note.ts";
import { joinLines, splitLines } from "../../src/core/lines.ts";
import { sectionText } from "../../src/core/sections.ts";
import { writeStatusNote } from "../../src/core/status-note.ts";
import { tickChange } from "../../src/core/tick.ts";
import { refreshInitiativeNote } from "../../src/initiatives/status-note.ts";
import { MemoryWorld } from "../forge/memory-forge.ts";

const OPEN = "<!-- livespec:status -->";
const CLOSE = "<!-- /livespec:status -->";

/** Initiative #30-like body: three entries, the first ticked, #35 depending on the merged #34. */
function trackingBody(changes: string[]): string {
	return `${initiativeBody("Limit requests", ["rate-limit"])}${changes.map((c) => `${c}\n`).join("")}`;
}

describe("initiative status note", () => {
	it("Progress on the initiative", async () => {
		const w = new MemoryWorld();
		const done = await w.seedIssue({ title: "add-request-context", body: "Depends: —\n", labels: ["livespec"] });
		const ready = await w.seedIssue({ title: "rate-limit", body: "Depends: —\n", labels: ["livespec"] });
		const started = await w.seedIssue({ title: "audit-log", body: "Branch: livespec/audit-log\nDepends: —\n", labels: ["livespec"] });
		const changes = [`- [x] #${done} add-request-context — Depends: —`, `- [ ] #${ready} rate-limit — Depends: —`, `- [ ] #${started} audit-log — Depends: —`];
		const t = await w.seedIssue({ title: "limits", body: trackingBody(changes), labels: ["livespec:initiative"] });
		const before = sectionText(await w.bodyOf(t), "Changes");
		await refreshInitiativeNote(w.forge, t);
		const body = await w.bodyOf(t);
		expect(body).toContain("1 of 3 changes done");
		expect(body).toContain(`#${ready} rate-limit`);
		expect(body).not.toContain(`**Ready:** #${started}`);
		expect(sectionText(body, "Changes")).toBe(before);
	});

	it("places the region after Goal and Capabilities and before ## Changes", () => {
		const body = writeStatusNote(trackingBody(["- [ ] #1 a — Depends: —"]), renderInitiativeNote({ checked: 0, total: 1, ready: [] }, true));
		const texts = splitLines(body).map((l) => l.text);
		const goal = texts.indexOf("Goal: Limit requests");
		const caps = texts.indexOf("Capabilities: [rate-limit]");
		const open = texts.indexOf(OPEN);
		const close = texts.indexOf(CLOSE);
		const changes = texts.indexOf("## Changes");
		expect(goal).toBeLessThan(caps);
		expect(caps).toBeLessThan(open);
		expect(open).toBeLessThan(close);
		expect(close).toBeLessThan(changes);
		const parsed = parseInitiative(body);
		expect(parsed.goal).toBe("Limit requests");
		expect(parsed.capabilities).toEqual(["rate-limit"]);
		expect(parsed.changes).toHaveLength(1);
	});

	it("Tick rewrites the note", () => {
		const changes = ["- [x] #34 add-request-context — Depends: —", "- [ ] #35 rate-limit — Depends: #34", "- [ ] #36 audit-log — Depends: #35"];
		const body = writeStatusNote(trackingBody(changes), renderInitiativeNote({ checked: 1, total: 3, ready: [{ number: 35, name: "rate-limit" }] }, true));
		const out = tickChange(body, 35);
		const before = splitLines(body);
		const after = splitLines(out);
		expect(after).toHaveLength(before.length);
		const changed = after.flatMap((l, i) => (l.text === before[i]?.text ? [] : [l.text]));
		expect(changed).toEqual([expect.stringContaining("2 of 3 changes done"), "- [x] #35 rate-limit — Depends: #34"]);
		expect(joinLines(after)).toBe(out);
	});

	it("a body without a region keeps every byte on a tick", () => {
		const body = trackingBody(["- [ ] #35 rate-limit — Depends: —"]);
		expect(tickChange(body, 35)).toBe(body.replace("- [ ] #35", "- [x] #35"));
	});
});
