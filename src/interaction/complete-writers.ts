// Where completion writes its records (design D6, D7): chosen once per request. A prose gate (its request reads
// from a `gate-request` entry) records `gate-answer` and `gate-result` ledger entries and settles its gate comment;
// every other request keeps the own `answer` comment and result record of before.

import type { Comment } from "../forge/types.ts";
import { type GateAnswerData, type GateCommentRef, type GateRequestData, firstGateAnswer, isObject, projectGateEntry } from "../ledger/gate-records.ts";
import { type AppendInput, type LedgerEntry, LedgerError } from "../ledger/entry.ts";
import { lastForgeRef } from "../ledger/merge.ts";
import { parseGateComment } from "../forge/markers.ts";
import { postComment, type ResultRecord, type Run, writeResult } from "./complete-effects.ts";
import type { GateResultData } from "./gate-records-types.ts";
import { commentLinker, type GateSurface } from "./gate-surface.ts";
import { settleGateComment, settlementOf } from "./gate-text.ts";
import { type AnswerData, answerComment } from "./requests.ts";

export type RecordWriter = {
	/** Records the answer; resolves to the answer that won when another session recorded one for the request first. */
	answer(run: Run, data: AnswerData): Promise<AnswerData | undefined>;
	result(run: Run, r: ResultRecord): Promise<void>;
};

/** Legacy records: the own `answer` comment, then the result record as an own comment or entry. */
export const commentWriter: RecordWriter = {
	answer: async (run, data) => {
		await postComment(run, answerComment(data.request.id, data));
		return undefined;
	},
	result: writeResult,
};

const GATE_PREFIX = "gate:";
const NONE: ReadonlySet<number> = new Set();

const targetOf = (data: AnswerData): string => data.request.subject.slice(GATE_PREFIX.length);

/** Appends `kind` after the last forge record; the projected record is pushed when it is one already. */
async function appendGate(run: Run, kind: "gate-answer" | "gate-result", id: string, data: unknown, refuseIf?: AppendInput["refuseIf"]): Promise<LedgerEntry> {
	const after = lastForgeRef(run.marked);
	return run.ctx.ledger.append(run.ctx.issue, { kind, id, data, ...(after === undefined ? {} : { after }), ...(refuseIf === undefined ? {} : { refuseIf }) });
}

/** True when `entries` already hold a `gate-answer` for request `id`: the first answer by ledger order wins. */
const answeredIn = (id: string) => (entries: LedgerEntry[]): boolean => entries.some((e) => e.kind === "gate-answer" && isObject(e.data) && requestIdOf(e.data) === id);

function pushProjected(run: Run, e: LedgerEntry, gateComments: GateCommentRef[]): void {
	const projected = projectGateEntry(e, gateComments, NONE);
	if (projected.record !== undefined) run.marked.push(projected.record);
}

/** `gate-answer` data: the reply ids and 👍 authors of a forge answer move out of the answer to the top level. */
function gateAnswerData(data: AnswerData): GateAnswerData {
	const { replies, reactors, ...answer } = data.answer as AnswerData["answer"] & Pick<GateAnswerData, "replies" | "reactors">;
	return { ...data, answer, ...(replies === undefined ? {} : { replies }), ...(reactors === undefined ? {} : { reactors }) };
}

/** The gate ledger entries of request `id`: its `gate-request`, first `gate-answer` (lowest `seq`) and `gate-result`, when present. */
async function gateEntries(run: Run, id: string): Promise<{ request?: GateRequestData; answer?: GateAnswerData; result?: GateResultData }> {
	const { entries } = await run.ctx.ledger.read(run.ctx.issue);
	const of = (kind: string) => entries.filter((e) => e.kind === kind && isObject(e.data) && requestIdOf(e.data) === id);
	const answer = of("gate-answer").reduce<LedgerEntry | undefined>((first, e) => firstGateAnswer(first, e), undefined);
	return { request: of("gate-request")[0]?.data as GateRequestData | undefined, answer: answer?.data as GateAnswerData | undefined, result: of("gate-result")[0]?.data as GateResultData | undefined };
}

function requestIdOf(d: Record<string, unknown>): unknown {
	return isObject(d.request) ? d.request.id : d.request;
}

/** The result data a settled gate comment needs: the comment id, the reply ids, the items they named, the superseded reason. */
function proseResult(data: Record<string, unknown>, answer: GateAnswerData | undefined, request: GateRequestData | undefined): GateResultData {
	const replies = answer?.replies ?? [];
	const items = [...new Set(replies.flatMap((r) => r.items))];
	const out = { ...data } as GateResultData;
	if (request !== undefined) out.comment = request.comment;
	if (replies.length > 0) out.replies = replies.map((r) => r.id);
	if (items.length > 0) out.items = items;
	if (answer?.verdict === "superseded" && answer.reason !== undefined) out.reason = answer.reason;
	return out;
}

/** Prose gate records: `gate-answer` and `gate-result` ledger entries, then the gate comment settled. */
export const ledgerWriter: RecordWriter = {
	async answer(run, data) {
		// Best effort: another clone's answer is seen only when fetched; two machines answering at once are the user's responsibility.
		await run.ctx.ledger.sync(run.ctx.issue).catch(() => undefined);
		try {
			const entry = await appendGate(run, "gate-answer", `${targetOf(data)}.${data.request.id}`, gateAnswerData(data), answeredIn(data.request.id));
			pushProjected(run, entry, run.ctx.gateComments);
			return undefined;
		} catch (error) {
			if (!(error instanceof LedgerError) || error.code !== "refused") throw error;
			const winner = (await gateEntries(run, data.request.id)).answer;
			if (winner === undefined) throw error;
			return winner as AnswerData;
		}
	},
	async result(run, r) {
		if (!("gate" in r)) return writeResult(run, r);
		const id = String(r.gate.data.request);
		const found = await gateEntries(run, id);
		const result = proseResult(r.gate.data, found.answer, found.request);
		const entry = await appendGate(run, "gate-result", r.gate.id, result);
		const settled = await settleGate(run, result);
		pushProjected(run, entry, settled === undefined ? [] : [settled]);
	},
};

/** The writer of request `id`: the ledger writer for a prose gate, the comment writer otherwise. */
export function writerFor(run: Run, id: string): RecordWriter {
	return run.marked.some((m) => m.stored === "gate-request" && m.id === id) ? ledgerWriter : commentWriter;
}

/** The `gate-result` already written for prose request `id` (its gate comment not settled yet), if any. */
export async function writtenResult(run: Run, id: string): Promise<GateResultData | undefined> {
	return (await gateEntries(run, id)).result;
}

const surfaceOfResult = (run: Run, result: GateResultData): GateSurface | undefined =>
	(result.request === undefined ? undefined : run.ctx.surfaceOf(result.request)) ?? run.ctx.gateComments.find((c) => c.id === result.comment)?.surface;

function refOf(c: Comment, surface: GateSurface): GateCommentRef | undefined {
	const g = parseGateComment(c.body);
	return g === null ? undefined : { id: c.id, surface, state: g.state, target: g.target, head7: g.head7, createdAt: c.createdAt, version: c.version };
}

/** A reply's web link on `surface`, or `comment <id>`. */
async function replyLinks(run: Run, surface: GateSurface): Promise<(id: string) => string> {
	const link = commentLinker((await run.ctx.forge.getIssue(run.ctx.issue)).url);
	return (id) => link(surface, id);
}

/**
 * Settles the gate comment `result` names: title and settlement line rewritten (skipped when already so), then the
 * surface's comments cache entry dropped. Returns the comment as now settled; undefined when it is gone or not own (the read
 * then treats the result as superseded). A write conflict throws, so the request stays applying and is retried.
 * Only an own pending comment is rewritten: one already settled (to any state) or foreign is left as it is.
 */
export async function settleGate(run: Run, result: GateResultData): Promise<GateCommentRef | undefined> {
	const surface = surfaceOfResult(run, result);
	if (result.comment === undefined || surface === undefined) return undefined;
	const comment = (await run.ctx.forge.listComments(surface.number)).find((c) => c.id === result.comment);
	if (comment === undefined) return undefined;
	const links = (result.replies ?? []).length > 0 ? await replyLinks(run, surface) : (id: string) => id;
	const settlement = settlementOf(result, links);
	const body = settleGateComment(comment.body, settlement);
	if (body === comment.body) return refOf(comment, surface);
	if (parseGateComment(comment.body)?.state !== "pending") return refOf(comment, surface);
	if (comment.author !== (await run.ctx.forge.whoami()).login) return undefined;
	const written = await run.ctx.forge.updateComment(comment.id, body, comment.version);
	if (written.status === "conflict") throw new Error(`gate comment ${comment.id} changed during settlement; retry`);
	await run.ctx.invalidate?.(surface.number);
	const ref = refOf({ ...comment, body }, surface);
	return ref === undefined ? undefined : { ...ref, state: settlement.state };
}
