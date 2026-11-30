// The one reader seam of own records (design D3b): the current account's marked comments of a
// change merged with the entries of its ledger.

import { isOffline } from "../forge/errors.ts";
import { filterMarked, type MarkedComment, parseGateComment } from "../forge/markers.ts";
import type { Comment, Forge } from "../forge/types.ts";
import type { GateSurface } from "../interaction/gate-surface.ts";
import type { LedgerEntry } from "./entry.ts";
import { type GateCommentRef, isGateKind, isObject, projectGateEntry } from "./gate-records.ts";
import type { FetchState, Ledger } from "./index.ts";
import { ledgerAsRecord, mergeRecords } from "./merge.ts";

/**
 * `stale`: the current login is unknown or a gate surface could not be read, so some own records were not read.
 * `login` is the account the read used (absent when unknown); `gateComments` are its own prose gate comments on every surface read.
 */
export type OwnRecords = { records: MarkedComment[]; warnings: string[]; stale: boolean; login?: string; gateComments: GateCommentRef[] };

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
	const [own, read, pending] = await Promise.all([ownComments(forge, n, o), ledger.read(n), ledger.pending(n)]);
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

async function ownComments(forge: Forge, n: number, o: OwnRecordsOptions): Promise<Own> {
	const login = o.login ?? (await currentLogin(forge));
	if (login === undefined) return { comments: [], raw: [], warnings: [UNKNOWN_LOGIN_WARNING], stale: true };
	const raw = o.comments ?? (await forge.listComments(n));
	return { ...filterMarked(raw, login), raw, stale: false, login };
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
	return entries.flatMap((e) => (e.kind === "gate-request" && isObject(e.data) && isObject(e.data.surface) ? [e.data.surface as GateSurface] : []));
}

/** The unread surfaces that matter to `e`: the one its request was posted on, when it could not be read. */
function unknownFor(e: LedgerEntry, entries: LedgerEntry[], unknown: ReadonlySet<number>): ReadonlySet<number> {
	if (unknown.size === 0 || e.kind !== "gate-result" || !isObject(e.data)) return NONE;
	const request = entries.find((r) => r.kind === "gate-request" && isObject(r.data) && isObject(r.data.request) && r.data.request.id === (e.data as Record<string, unknown>).request);
	const surface = request !== undefined && isObject(request.data) && isObject(request.data.surface) ? (request.data.surface as GateSurface) : undefined;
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
