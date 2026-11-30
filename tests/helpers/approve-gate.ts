// Answers a pending prose gate the way a human does on the web: an optional reply under the gate comment, then 👍 (or
// 👎) on it, both by `alice` with write access; then the poll runs. The reaction is older than any quiet period.

import type { GateRequestData } from "../../src/ledger/gate-records.ts";
import { pollApprovals } from "../../src/interaction/poll.ts";
import type { ToolHarness } from "../tools/helpers.ts";

export const WRITER = "alice";
/** Older than the default two-minute quiet period, so the poll counts the reaction at once. */
export const OLD_REACTION_AT = "2000-01-01T00:00:00.000Z";

type GateHarness = Pick<ToolHarness, "world" | "session"> & { n: number };
export type ReactionAnswer = { reply?: string; down?: boolean; author?: string; at?: string; poll?: boolean };

/** The `gate-request` data of the latest prose gate of `target` (its comment id and surface). */
export async function latestGateRequest(h: GateHarness, target: string): Promise<GateRequestData> {
	const { entries } = await h.session.ledger.read(h.n);
	const found = entries.filter((e) => e.kind === "gate-request" && (e.data as GateRequestData).request.subject === `gate:${target}`).at(-1);
	if (found === undefined) throw new Error(`no prose gate request for ${target}`);
	return found.data as GateRequestData;
}

/** Adds the reply and the reaction to the latest `target` gate comment; returns the reply's comment id when one was posted. */
export async function reactOnGate(h: GateHarness, target: string, o: ReactionAnswer = {}): Promise<string | undefined> {
	const gate = await latestGateRequest(h, target);
	const author = o.author ?? WRITER;
	await h.world.setPermission(author, "write");
	const reply = o.reply === undefined ? undefined : await h.world.postComment(gate.surface.number, author, o.reply);
	await h.world.seedReaction(gate.comment, { content: o.down === true ? "-1" : "+1", author, createdAt: o.at ?? OLD_REACTION_AT });
	return reply;
}

/** Answers the latest `target` gate by reaction (and reply), then polls unless `poll: false`. */
export async function approveGateByReaction(h: GateHarness, target: string, o: ReactionAnswer = {}): Promise<string | undefined> {
	const reply = await reactOnGate(h, target, o);
	if (o.poll !== false) {
		await h.session.refresh();
		await pollApprovals(h.session);
	}
	return reply;
}

/** The ledger entries of one gate kind, data only. */
export async function gateLedger(h: GateHarness, kind: "gate-request" | "gate-answer" | "gate-result"): Promise<Record<string, unknown>[]> {
	return (await h.session.ledger.read(h.n)).entries.filter((e) => e.kind === kind).map((e) => e.data as Record<string, unknown>);
}

/** The title line (line 2) of the latest `target` gate comment. */
export async function gateTitle(h: GateHarness, target: string): Promise<string> {
	const gate = await latestGateRequest(h, target);
	return (await h.world.commentBodyOf(gate.comment)).split("\n")[1] ?? "";
}
