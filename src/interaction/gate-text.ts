// The prose gate comment (phase-gates "Prose gate comment", "Gate settlement"): `renderGateComment` builds the
// pending text, `settleGateComment` rewrites only its title and settlement line. Agent text is neutralised for
// a gate comment only, so every other forge text stays byte-identical. Pure.

import type { GateTitleState } from "../forge/markers.ts";
import { parseGateComment } from "../forge/markers.ts";
import type { ApprovalRequest, Briefing, RequestRecord } from "./approver.ts";
import { neutralise } from "./briefing.ts";
import { gateChoices } from "./describe-actions.ts";
import { BEHAVIOR_HEADING } from "../docs/register.ts";
import { CONFIRMATION_HEADING } from "../ship/durable-check.ts";
import { FINDINGS_HEADING, OUT_OF_SCOPE_HEADING, REBUTTALS_HEADING } from "../subagents/payload.ts";
import { briefingHeading } from "./menu.ts";
import type { GateResultData } from "./gate-records-types.ts";
import { failingWaivableOf } from "./waive-rule.ts";

const ZWSP = "\u200b";

// --- neutralisation (gate comment only) -----------------------------------------------

/** A line that could pass as the title, a settlement line, a code fence or a numbered item. */
const FORGEABLE = /^\s*(##|Answered by|Dismissed by|Superseded:|`{3,}|~{3,}|[A-Z]+\d+\b|\|\s*[A-Z]+\d+\s*\||- \*\*[A-Z]+\d+\*\*)/;

/** Escapes `<details` and `</details` so agent text cannot open or close the collapsed block. */
const escapeDetails = (text: string): string => text.replace(/<(\/?details)/gi, "&lt;$1");

/** One line of agent text made unable to act as livespec structure in a gate comment (design D3). */
export function neutraliseGateLine(line: string): string {
	const safe = escapeDetails(neutralise(line));
	return FORGEABLE.test(safe) ? ZWSP + safe : safe;
}

const neutraliseGateText = (text: string): string => text.split("\n").map(neutraliseGateLine).join("\n");

/** Agent text inside a table cell: one line, `|` escaped, never a structural line. */
const cell = (text: string): string => escapeDetails(neutralise(text)).replace(/\s*\n\s*/g, " ").replaceAll("|", "\\|");

// --- title and settlement ---------------------------------------------------------------

const STATE_TITLE: Record<GateTitleState, string> = {
	pending: "🚦 {T} gate — waiting for you",
	approved: "✅ {T} gate — approved",
	changes: "✏️ {T} gate — changes requested",
	superseded: "⚪ {T} gate — superseded",
};

/** The target with its first letter upper-cased and every `-` as a space. */
export function titleOf(target: string): string {
	const spaced = target.replaceAll("-", " ");
	return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const titleLine = (target: string, state: GateTitleState): string => `## ${STATE_TITLE[state].replace("{T}", titleOf(target))}`;

// --- findings (F rows) ----------------------------------------------------------------------

const FINDING_HEADERS = [CONFIRMATION_HEADING, BEHAVIOR_HEADING, FINDINGS_HEADING];

type Payload = { rows: string[]; rest: string };

/** The row groups in the order the table shows them (phase-gates "Prose gate comment"): confirmation items, behavior conclusions, subagent findings. */
const FINDING_HEADERS_ORDER = [CONFIRMATION_HEADING, BEHAVIOR_HEADING, FINDINGS_HEADING];

/** One block split into its finding items (`- ` lines with indented or plain continuation lines) and the lines that stay in `rest`. */
type BlockParts = { items: string[]; rest: string[] };

/** Parses one finding block: its items (with their continuation lines) until `Rebuttals:`, whose tail stays in `rest`. The out-of-scope label is dropped, its items become rows prefixed `(out of scope)`. */
function partsOf(block: string): BlockParts {
	const parts: BlockParts = { items: [], rest: [] };
	let inRebuttals = false;
	let outOfScope = false;
	for (const line of block.split("\n").slice(1)) {
		if (inRebuttals || line === REBUTTALS_HEADING) {
			inRebuttals = true;
			parts.rest.push(line);
		} else if (line === OUT_OF_SCOPE_HEADING) {
			outOfScope = true;
		} else if (line.startsWith("- ")) {
			parts.items.push(outOfScope ? `(out of scope) ${line.slice(2)}` : line.slice(2));
		} else if (line.trim() === "" || parts.items.length === 0) {
			parts.rest.push(line);
		} else {
			parts.items[parts.items.length - 1] += `\n${line.trim()}`;
		}
	}
	return parts;
}

/** Splits the gate summary into the items a human must weigh (ship confirmations, behavior conclusions, subagent findings) and the rest, which keeps the rebuttals. */
function splitPayload(summary: string): Payload {
	const grouped = new Map<string, string[]>(FINDING_HEADERS_ORDER.map((h) => [h, []]));
	const rest: string[] = [];
	for (const block of summary.split(/\n{2,}/)) {
		const header = FINDING_HEADERS.find((h) => block.startsWith(h));
		if (header === undefined) {
			rest.push(block);
			continue;
		}
		const parts = partsOf(block);
		grouped.get(header)?.push(...parts.items);
		if (parts.rest.length > 0) rest.push(parts.rest.join("\n"));
	}
	// By group, not by appearance: a payload built in another order still lists confirmations first and findings last.
	return { rows: FINDING_HEADERS_ORDER.flatMap((h) => grouped.get(h) ?? []), rest: rest.join("\n\n") };
}

function findingsTable(failing: string[], rows: string[]): string[] {
	const all = [...failing.map((c) => `\`${c.replaceAll("`", "'")}\` fails (waivable check)`), ...rows.map(cell)];
	if (all.length === 0) return [];
	return ["| Item | What to weigh |", "| --- | --- |", ...all.map((text, i) => `| F${i + 1} | ${text} |`)];
}

// --- sections -------------------------------------------------------------------------------

export type GateLinks = { diff?: string; base?: string; quietMinutes?: number };

const briefingOf = (r: ApprovalRequest): Briefing | undefined => r.briefing ?? r.record.briefing;
const targetOf = (r: ApprovalRequest): string => r.subject.slice("gate:".length);
const head7Of = (r: ApprovalRequest): string => r.record.head_sha.slice(0, 7);
const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** The choice a 👍 gives for a stored gate request: the briefing's recommendation, else `waive` while a check needs a waiver, else `approve`. */
export function recommendedChoice(record: Pick<RequestRecord, "briefing" | "snapshot">, briefing: Briefing | undefined = record.briefing): string {
	const named = briefing?.recommended;
	if (named !== undefined) return named;
	return failingWaivableOf(record.snapshot).length > 0 ? "waive" : "approve";
}

const recommendedId = (r: ApprovalRequest): string => recommendedChoice(r.record, briefingOf(r));

function decisionLine(r: ApprovalRequest): string {
	const choice = gateChoices(r).find((c) => c.id === recommendedId(r));
	return `👍 will ${lowerFirst(choice?.description ?? recommendedId(r))}`;
}

/** The forge compare view cannot filter paths, so a define gate links the whole range and lists the changed spec files beside it. */
function diffLine(r: ApprovalRequest, links: GateLinks): string[] {
	if (links.base === undefined) return [];
	const range = `${links.base}..${head7Of(r)}`;
	const files = targetOf(r) === "define" ? r.files : [];
	const specs = files.length === 0 ? "" : ` — changed specs: ${files.map((f) => `\`${f.replaceAll("`", "'")}\``).join(", ")}`;
	return [`Diff: ${links.diff === undefined ? range : `[${range}](${links.diff}${range})`}${specs}`];
}

function watchLines(b: Briefing): string[] {
	return (b.watch ?? []).map((w, i) => `- **C${i + 1}** ${neutraliseGateText(w).replace(/\n/g, " ")}`);
}

function briefingSection(r: ApprovalRequest): string[] {
	const b = briefingOf(r);
	if (b === undefined) return [];
	const label = gateChoices(r).find((c) => c.id === b.recommended)?.label ?? b.recommended;
	const watch = watchLines(b);
	return [
		`### ${briefingHeading(b.author)}`,
		"",
		neutraliseGateText(b.summary),
		...(label === undefined ? [] : ["", `**Recommended:** ${neutraliseGateText(label)}`]),
		...(b.rationale === undefined ? [] : ["", "**Why:**", neutraliseGateText(b.rationale)]),
		...(watch.length === 0 ? [] : ["", "**What to check:**", ...watch]),
	];
}

function detailsSection(rest: string): string[] {
	if (rest.trim() === "") return [];
	return ["<details>", "<summary>Review details</summary>", "", neutraliseGateText(rest), "", "</details>"];
}

const FOOTER = [
	"**How to answer:** 👍 approves · reply then 👍 approves with notes · reply then 👎 requests changes.",
	"A reply alone is not an answer until you react. Start a line with C1:, F1:, … to point at an item.",
];

/** The line that says what 👍 does when the recommendation is not `approve`. */
function recommendationFooter(r: ApprovalRequest): string[] {
	const id = recommendedId(r);
	if (id === "approve") return [];
	if (id === "waive") return [`👍 waives ${failingWaivableOf(r.record.snapshot).map((c) => `\`${c}\``).join(", ")}; a reply with 👎 asks for another action.`];
	const label = gateChoices(r).find((c) => c.id === id)?.label ?? id;
	return [`👍 accepts the recommended option ${neutraliseGateLine(label)}; a reply with 👎 asks for another option.`];
}

function footer(r: ApprovalRequest, links: GateLinks): string[] {
	const quiet = links.quietMinutes ?? 0;
	const reaction = quiet > 0 ? [`Your reaction counts after ${quiet} minutes, so you can still add a reply.`] : [];
	return ["---", ...FOOTER, ...reaction, ...recommendationFooter(r)];
}

/** The pending gate comment for `r`: marker, title, decision line, findings, diff, briefing, details, footer. */
export function renderGateComment(r: ApprovalRequest, links: GateLinks): string {
	const target = targetOf(r);
	const payload = splitPayload(r.summary);
	const sections = [
		[`<!-- livespec:gate:${target}.${head7Of(r)} -->`, titleLine(target, "pending")],
		[decisionLine(r)],
		findingsTable(failingWaivableOf(r.record.snapshot), payload.rows),
		diffLine(r, links),
		briefingSection(r),
		detailsSection(payload.rest),
		footer(r, links),
	];
	const [marker, ...body] = sections.filter((s) => s.length > 0).map((s) => s.join("\n"));
	return `${marker}\n${body.join("\n\n")}`;
}

// --- settlement -------------------------------------------------------------------------------

export type GateSettlement = { state: Exclude<GateTitleState, "pending">; line: string };

const oneLine = (s: string): string => neutralise(s).replace(/\s*\n\s*/g, " ").trim();

function stateOf(result: GateResultData): GateSettlement["state"] {
	if (result.superseded === true || result.outcome === "dismissed") return "superseded";
	return result.outcome === "changes_requested" ? "changes" : "approved";
}

function lineOf(result: GateResultData, links: (id: string) => string): string {
	if (result.superseded === true) return `Superseded: ${oneLine(result.reason ?? "the answer no longer matches the change")}`;
	if (result.outcome === "dismissed") return `Dismissed by ${oneLine(result.by)} in session`;
	const replies = result.replies ?? [];
	const items = result.items ?? [];
	const inReplies = replies.length === 0 ? "" : ` in ${replies.map(links).join(", ")}`;
	const onItems = items.length === 0 ? "" : ` · on ${items.join(", ")}`;
	return `Answered by ${oneLine(result.by)} via ${oneLine(result.adapter)}${inReplies}${onItems}`;
}

/** The title state and settlement line a gate result writes. */
export function settlementOf(result: GateResultData, links: (id: string) => string): GateSettlement {
	return { state: stateOf(result), line: lineOf(result, links) };
}

const SETTLEMENT_LINE = /^(Answered by|Dismissed by|Superseded:)/;

/** Rewrites the title and the settlement line under it; every other line stays byte-equal. A body that is not a gate comment is returned as is. */
export function settleGateComment(body: string, s: GateSettlement): string {
	const parsed = parseGateComment(body);
	if (parsed === null) return body;
	const lines = body.split("\n");
	const at = lines.findIndex((l, i) => i > 0 && l.startsWith("## "));
	const next = SETTLEMENT_LINE.test(lines[at + 1] ?? "") ? at + 2 : at + 1;
	return [...lines.slice(0, at), titleLine(parsed.target, s.state), s.line, ...lines.slice(next)].join("\n");
}

