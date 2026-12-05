// Polling pending prose gates (design D6): supersede a gate whose phase, HEAD or body moved, without reading any
// reaction; otherwise read its reactions, the replies on its surface and their authors' permissions, and complete the
// gate on an answer. What keeps a gate waiting becomes a card warning.

import { gateQuietMinutes } from "../config.ts";
import { namedGate } from "../engine/gates.ts";
import { digestUnder } from "../engine/locks.ts";
import { phaseFromLabels } from "../engine/snapshot.ts";
import { parseGateComment } from "../forge/markers.ts";
import type { Comment, Issue, Reaction } from "../forge/types.ts";
import { type GateRequestData, gateRequests } from "../ledger/gate-records.ts";
import type { Answered, RequestRecord } from "./approver.ts";
import { type Completion, completeAnswer, supersedeAnswer } from "./complete.ts";
import { readPermissions } from "./forge-permissions.ts";
import { type GateWaiting, readGateAnswer, replyCandidates } from "./gate-answer.ts";
import { PROSE_GATE_WARNING } from "./forge-match.ts";
import { isProseRequest } from "./gate-surface.ts";
import { recommendedChoice } from "./gate-text.ts";
import { completionCtx, type Fresh, listFresh, type PollTarget, readFresh } from "./poll-read.ts";
import { readRequests } from "./requests.ts";

export type { PollTarget } from "./poll-read.ts";

const STEP = "poll";
const GATE_PREFIX = "gate:";
const MINUTE_MS = 60_000;
const HEAD7 = 7;
const VOTES = new Set(["+1", "-1"]);

/** One pending prose gate as the ledger posted it. */
type PendingGate = { record: RequestRecord; target: string; posted: GateRequestData };

/** What reading one gate came to: a completion when it was answered or superseded, and its card warnings. */
export type GateRead = { completion?: Completion; answer?: Answered; warnings: string[] };

// --- the pending gates ---------------------------------------------------------------

async function postedGates(t: PollTarget): Promise<Map<string, GateRequestData>> {
	const { entries } = await t.session.ledger.read(t.state.issue.number);
	const out = new Map<string, GateRequestData>();
	for (const r of gateRequests(entries)) out.set(r.request.id, r);
	return out;
}

/** The pending prose gates of `fresh`, each with the `gate-request` entry that posted it. */
async function pendingGates(t: PollTarget, fresh: Fresh): Promise<PendingGate[]> {
	const posted = await postedGates(t);
	return readRequests(fresh.marked)
		.pending.filter((r) => r.subject.startsWith(GATE_PREFIX) && isProseRequest(fresh, r.id))
		.flatMap((r) => {
			const p = posted.get(r.id);
			return p === undefined ? [] : [{ record: r.data, target: r.subject.slice(GATE_PREFIX.length), posted: p }];
		});
}

// --- supersede (phase-gates "Gate supersede while pending") ---------------------------

const isPhaseTarget = (t: PollTarget, target: string): boolean => t.pack.phases.some((p) => p.id === target);

/** Whether the gate is bound to HEAD and the body: every phase gate and every named gate without a proposer. */
const headBound = (t: PollTarget, target: string): boolean => isPhaseTarget(t, target) || namedGate(target)?.proposer === undefined;

function phaseMoved(t: PollTarget, target: string, issue: Issue): string | undefined {
	if (!isPhaseTarget(t, target)) return undefined;
	const phase = phaseFromLabels(issue.labels);
	const now = phase.kind === "ok" ? phase.id : "no single phase";
	return now === target ? undefined : `the change moved from ${target} to ${now} while the gate was pending`;
}

async function headMoved(t: PollTarget, record: RequestRecord, issue: Issue): Promise<string | undefined> {
	const head = await t.session.git.head();
	if (head !== record.head_sha) return `HEAD moved from ${record.head_sha.slice(0, HEAD7)} to ${head.slice(0, HEAD7)} since the request`;
	if (record.gate_digest !== undefined && digestUnder(record, issue.body) !== record.gate_digest) return "the issue changed since the request";
	return undefined;
}

/** Why the gate no longer matches the change, or undefined when its answer may be read. */
async function supersedeReason(t: PollTarget, gate: PendingGate, issue: Issue): Promise<string | undefined> {
	return phaseMoved(t, gate.target, issue) ?? (headBound(t, gate.target) ? await headMoved(t, gate.record, issue) : undefined);
}

const SUPERSEDER: Omit<Answered, "at"> = { status: "answered", outcome: "dismissed", notes: "", by: "livespec", adapter: "forge" };

function unappliedReplies(gate: PendingGate, comment: Comment | undefined, comments: Comment[]): string[] {
	if (comment === undefined) return [];
	return replyCandidates(comment, comments).map((c) => `reply ${c.id} by ${c.author} on the superseded ${gate.target} gate was not applied`);
}

async function supersede(t: PollTarget, fresh: Fresh, gate: PendingGate, reason: string): Promise<GateRead> {
	const comments = await surfaceComments(t, fresh, gate);
	const warnings = unappliedReplies(gate, comments.find((c) => c.id === gate.posted.comment), comments);
	const completion = await supersedeAnswer(completionCtx(t, fresh), gate.record, { ...SUPERSEDER, at: new Date().toISOString() }, reason);
	return { completion, warnings };
}

// --- reading an answer (approver-adapters "Forge gate answers") ------------------------

async function surfaceComments(t: PollTarget, fresh: Fresh, gate: PendingGate): Promise<Comment[]> {
	const n = gate.posted.surface.number;
	const known = fresh.surfaces.get(n);
	if (known !== undefined) return known;
	const listed = await listFresh(t, n);
	fresh.surfaces.set(n, listed);
	return listed;
}

/** The authors whose permission decides the answer: every 👍/👎 author and every reply candidate's, each once. */
function deciders(gate: Comment, comments: Comment[], reactions: Reaction[]): string[] {
	const reactors = reactions.filter((r) => VOTES.has(r.content)).map((r) => r.author);
	return [...new Set([...reactors, ...replyCandidates(gate, comments).map((c) => c.author)])];
}

/** When the earliest writer vote (`reactions` holds writers' only), still inside the quiet period, starts to count. */
function settlesAt(reactions: Reaction[], quietMs: number): string {
	const first = Math.min(...reactions.filter((r) => VOTES.has(r.content)).map((r) => Date.parse(r.createdAt)));
	return Number.isFinite(first) ? ` (at about ${new Date(first + quietMs).toISOString().slice(11, 16)} UTC)` : "";
}

function waitingText(target: string, waiting: GateWaiting, reactions: Reaction[], quietMs: number): string {
	switch (waiting) {
		case "replies-without-reaction":
			return `the ${target} gate has replies and waits for 👍 or 👎 on its gate comment`;
		case "thumbs-down-without-reply":
			return `the ${target} gate has a 👎 without a reply: reply with what to change, the 👎 then counts`;
		case "both-reactions":
			return `the ${target} gate has both 👍 and 👎 from writers: remove one`;
		case "quiet-period":
			return `the ${target} gate settles once its ${quietMs / MINUTE_MS}-minute quiet period has passed${settlesAt(reactions, quietMs)}, so a reply can still be added`;
	}
}

/**
 * Reads the forge answer of `gate` once: reactions fresh, replies from its surface, the deciders' permissions; an
 * answer completes the gate. `quietMs` 0 is the "Answer on the forge" read.
 */
async function readAnswer(t: PollTarget, fresh: Fresh, gate: PendingGate, quietMs: number, comment: Comment, comments: Comment[]): Promise<GateRead> {
	const reactions = await t.forge.listReactions(comment.id);
	const { perms, warnings } = await readPermissions(t.forge, deciders(comment, comments, reactions));
	const items = parseGateComment(comment.body)?.items ?? [];
	const read = readGateAnswer({ gate: comment, comments, reactions, permissions: perms, recommended: recommendedChoice(gate.record), items, now: new Date(), quietMs });
	const counted = reactions.filter((r) => perms.get(r.author) === "write" || perms.get(r.author) === "admin");
	if (!("answer" in read)) return { warnings: read.waiting === undefined ? warnings : [...warnings, waitingText(gate.target, read.waiting, counted, quietMs)] };
	return { completion: await completeAnswer(completionCtx(t, fresh), gate.record, read.answer), answer: read.answer, warnings };
}

/** The gate comment a `gate-request` names, read from its own surface: `unread` when the surface cannot be listed, `invalid` (with why) when it is gone, not own or not a gate comment of the target. */
type Backing = { kind: "ok"; comment: Comment; comments: Comment[] } | { kind: "unread"; warning: string } | { kind: "invalid"; reason: string };

async function backingOf(t: PollTarget, fresh: Fresh, gate: PendingGate): Promise<Backing> {
	let comments: Comment[];
	try {
		comments = await surfaceComments(t, fresh, gate);
	} catch (error) {
		t.session.record(STEP, error);
		return { kind: "unread", warning: `the comments of #${gate.posted.surface.number} could not be read, so the ${gate.target} gate is not read yet` };
	}
	const comment = comments.find((c) => c.id === gate.posted.comment);
	if (comment === undefined) return { kind: "invalid", reason: `the gate comment ${gate.posted.comment} no longer exists` };
	const { login } = await t.forge.whoami();
	const parsed = comment.author === login ? parseGateComment(comment.body) : null;
	if (parsed === null || parsed.target !== gate.target || parsed.state !== "pending") return { kind: "invalid", reason: `comment ${comment.id} is no longer a pending own ${gate.target} gate comment` };
	return { kind: "ok", comment, comments };
}

async function pollGate(t: PollTarget, fresh: Fresh, gate: PendingGate, quietMs: number): Promise<GateRead> {
	const reason = await supersedeReason(t, gate, await t.forge.getIssue(t.state.issue.number));
	if (reason !== undefined) return supersede(t, fresh, gate, reason);
	const backing = await backingOf(t, fresh, gate);
	if (backing.kind === "unread") return { warnings: [backing.warning] };
	if (backing.kind === "invalid") return { ...(await supersede(t, fresh, gate, backing.reason)), warnings: [`gate comment of ${gate.target} is missing or no longer a gate comment: ${backing.reason}; request the gate again`] };
	return readAnswer(t, fresh, gate, quietMs, backing.comment, backing.comments);
}

// --- commands on a pull request gate ------------------------------------------------------

const COMMAND_PREFIX = "/livespec ";

/**
 * Warnings for `/livespec …` commands posted on the pull request of a pending prose gate, after its gate comment: commands
 * never answer a prose gate (the poll matches the issue's comments only), so the human is told to react instead.
 */
export function pullCommandWarnings(fresh: Fresh, gates: { posted: GateRequestData }[]): string[] {
	return gates.flatMap(({ posted }) => {
		const comments = fresh.surfaces.get(posted.surface.number);
		if (posted.surface.kind !== "pull" || comments === undefined) return [];
		const at = comments.findIndex((c) => c.id === posted.comment);
		const commands = at === -1 ? [] : comments.slice(at + 1).filter((c) => c.body.trimStart().startsWith(COMMAND_PREFIX) && !c.author.endsWith("[bot]"));
		return commands.map((c) => `ignored /livespec comment ${c.id} by ${c.author}: ${PROSE_GATE_WARNING}`);
	});
}

// --- entry points ----------------------------------------------------------------------

/** The gate quiet period of the session's config, in milliseconds. */
export const quietMsOf = (t: PollTarget): number => gateQuietMinutes(t.session.config) * MINUTE_MS;

/**
 * Supersedes or answers every pending prose gate of the change (design D6) and returns the card warnings. A failing
 * gate is recorded and the others still run; never throws for one gate.
 */
export async function pollProseGates(t: PollTarget): Promise<string[]> {
	let fresh = await readFresh(t);
	const warnings: string[] = [];
	const gates = await pendingGates(t, fresh);
	warnings.push(...pullCommandWarnings(fresh, gates));
	for (const gate of gates) {
		try {
			const read = await pollGate(t, fresh, gate, quietMsOf(t));
			warnings.push(...read.warnings);
			// A completion wrote records and may have moved the phase: the next gate reads the change again.
			if (read.completion !== undefined) fresh = await readFresh(t);
		} catch (error) {
			t.session.record(STEP, error);
		}
	}
	return warnings;
}

/** Reads the forge answer of pending prose gate `requestId` once, without the quiet period ("Answer on the forge"), after the supersede preflight. */
export async function readProseGateNow(t: PollTarget, requestId: string): Promise<GateRead> {
	const fresh = await readFresh(t);
	const gate = (await pendingGates(t, fresh)).find((g) => g.record.id === requestId);
	// The same preflight as every reaction read: a gate whose phase, HEAD or body moved is superseded, not answered.
	return gate === undefined ? { warnings: [] } : pollGate(t, fresh, gate, 0);
}

/** Whether request `requestId` is still pending in a fresh read (no answer or result recorded meanwhile). */
export async function stillPending(t: PollTarget, requestId: string): Promise<{ pending: boolean; fresh: Fresh }> {
	const fresh = await readFresh(t);
	return { pending: readRequests(fresh.marked).pending.some((r) => r.id === requestId), fresh };
}
