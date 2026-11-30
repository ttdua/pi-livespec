// Providers over the change's own marked comments: gate notes, findings, receipts, dispatch records and decisions.

import { stringify } from "yaml";
import { isLedgerKind } from "../core/record-kinds.ts";
import type { ReceiptRecord } from "../evidence/records.ts";
import type { MarkedComment } from "../forge/markers.ts";
import { entryVersion } from "../ledger/entry.ts";
import { canonicalRef } from "../ledger/alias.ts";
import { latestDispatch, type DispatchData, type DispatchQuestionData } from "./records.ts";
import { placed, sha256, type Cx, type Provider } from "./source-kit.ts";
import type { Placed } from "./source-types.ts";


/** The comment's updated-at, the version of a `comment:<id>` source; falls back to a content hash. */
async function commentVersion(cx: Cx, m: MarkedComment): Promise<string> {
	const found = (await cx.reads.comments(cx.ctx.state.issue.number)).find((c) => c.id === m.ref);
	return found?.updatedAt ?? sha256(JSON.stringify(m.data));
}

/**
 * Every caller's text holds free text a human (gate notes, decisions) or a child (notes, discoveries, findings) wrote,
 * so the whole source is wrapped: an injection in one child's record must not reach the next packet as state.
 */
async function commentSource(cx: Cx, m: MarkedComment, title: string, text: string): Promise<Placed> {
	return placed({ id: recordId(cx, m), version: await recordVersion(cx, m), title, text, untrusted: true });
}

/** The source id of a record: `ledger:<issue>/<ref>` for a ledger entry, `comment:<id>` for a forge comment. */
export const recordId = (cx: Cx, m: MarkedComment): string => (m.source === "ledger" ? `ledger:${cx.ctx.state.issue.number}/${m.ref}` : `comment:${m.ref}`);

/** The version of a record source: the entry version of a ledger entry, else the comment's updated-at. */
export async function recordVersion(cx: Cx, m: MarkedComment): Promise<string> {
	if (m.version !== undefined) return m.version;
	if (m.source !== "ledger" || !isLedgerKind(m.kind)) return commentVersion(cx, m);
	// `seq` is left out of the version, so the version of a given entry is the same on every read.
	return entryVersion({ ref: m.ref, kind: m.kind, id: m.id, seq: 0, at: m.createdAt ?? "", ...(m.after === undefined ? {} : { after: m.after }), ...(m.from === undefined ? {} : { from: m.from }), data: m.data });
}

/** Notes humans gave at the plan gate. */
export const planGateNotes: Provider = {
	name: "plan-gate-notes",
	async run(cx) {
		const out: Placed[] = [];
		for (const m of cx.ctx.state.marked) {
			const d = m.data as { notes?: unknown; phase?: unknown } | null;
			if (m.kind !== "gate" || d?.phase !== "plan" || typeof d.notes !== "string" || d.notes.trim() === "") continue;
			out.push(await commentSource(cx, m, "Plan gate notes", d.notes));
		}
		return out;
	},
};

type SummaryShape = { unit?: unknown; findings?: unknown; role?: unknown; aggregate?: unknown } | null;

/** The findings of `m` that concern `unit`: a unit review's findings, or an aggregate's findings routed to the unit. */
function findingsFor(m: MarkedComment, unit: string | undefined): unknown[] {
	const d = m.data as SummaryShape;
	if (m.kind !== "finding-summary" || !d || d.role === "verifier" || !Array.isArray(d.findings)) return [];
	if (d.aggregate === true) return unit === undefined ? [] : d.findings.filter((f) => (f as { routeUnit?: unknown } | null)?.routeUnit === unit);
	return d.unit === unit ? d.findings : [];
}

/** Earlier non-empty finding summaries of the unit, and aggregate review findings routed to it. */
export const unitFindings: Provider = {
	name: "unit-findings",
	async run(cx) {
		const unit = cx.target.unit?.id;
		const out: Placed[] = [];
		for (const m of cx.ctx.state.marked) {
			const findings = findingsFor(m, unit);
			if (findings.length > 0) out.push(await commentSource(cx, m, `Earlier findings on ${unit}`, stringify(findings)));
		}
		return out;
	},
};

const FIX_REFERENCE = /^finding:(.+):(\d+)$/;

/** Each finding the unit's `Fixes` line names, as source `finding:<ref>:<index>`; one that names no record is a required source saying so (subagent-packets "Context manifest"). */
export const fixedFindings: Provider = {
	name: "fixed-findings",
	async run(cx) {
		const out: Placed[] = [];
		for (const reference of cx.target.unit?.fixes ?? []) {
			const m = FIX_REFERENCE.exec(reference);
			const ref = canonicalRef(cx.ctx.state.marked, m?.[1] ?? "");
			const record = cx.ctx.state.marked.find((c) => c.kind === "finding-summary" && c.ref === ref);
			const finding = (record?.data as SummaryShape)?.findings;
			const found = Array.isArray(finding) ? finding[Number(m?.[2])] : undefined;
			if (record === undefined || found === undefined) {
				// Reported, not skipped: the unit is told its `Fixes` line names no finding, so it never builds against a ghost.
				const text = `The Fixes line of ${cx.target.unit?.id} names ${reference}, but no finding-summary record holds that finding: ask the parent to correct the Fixes line with unit_amend.`;
				out.push(placed({ id: reference, version: sha256(`missing:${reference}`), title: `Finding ${reference} that ${cx.target.unit?.id} fixes: NOT FOUND`, text, untrusted: false }));
				continue;
			}
			out.push(placed({ id: reference, version: sha256(stringify(found)), title: `Finding ${reference} that ${cx.target.unit?.id} fixes`, text: stringify(found), untrusted: true }));
		}
		return out;
	},
};

/** One receipt in full: both SHAs and exits and the whole output. */
export const receiptText = (unit: string, receipt: ReceiptRecord): string =>
	`Receipt of ${unit}: pre ${receipt.pre.sha} exit ${receipt.pre.exit}, post ${receipt.post.sha} exit ${receipt.post.exit}\n${receipt.output}`;

/** The version of the receipts of `unit`: the hash of the versions of the records they came from (entry versions for ledger receipts). */
export async function receiptsVersion(cx: Cx, receipts: ReceiptRecord[], extra = ""): Promise<string> {
	const versions: string[] = [];
	for (const r of receipts) {
		const m = cx.ctx.state.marked.find((c) => c.ref === r.commentId);
		versions.push(m === undefined ? sha256(receiptText(r.unit, r)) : await recordVersion(cx, m));
	}
	return sha256([extra, ...versions].join("\n"));
}

async function receiptSource(cx: Cx, unit: string): Promise<Placed | undefined> {
	const receipt = cx.ctx.state.evidence.receipts[unit]?.at(-1);
	if (!receipt) return undefined;
	const text = receiptText(unit, receipt);
	return placed({ id: `receipt:${unit}`, version: await receiptsVersion(cx, [receipt]), title: `Receipt of ${unit}`, text, untrusted: true });
}

async function dispatchSource(cx: Cx, unit: string): Promise<Placed | undefined> {
	const data: DispatchData | undefined = latestDispatch(cx.ctx.state.marked, unit);
	const m = data === undefined ? undefined : cx.ctx.state.marked.find((c) => c.data === data);
	if (!data || !m) return undefined;
	const text = [
		`Status: ${data.status}`,
		`Commits: ${data.commits.length === 0 ? "none" : data.commits.join(", ")}`,
		`Notes: ${data.notes}`,
		...data.discoveries.map((d) => `Discovery: ${d}`),
		`Sources used: ${data.sources_used.length === 0 ? "none" : data.sources_used.join(", ")}`,
	].join("\n");
	return commentSource(cx, m, `Dispatch record of ${unit}`, text);
}

/** Receipts and latest dispatch records of the units the target unit depends on. */
export const dependencyRecords: Provider = {
	name: "dependency-records",
	async run(cx) {
		const out: Placed[] = [];
		for (const dep of cx.target.unit?.depends ?? []) {
			const receipt = await receiptSource(cx, dep);
			if (receipt) out.push(receipt);
			const dispatch = await dispatchSource(cx, dep);
			if (dispatch) out.push(dispatch);
		}
		return out;
	},
};

/** The receipt of every unit that has one. */
export const allReceipts: Provider = {
	name: "receipts",
	async run(cx) {
		const found = await Promise.all(Object.keys(cx.ctx.state.evidence.receipts).map((unit) => receiptSource(cx, unit)));
		return found.filter((p): p is Placed => p !== undefined);
	},
};

/** The receipt of one named unit. */
export function receiptsOf(unit: string | undefined): Provider {
	return {
		name: "unit-receipts",
		run: async (cx) => {
			const found = unit === undefined ? undefined : await receiptSource(cx, unit);
			return found ? [found] : [];
		},
	};
}

/** `decision` records, as kept state. */
export const decisionRecords: Provider = {
	name: "decisions",
	async run(cx) {
		const out: Placed[] = [];
		for (const m of cx.ctx.state.marked.filter((c) => c.kind === "decision")) out.push(await commentSource(cx, m, `Decision ${m.id}`, stringify(m.data)));
		return out;
	},
};

/** Answers the parent gave to a child's question: `answer:<agentId>:<n>`. */
export function dispatchAnswers(all: boolean): Provider {
	return {
		name: "dispatch-answers",
		async run(cx) {
			const unit = cx.target.unit?.id;
			const seen = new Map<string, number>();
			const out: Placed[] = [];
			for (const m of cx.ctx.state.marked) {
				const d = m.data as Partial<DispatchQuestionData> | null;
				if (m.kind !== "dispatch" || d?.status !== "ANSWERED" || typeof d.agentId !== "string" || typeof d.answer !== "string") continue;
				if (!all && d.unit !== unit) continue;
				const n = (seen.get(d.agentId) ?? 0) + 1;
				seen.set(d.agentId, n);
				out.push(placed({ id: `answer:${d.agentId}:${n}`, version: sha256(d.answer), title: `Answer to the ${d.role} child`, text: d.answer, untrusted: true }));
			}
			return out;
		},
	};
}

/** A leading `#` on any line becomes `\#`, so record text cannot pass for a source section or an inner `#### <id>` line. */
const escapeHeadings = (text: string): string => text.replace(/^#/gm, "\\#");

/** Folds the sources of `provider` into one optional, untrusted source `records:<kind>`; none when it yields none. */
export function grouped(kind: string, title: string, provider: Provider): Provider {
	const id = `records:${kind}`;
	return {
		name: id,
		async run(cx) {
			const inner = await provider.run(cx);
			if (inner.length === 0) return [];
			const text = inner.map((p) => `#### ${p.source.id}\n${escapeHeadings(p.source.text)}`).join("\n\n");
			return [placed({ id, version: sha256(text), title, text, untrusted: true, required: false })];
		},
	};
}
