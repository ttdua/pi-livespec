// The unit lock, frozen and stale units and the valid gate result
// per phase (design D8, D2), derived purely from the body and own marked comments.
// Comment order is time order: the forge lists comments oldest first.

import { createHash } from "node:crypto";
import { type Change, parseChange } from "../core/change.ts";
import { unitDigest } from "../core/digest.ts";
import { isLegacyBody, legacyHeadings } from "../core/legacy-body.ts";
import { UNIT_HEADING } from "../core/unit-parse.ts";
import type { MarkedComment } from "../forge/markers.ts";
import type { Outcome } from "../interaction/approver.ts";

/**
 * The valid gate result of a phase: its latest own gate comment newer than the latest `stale` listing it.
 * A superseded latest result is kept as-is (so callers can say "request again") and never replaced by an
 * older result; use `validApproval` to ask whether it approves. `notes` is the human's text (forge text: wrap
 * it as untrusted where it is shown on its own). `request` is the answered request's id (absent for a self
 * gate), `headSha` the HEAD the gate saw, and `commentId` the forge comment of the `gate` marker.
 */
export type GateResult = {
	outcome: Outcome;
	superseded: boolean;
	at: string;
	waivers: string[];
	notes: string;
	request?: string;
	headSha?: string;
	commentId: string;
};

/**
 * The plan gate the lock comes from, the requirement cascade's baseline: `at` is its index in `marked`.
 * `requirements` and `scope` are absent on a gate approved before plan gates recorded them.
 */
export type LockBaseline = { at: number; commentId: string; headSha?: string; requirements?: Record<string, string>; scope?: string[] };

export type LockState = {
	locked: Record<string, string> | undefined;
	/** Kept while a `stale` listing `plan` drops `gates.plan`: the lock, not the gate result, defines it. */
	baseline?: LockBaseline;
	frozen: string[];
	staleUnits: string[];
	gates: Record<string, GateResult | undefined>;
};

type GateData = Omit<GateResult, "commentId"> & { name: string; locked?: Record<string, string>; requirements?: Record<string, string>; scope?: string[] };
type AmendData = { action: "edit" | "add" | "drop"; unit: string; digest?: string; approved: boolean };
type StaleData = { phases: string[]; units: string[] };

/** One own marked comment this module reads, at its position in comment order. */
type Fact =
	| { kind: "gate"; at: number; commentId: string; data: GateData }
	| { kind: "amendment"; at: number; data: AmendData }
	| { kind: "stale"; at: number; data: StaleData };

const PLAN_PHASE = "plan";
const OUTCOMES = new Set<string>(["approved", "approved_with_notes", "changes_requested", "dismissed"]);
const ACTIONS = new Set<string>(["edit", "add", "drop"]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
/**
 * True only for an approved (with or without notes), non-superseded result; undefined is no approval.
 * The one approval test: gate results, amendments and answers (with their verdict) all use it.
 */
export function validApproval(r: Pick<GateResult, "outcome" | "superseded"> | undefined): boolean {
	return r !== undefined && (r.outcome === "approved" || r.outcome === "approved_with_notes") && !r.superseded;
}

/** Phases whose approval is bound to the HEAD it saw (design D3, "Head-bound gates"). */
const HEAD_BOUND = new Set(["review", "ship"]);

/**
 * Whether the valid gate result of `phase` approves at the current HEAD: `validApproval`, and in `review` and
 * `ship` HEAD is still reviewed against the gate's `head_sha` (`state.ship.gatesAtHead`, read at refresh).
 */
export function approvedAtHead(state: { lock: LockState; ship?: { gatesAtHead?: { review: boolean; ship: boolean } } }, phase: string): boolean {
	if (!validApproval(state.lock.gates[phase])) return false;
	return !HEAD_BOUND.has(phase) || state.ship?.gatesAtHead?.[phase as "review" | "ship"] !== false;
}

// --- parsing own marked comments into facts ----------------------------------

function stringRecord(v: unknown): Record<string, string> | undefined {
	if (!isObject(v) || !Object.values(v).every((s) => typeof s === "string")) return undefined;
	return v as Record<string, string>;
}

function gateData(d: unknown): GateData | undefined {
	if (!isObject(d) || typeof d.outcome !== "string" || !OUTCOMES.has(d.outcome)) return undefined;
	const name = typeof d.phase === "string" ? d.phase : typeof d.gate === "string" ? d.gate : undefined;
	if (name === undefined) return undefined;
	const waivers = isStringList(d.waivers) ? [...d.waivers] : [];
	const notes = typeof d.notes === "string" ? d.notes : "";
	const data: GateData = { name, outcome: d.outcome as Outcome, superseded: d.superseded === true, at: typeof d.at === "string" ? d.at : "", waivers, notes };
	if (typeof d.request === "string") data.request = d.request;
	if (typeof d.head_sha === "string") data.headSha = d.head_sha;
	const locked = stringRecord(d.locked);
	if (locked) data.locked = locked;
	// The requirement record is valid only as a pair: a half or malformed one is no record (the legacy path).
	const requirements = stringRecord(d.requirements);
	if (requirements && isStringList(d.requirement_scope)) {
		data.requirements = requirements;
		data.scope = [...d.requirement_scope];
	}
	return data;
}

function amendData(d: unknown): AmendData | undefined {
	if (!isObject(d) || typeof d.action !== "string" || !ACTIONS.has(d.action) || typeof d.unit !== "string") return undefined;
	const approved = typeof d.outcome === "string" && OUTCOMES.has(d.outcome) && validApproval({ outcome: d.outcome as Outcome, superseded: d.superseded === true });
	const data: AmendData = { action: d.action as AmendData["action"], unit: d.unit, approved };
	if (typeof d.new === "string") data.digest = d.new;
	return data;
}

function staleData(d: unknown): StaleData | undefined {
	if (!isObject(d) || !isStringList(d.phases) || !isStringList(d.units)) return undefined;
	return { phases: d.phases, units: d.units };
}

function readFacts(marked: MarkedComment[]): Fact[] {
	const facts: Fact[] = [];
	marked.forEach((m, at) => {
		if (m.kind === "gate") {
			const data = gateData(m.data);
			if (data) facts.push({ kind: "gate", at, commentId: m.ref, data });
		} else if (m.kind === "amendment") {
			const data = amendData(m.data);
			if (data) facts.push({ kind: "amendment", at, data });
		} else if (m.kind === "stale") {
			const data = staleData(m.data);
			if (data) facts.push({ kind: "stale", at, data });
		}
	});
	return facts;
}

// --- derivations ---------------------------------------------------------------

function gatesOf(facts: Fact[]): Extract<Fact, { kind: "gate" }>[] {
	return facts.filter((f): f is Extract<Fact, { kind: "gate" }> => f.kind === "gate");
}
function amendmentsOf(facts: Fact[]): Extract<Fact, { kind: "amendment" }>[] {
	return facts.filter((f): f is Extract<Fact, { kind: "amendment" }> => f.kind === "amendment");
}
function stalesOf(facts: Fact[]): Extract<Fact, { kind: "stale" }>[] {
	return facts.filter((f): f is Extract<Fact, { kind: "stale" }> => f.kind === "stale");
}

/** The latest approved, non-superseded plan gate: the one the lock and the requirement baseline come from. */
function lockGateOf(facts: Fact[]): Extract<Fact, { kind: "gate" }> | undefined {
	return gatesOf(facts)
		.filter((g) => g.data.name === PLAN_PHASE && validApproval(g.data))
		.pop();
}

function baselineOf(gate: Extract<Fact, { kind: "gate" }> | undefined): LockBaseline | undefined {
	if (!gate) return undefined;
	const { headSha, requirements, scope } = gate.data;
	return {
		at: gate.at,
		commentId: gate.commentId,
		...(headSha === undefined ? {} : { headSha }),
		...(requirements === undefined ? {} : { requirements }),
		...(scope === undefined ? {} : { scope }),
	};
}

/** The lock gate's `locked` map, then every later approved amendment in order. */
function lockOf(facts: Fact[], base: Extract<Fact, { kind: "gate" }> | undefined): Record<string, string> | undefined {
	if (!base) return undefined;
	const locked: Record<string, string> = { ...(base.data.locked ?? {}) };
	for (const a of amendmentsOf(facts)) {
		if (a.at < base.at || !a.data.approved) continue;
		if (a.data.action === "drop") delete locked[a.data.unit];
		else if (a.data.digest !== undefined) locked[a.data.unit] = a.data.digest;
	}
	return locked;
}

/**
 * Units whose latest `unit-plan` record is `dropped`: out of the plan, so out of the lock (unit-planning "Digest lock
 * and frozen units"). A `unit-plan` that changes a unit without an approved amendment keeps the old locked digest,
 * so the unit reads as frozen below.
 */
function droppedUnits(marked: MarkedComment[]): Set<string> {
	const latest = new Map<string, boolean>();
	for (const m of marked) if (m.kind === "unit-plan" && isObject(m.data)) latest.set(m.id, m.data.dropped === true);
	return new Set([...latest].filter(([, dropped]) => dropped).map(([id]) => id));
}

function withoutDropped(locked: Record<string, string> | undefined, dropped: Set<string>): Record<string, string> | undefined {
	if (locked === undefined || dropped.size === 0) return locked;
	return Object.fromEntries(Object.entries(locked).filter(([id]) => !dropped.has(id)));
}

/** Units of the change with no locked digest or a different current digest; none without a lock. */
function frozenOf(change: Change, locked: Record<string, string> | undefined): string[] {
	if (!locked) return [];
	return change.units.filter((u) => locked[u.id] !== unitDigest(u)).map((u) => u.id);
}

/**
 * Units named by a `stale` comment, in first-named order, until a later approved amendment for the unit
 * or a later approved, non-superseded plan gate clears them (a plan approval re-locks every unit in the body).
 */
function staleUnitsOf(facts: Fact[]): string[] {
	const amendments = amendmentsOf(facts);
	const planApprovals = gatesOf(facts).filter((g) => g.data.name === PLAN_PHASE && validApproval(g.data));
	const stale = new Set<string>();
	for (const s of stalesOf(facts)) {
		if (planApprovals.some((g) => g.at > s.at)) continue;
		for (const unit of s.data.units) {
			if (!amendments.some((a) => a.at > s.at && a.data.approved && a.data.unit === unit)) stale.add(unit);
		}
	}
	return [...stale];
}

/**
 * Per phase (or named gate), the latest own gate comment newer than the latest `stale` comment listing it.
 * A superseded latest result is reported as such and never falls back to an older one.
 */
function validGatesOf(facts: Fact[]): Record<string, GateResult | undefined> {
	const results: Record<string, GateResult | undefined> = {};
	const stales = stalesOf(facts);
	for (const g of gatesOf(facts)) {
		if (stales.some((s) => s.at > g.at && s.data.phases.includes(g.data.name))) continue;
		const { name, locked: _locked, requirements: _requirements, scope: _scope, ...result } = g.data;
		results[name] = { ...result, commentId: g.commentId };
	}
	return results;
}

export function deriveLocks(change: Change, marked: MarkedComment[]): LockState {
	const facts = readFacts(marked);
	const gate = lockGateOf(facts);
	const locked = withoutDropped(lockOf(facts, gate), droppedUnits(marked));
	const baseline = baselineOf(gate);
	return {
		locked,
		...(baseline === undefined ? {} : { baseline }),
		frozen: frozenOf(change, locked),
		staleUnits: staleUnitsOf(facts),
		gates: validGatesOf(facts),
	};
}

const LEGACY_STATUS = /^- \[[ xX]\] \S.*$/;

/**
 * Line indices an old-rules digest left out (`## Questions`) or blanked (the status line ending each `### U<n>` block
 * under `## Units`), so a gate requested before the ledger held units still matches until migration. Fenced code
 * blocks hold no sections; the headings come from the same reader as legacy detection.
 */
function legacyLines(texts: string[]): { skip: number[]; blank: number[] } {
	const headings = legacyHeadings(texts);
	const endOf = (start: number): number => {
		let end = start + 1;
		while (end < texts.length && !texts[end]?.startsWith("## ")) end++;
		return end;
	};
	const skip: number[] = [];
	const blank: number[] = [];
	for (const h of headings) {
		const end = endOf(h.index);
		if (h.name === "Questions") {
			for (let k = h.index; k < end; k++) skip.push(k);
			continue;
		}
		for (let i = h.index + 1; i < end; i++) {
			if (!UNIT_HEADING.test(texts[i] ?? "")) continue;
			let stop = i + 1;
			while (stop < end && !UNIT_HEADING.test(texts[stop] ?? "")) stop++;
			let last = stop - 1;
			while (last > i && (texts[last] ?? "").trim() === "") last--;
			if (last > i && LEGACY_STATUS.test(texts[last] ?? "")) blank.push(last);
		}
	}
	return { skip, blank };
}

/** Line indices of the status region, markers included. */
function regionLines(change: Change): number[] {
	const r = change.statusRegion;
	return r ? Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k) : [];
}

/** Line indices of the `## Changelog` section, heading included, up to the next H2. */
function changelogLines(texts: string[]): number[] {
	const start = texts.indexOf("## Changelog");
	if (start === -1) return [];
	const out = [start];
	for (let i = start + 1; i < texts.length && !texts[i]?.startsWith("## "); i++) out.push(i);
	return out;
}

/** Index of the header `PR:` line (before the first H2), or -1. */
function prLineIndex(texts: string[]): number {
	const end = texts.findIndex((t) => t.startsWith("## "));
	return texts.slice(0, end === -1 ? texts.length : end).findIndex((t) => t.startsWith("PR:"));
}

/**
 * sha256 hex of the body without the status region and `## Changelog`, with line endings normalized.
 * `ignorePr` also leaves out the header `PR:` line, the one line `change_ship` writes itself. `v2` is the rule set of
 * requests marked `digest_version: 2`, applied whatever the body looks like. Without it, a legacy body (`## Units` or
 * `## Questions`) is digested as before the ledger held units: without `## Questions` and with unit status lines blanked.
 */
export function gateDigest(body: string, o: { ignorePr?: boolean; v2?: boolean } = {}): string {
	const parsed = parseChange(body);
	const texts = parsed.lines.map((l) => l.text);
	const legacy = o.v2 !== true && isLegacyBody(body) ? legacyLines(texts) : { skip: [], blank: [] };
	const skip = new Set<number>(legacy.skip);
	const blank = new Set<number>(legacy.blank);
	if (o.ignorePr === true) {
		const pr = prLineIndex(texts);
		if (pr !== -1) skip.add(pr);
	}
	for (const i of regionLines(parsed)) skip.add(i);
	for (const i of changelogLines(texts)) skip.add(i);
	const kept = texts.flatMap((t, i) => (skip.has(i) ? [] : [blank.has(i) ? "" : t]));
	return createHash("sha256").update(kept.join("\n")).digest("hex");
}

/** The digest rules a stored request was made under: `digest_version: 2` marks the ledger-era rules. */
export const DIGEST_VERSION = 2;

/** `gateDigest` under the rules of `request`. */
export function digestUnder(request: { digest_version?: number } | undefined, body: string, o: { ignorePr?: boolean } = {}): string {
	return gateDigest(body, { ...o, v2: request?.digest_version === DIGEST_VERSION });
}
