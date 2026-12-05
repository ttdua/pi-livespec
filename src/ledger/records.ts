// The one reader seam of own records (design D3b): the current account's marked comments of a
// change merged with the entries of its ledger.

import { isOffline } from "../forge/errors.ts";
import { filterMarked, type MarkedComment, parseGateComment } from "../forge/markers.ts";
import type { Comment, Forge } from "../forge/types.ts";
import type { GateSurface } from "../interaction/gate-surface.ts";
import type { LedgerEntry } from "./entry.ts";
import { type GateCommentRef, gateRequests, isGateKind, isObject, projectGateEntry } from "./gate-records.ts";
import type { FetchState, Ledger } from "./index.ts";
import { ledgerAsRecord, mergeRecords } from "./merge.ts";

/**
 * `stale`: the current login is unknown or a gate surface could not be read, so some own records were not read.
 * `login` is the account the read used (absent when unknown); `gateComments` are its own prose gate comments on every surface read.
 */
export type OwnRecords = { records: MarkedComment[]; warnings: string[]; stale: boolean; login?: string; gateComments: GateCommentRef[]; /** The ledger entries read, in read order. */ entries: LedgerEntry[] };

export type OwnRecordsOptions = {
	comments?: Comment[];
	login?: string;
	/** Lists the comments of issue or pull request `n`; without it only the change issue's comments are read. */
	surfaceComments?: (n: number) => Promise<Comment[]>;
	/** The pack's `self` gate phases: a self `gate-result` for any other phase is ignored (design D2). */
	selfPhases?: ReadonlySet<string>;
};

export const UNKNOWN_LOGIN_WARNING = "the forge is unreachable and the current login is unknown: own marked comments are not read";

/**
 * Own marked comments of change `n` (filtered from `o.comments` when given, else listed) merged with
 * its ledger entries, read from the local ref only. Gate ledger entries are projected as legacy records
 * (design D7). `o.login` skips the `whoami` call. Ledger read problems and a pending sync become warnings.
 */
export async function readOwnRecords(forge: Forge, ledger: Ledger, n: number, o: OwnRecordsOptions = {}): Promise<OwnRecords> {
	const read = await ledger.read(n);
	const migrated = new Set(read.entries.flatMap((e) => (e.from === undefined ? [] : [e.from])));
	const [own, pending] = await Promise.all([ownComments(forge, n, o, migrated), ledger.pending(n)]);
	const gates = await readGateSurfaces(own, read.entries, n, o);
	const warnings: string[] = [];
	const project = (e: LedgerEntry): MarkedComment | undefined => {
		const projected = projectGateEntry(e, gates.refs, unknownFor(e, read.entries, gates.unknown), o.selfPhases);
		if (projected.warning !== undefined) warnings.push(projected.warning);
		return isGateKind(e.kind) ? projected.record : ledgerAsRecord(e);
	};
	const records = mergeRecords(own.comments, read.entries, project);
	return {
		records,
		warnings: [...own.warnings, ...read.warnings, ...gates.warnings, ...warnings, ...(pending ? [pendingWarning(n)] : [])],
		stale: own.stale || gates.warnings.length > 0,
		...(own.login === undefined ? {} : { login: own.login }),
		gateComments: gates.refs,
		entries: read.entries,
	};
}

/** The warning of a first ledger fetch that failed; none after a successful one. */
export function fetchWarnings(state: FetchState, n: number): string[] {
	if (state === "stale-known") return [`the ledger of #${n} could not be fetched from origin, so its records may be out of date`];
	if (state === "unknown-offline") return [`the ledger of #${n} could not be fetched and no copy of it is known, so its records read as empty; writes are refused until it is fetched`];
	return [];
}

const pendingWarning = (n: number): string => `the ledger of #${n} has entries not on origin yet; the next sync pushes them`;

type Own = { comments: MarkedComment[]; raw: Comment[]; warnings: string[]; stale: boolean; login?: string };

async function ownComments(forge: Forge, n: number, o: OwnRecordsOptions, migrated: ReadonlySet<string>): Promise<Own> {
	const login = o.login ?? (await currentLogin(forge));
	if (login === undefined) return { comments: [], raw: [], warnings: [UNKNOWN_LOGIN_WARNING], stale: true };
	const raw = o.comments ?? (await forge.listComments(n));
	return { ...filterMarked(raw, login, migrated), raw, stale: false, login };
}

type GateSurfaces = { refs: GateCommentRef[]; unknown: Set<number>; warnings: string[] };

/** The own prose gate comments of the issue and of every pull request a `gate-request` names; unread surfaces are unknown. */
async function readGateSurfaces(own: Own, entries: LedgerEntry[], n: number, o: OwnRecordsOptions): Promise<GateSurfaces> {
	const out: GateSurfaces = { refs: [], unknown: new Set(), warnings: [] };
	const pulls = [...new Set(requestSurfaces(entries).filter((s) => s.kind === "pull").map((s) => s.number))];
	if (own.login === undefined) {
		for (const p of [n, ...pulls]) out.unknown.add(p);
		return out;
	}
	out.refs.push(...gateRefs(own.raw, own.login, { kind: "issue", number: n }));
	for (const p of pulls) await readPullSurface(out, p, own.login, o.surfaceComments);
	return out;
}

async function readPullSurface(out: GateSurfaces, p: number, login: string, read: OwnRecordsOptions["surfaceComments"]): Promise<void> {
	if (read === undefined) {
		out.unknown.add(p);
		return;
	}
	try {
		out.refs.push(...gateRefs(await read(p), login, { kind: "pull", number: p }));
	} catch {
		out.unknown.add(p);
		out.warnings.push(`the comments of #${p} could not be read, so gate results on it are not counted yet`);
	}
}

function gateRefs(comments: Comment[], login: string, surface: GateSurface): GateCommentRef[] {
	return comments.flatMap((c) => {
		const g = c.author === login ? parseGateComment(c.body) : null;
		return g === null ? [] : [{ id: c.id, surface, state: g.state, target: g.target, head7: g.head7, createdAt: c.createdAt, version: c.version }];
	});
}


function requestSurfaces(entries: LedgerEntry[]): GateSurface[] {
	return gateRequests(entries).map((r) => r.surface);
}

/** The unread surfaces that matter to `e`: the one its request was posted on, when it could not be read. */
function unknownFor(e: LedgerEntry, entries: LedgerEntry[], unknown: ReadonlySet<number>): ReadonlySet<number> {
	if (unknown.size === 0 || e.kind !== "gate-result" || !isObject(e.data)) return NONE;
	const surface = gateRequests(entries).find((r) => r.request.id === (e.data as Record<string, unknown>).request)?.surface;
	return surface !== undefined && unknown.has(surface.number) ? new Set([surface.number]) : NONE;
}

const NONE: ReadonlySet<number> = new Set();

/**
 * The login confirmed by `whoami` now, or undefined when the forge is unreachable. A login seen
 * earlier is never reused: the account may have switched, and its state must not be counted.
 */
async function currentLogin(forge: Forge): Promise<string | undefined> {
	try {
		return (await forge.whoami()).login;
	} catch (error) {
		if (isOffline(error)) return undefined;
		throw error;
	}
}

/** Data of a `unit-plan` entry; `unit` names the unit file and repeats the entry id. */
export type UnitPlanData = { unit: string; title: string; difficulty?: string; tags?: string[]; block: string[]; dropped?: true; amends?: string; splitInto?: number };
export type QuestionOpenData = { class: "blocking" | "non-blocking"; text: string };

/** Latest `unit-plan` per unit id (append order); a `dropped` latest entry removes the unit. */
export function latestUnitPlans(entries: LedgerEntry[]): Map<string, UnitPlanData> {
	const out = new Map<string, UnitPlanData>();
	for (const e of entries) {
		if (e.kind !== "unit-plan") continue;
		const d = e.data as UnitPlanData;
		if (d.dropped === true) out.delete(e.id);
		else out.set(e.id, d);
	}
	return out;
}

/** Done state per unit id from the latest `unit-done` entry. */
export function unitDoneState(entries: LedgerEntry[]): Map<string, boolean> {
	const out = new Map<string, boolean>();
	for (const e of entries) if (e.kind === "unit-done") out.set(e.id, (e.data as { done: boolean }).done);
	return out;
}

/** Latest `question-open` per question id. */
export function latestQuestions(entries: LedgerEntry[]): Map<string, QuestionOpenData> {
	const out = new Map<string, QuestionOpenData>();
	for (const e of entries) if (e.kind === "question-open") out.set(e.id, e.data as QuestionOpenData);
	return out;
}
