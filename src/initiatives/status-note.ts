// The status note of an initiative tracking issue (change-initiatives "Initiative status note"): the changes checked
// over all entries, the entries ready and not started, and the next human action, in the status region after the
// `Goal` and `Capabilities` lines. The `## Changes` list stays the checklist; only the region is rewritten.

import { parseChange } from "../core/change.ts";
import { type Initiative, parseInitiative } from "../core/initiative.ts";
import { type InitiativeNoteFacts, renderInitiativeNote } from "../core/initiative-note.ts";
import { writeStatusNote } from "../core/status-note.ts";
import { LABEL_LIVESPEC } from "../forge/labels.ts";
import type { Forge } from "../forge/types.ts";
import { dependencyFact, dependencyNumbers, mergedOn } from "./readiness.ts";

/** The facts of the note of `initiative`, read from the forge: open changes, and the states of the entries' dependencies. */
export async function initiativeNoteFacts(forge: Pick<Forge, "searchIssues" | "getIssue" | "getPullRequest">, initiative: Initiative): Promise<InitiativeNoteFacts> {
	const open = new Map((await forge.searchIssues({ labels: [LABEL_LIVESPEC], state: "open" })).map((i) => [i.number, i]));
	const merged = mergedOn(forge as Forge);
	const ready: InitiativeNoteFacts["ready"] = [];
	for (const e of initiative.changes) {
		const issue = open.get(e.number);
		if (e.checked || issue === undefined) continue;
		const change = parseChange(issue.body);
		if (change.header.branch !== undefined) continue;
		const deps = dependencyNumbers({ issue: { number: e.number }, change }, initiative);
		const states = await Promise.all(deps.map(async (n) => (await dependencyFact(open.get(n) ?? (await forge.getIssue(n)), merged)).state));
		if (states.every((s) => s === "merged")) ready.push({ number: e.number, name: e.name });
	}
	return { checked: initiative.changes.filter((c) => c.checked).length, total: initiative.changes.length, ready };
}

const WRITE_TRIES = 2;

/**
 * Rewrites the status note of tracking issue `t` with a version-checked write, retrying once over a fresh read after a
 * conflict; a second conflict throws. A body that already holds the note is not written.
 */
export async function refreshInitiativeNote(forge: Pick<Forge, "searchIssues" | "getIssue" | "getPullRequest" | "updateIssueBody" | "supportsAlerts">, t: number): Promise<void> {
	for (let i = 0; i < WRITE_TRIES; i++) {
		const read = await forge.getIssue(t);
		const note = renderInitiativeNote(await initiativeNoteFacts(forge, parseInitiative(read.body)), forge.supportsAlerts());
		const next = writeStatusNote(read.body, note);
		if (next === read.body) return;
		if ((await forge.updateIssueBody(t, next, read.version)).status === "written") return;
	}
	throw new Error(`the body of initiative #${t} changed twice while its status note was written; the next initiative write repairs it`);
}
