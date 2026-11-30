// Reads a forge gate answer from reactions and replies (design D3, D6), pure.

import type { Comment, Reaction } from "../forge/types.ts";
import type { Answered, Outcome } from "./approver.ts";
import type { Permission } from "./forge-match.ts";

export type GateReply = { id: string; author: string; items: string[] };
export type GateForgeAnswer = Answered & { replies: GateReply[]; reactors: string[] };
export type GateWaiting = "replies-without-reaction" | "thumbs-down-without-reply" | "both-reactions" | "quiet-period";
export type GateAnswerInput = {
	gate: Comment;
	comments: Comment[];
	reactions: Reaction[];
	permissions: ReadonlyMap<string, Permission>;
	recommended: string;
	items: string[];
	now: Date;
	quietMs: number;
};
export type GateAnswerRead = { answer: GateForgeAnswer } | { waiting?: GateWaiting };

const UP = "+1";
const DOWN = "-1";
const ITEM_PREFIX = /^([A-Za-z]+\d+):/;

const isWriter = (permissions: GateAnswerInput["permissions"], login: string): boolean => {
	const p = permissions.get(login);
	return p === "write" || p === "admin";
};

/** Comments created after the gate: by position when the gate is listed, else by time. */
function after(gate: Comment, comments: Comment[]): Comment[] {
	const at = comments.findIndex((c) => c.id === gate.id);
	return at === -1 ? comments.filter((c) => c.createdAt > gate.createdAt) : comments.slice(at + 1);
}

/** A livespec-marked comment (gate, surface or other bot output) — first line starts with `<!-- livespec:`. */
const isMarked = (c: Comment): boolean => (c.body.split("\n")[0]?.trim() ?? "").startsWith("<!-- livespec:");

/** A comment that can be a reply, before its author's permission is known: not empty, marked, a command or a bot's. */
function isReplyShaped(c: Comment): boolean {
	const first = c.body.split("\n")[0]?.trim() ?? "";
	if (c.body.trim() === "" || isMarked(c) || first.startsWith("/livespec ")) return false;
	return !c.author.endsWith("[bot]");
}

const isReply = (c: Comment, permissions: GateAnswerInput["permissions"]): boolean => isReplyShaped(c) && isWriter(permissions, c.author);

/** The comments after `gate` that would be replies if their authors are writers; no permission is read. */
export function replyCandidates(gate: Comment, comments: Comment[]): Comment[] {
	return after(gate, comments).filter(isReplyShaped);
}

function itemsOf(body: string, known: ReadonlySet<string>): string[] {
	const found = body.split("\n").map((line) => ITEM_PREFIX.exec(line.trim())?.[1]?.toUpperCase());
	return [...new Set(found.filter((id): id is string => id !== undefined && known.has(id)))];
}

type Votes = { counted: Reaction[]; young: boolean };

function readVotes(i: GateAnswerInput): Votes {
	const votes: Votes = { counted: [], young: false };
	for (const r of i.reactions) {
		if ((r.content !== UP && r.content !== DOWN) || !isWriter(i.permissions, r.author)) continue;
		if (i.now.getTime() - new Date(r.createdAt).getTime() >= i.quietMs) votes.counted.push(r);
		else votes.young = true;
	}
	return votes;
}

function outcomeOf(up: boolean, down: boolean, replies: number): Outcome | GateWaiting {
	if (up && down) return "both-reactions";
	if (down) return replies > 0 ? "changes_requested" : "thumbs-down-without-reply";
	return replies > 0 ? "approved_with_notes" : "approved";
}

function waitingOf(votes: Votes, replies: number): GateAnswerRead {
	if (votes.young) return { waiting: "quiet-period" };
	return replies > 0 ? { waiting: "replies-without-reaction" } : {};
}

export function readGateAnswer(i: GateAnswerInput): GateAnswerRead {
	const known = new Set(i.items);
	const replies = after(i.gate, i.comments).filter((c) => isReply(c, i.permissions));
	const votes = readVotes(i);
	if (votes.counted.length === 0) return waitingOf(votes, replies.length);

	const up = votes.counted.some((r) => r.content === UP);
	const outcome = outcomeOf(up, votes.counted.some((r) => r.content === DOWN), replies.length);
	if (outcome === "both-reactions" || outcome === "thumbs-down-without-reply") return { waiting: outcome };

	const first = replies[0];
	const answer: GateForgeAnswer = {
		status: "answered",
		outcome: outcome as Outcome,
		notes: replies.map((c) => c.body.trim()).join("\n\n"),
		by: (votes.counted[0] as Reaction).author,
		at: i.now.toISOString(),
		adapter: "forge",
		replies: replies.map((c) => ({ id: c.id, author: c.author, items: itemsOf(c.body, known) })),
		reactors: [...new Set(votes.counted.map((r) => r.author))],
	};
	if (up && i.recommended !== "approve") answer.choice = i.recommended;
	if (first) answer.answerComment = { id: first.id, author: first.author, updatedAt: first.updatedAt };
	return { answer };
}

/** Comments created after the result and before the next gate, excluding livespec-marked ones. */
export function lateComments(i: { gate: Comment; resultAt: string; next?: Comment; comments: Comment[] }): Comment[] {
	const nextAt = i.next ? i.comments.findIndex((c) => c.id === i.next?.id) : -1;
	const bounded = nextAt === -1 ? i.comments : i.comments.slice(0, nextAt);
	const resultMs = Date.parse(i.resultAt);
	return bounded.filter((c) => c.id !== i.gate.id && Date.parse(c.createdAt) > resultMs && !isMarked(c));
}
