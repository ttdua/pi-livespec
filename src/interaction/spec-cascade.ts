// The effect side of the spec-diff requirement cascade (design D2, D3, D5): reads the planner's input fresh,
// applies one plan in the order `stale` comment, the `unit-done` false entries, move back to define, then re-reads and
// plans once more. Single-flight per session; never throws: errors go to `session.record`.

import type { Change } from "../core/change.ts";
import { readChange } from "../core/read-change.ts";
import { isLegacyBody } from "../core/legacy-body.ts";
import { refreshStatusNote } from "../core/status-refresh.ts";
import { advancePhase } from "../engine/advance.ts";
import { type Git, integrationBranch } from "../engine/git.ts";
import { deriveLocks } from "../engine/locks.ts";
import type { Pack } from "../engine/pack-types.ts";
import { changedIds, requirementDigests, requirementScope } from "../engine/requirement-diff.ts";
import { phaseFromLabels } from "../engine/snapshot.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { selfPhases } from "../engine/gates.ts";
import type { CachedForge } from "../forge/cache.ts";
import { type MarkedComment, writeMarked } from "../forge/markers.ts";
import { readOwnRecords } from "../ledger/records.ts";
import { lastForgeRef } from "../ledger/merge.ts";
import { appendUnitDone } from "../ledger/unit-entries.ts";
import type { Session } from "../hooks/session.ts";
import { acknowledgedDigests, type CascadeInput, failedClosed, planSpecCascade, type SpecCascadePlan } from "./spec-cascade-plan.ts";

const STEP = "spec-cascade";
const REMOTE = "origin";
const DEFINE = "define";

type Target = { session: Session; forge: CachedForge; pack: Pack; state: ChangeState };

/** The git branch and HEAD sha read once at the start of a run: every digest and the merge-base use this sha. */
type Pinned = { branch: string; head: string };

/** The connected, writable, current change, as `pollTarget` guards it; undefined means skip. */
function cascadeTarget(session: Session): Target | undefined {
	const { forge, card } = session;
	if (!forge || forge.isReadOnly() || session.accountBlock !== undefined || !session.pack.ok) return undefined;
	if (card.kind !== "change" || card.state.stale) return undefined;
	return { session, forge, pack: session.pack.pack, state: card.state };
}

// --- reading the input -------------------------------------------------------------

/**
 * The integration reference: `merge-base(head, origin/<branch>)` after a best-effort fetch, else `base` when that
 * commit exists, else undefined (no exclusion).
 */
export async function integrationRef(session: Session, git: Git, head: string, base: string | undefined): Promise<string | undefined> {
	const project = session.config.project;
	const branch = project === null ? undefined : await integrationBranch(project, git);
	if (branch !== undefined) {
		// Best effort under the git runner's timeout: offline, the local ref is used.
		await git.fetch(REMOTE, branch).catch(() => undefined);
		const ref = `${REMOTE}/${branch}`;
		if ((await git.remoteRef(ref)) !== undefined) {
			const mergeBase = await git.mergeBase(head, ref).catch(() => undefined);
			if (mergeBase !== undefined) return mergeBase;
		}
	}
	return base !== undefined && (await git.hasCommit(base)) ? base : undefined;
}

/** The lock gate's record, else the digests at its `head_sha` while that commit exists, else undefined. */
async function baselineOf(git: Git, lock: CascadeInput["lock"], change: Change): Promise<Record<string, string> | undefined> {
	const gate = lock.baseline;
	if (gate === undefined) return undefined;
	if (gate.requirements !== undefined) return gate.requirements;
	if (gate.headSha === undefined || !(await git.hasCommit(gate.headSha))) return undefined;
	return requirementDigests(git, gate.headSha, requirementScope(change));
}

/**
 * Whether the checkout is still the change's branch: its `Branch` header, else the branch the card resolved on.
 * After a switch the session card can still name the change while HEAD is another branch's.
 */
function onChangeBranch(t: Target, change: Change, pinned: Pinned): boolean {
	return pinned.branch === (change.header.branch ?? t.state.git.branch);
}

/**
 * The planner's input, read fresh; digests only with a known baseline, the reference only when something changed.
 * Undefined when the checkout is not the change's branch: nothing is compared and nothing written.
 */
async function readCascadeInput(t: Target, pinned: Pinned): Promise<CascadeInput | undefined> {
	const n = t.state.issue.number;
	const git = t.session.git;
	// The own records are read from the forge directly, merged with the ledger (a self plan gate's baseline lives
	// there). The comments cache is dropped only after a write, so a session that goes offline later still has its cached copy.
	const [issue, { records: marked, entries }] = await Promise.all([t.forge.getIssue(n), readOwnRecords(t.forge, t.session.ledger, n, { selfPhases: selfPhases(t.pack) })]);
	const change = readChange(issue.body, entries, marked);
	// A legacy body is migrated first (change-issue-format "Legacy body refusal"): the cascade writes nothing on it.
	if (isLegacyBody(issue.body) || !onChangeBranch(t, change, pinned)) return undefined;
	const lock = deriveLocks(change, marked);
	const baseline = await baselineOf(git, lock, change);
	const scope = lock.baseline?.scope ?? requirementScope(change);
	const input: CascadeInput = { change, marked, phase: phaseFromLabels(issue.labels), pack: t.pack, lock, baseline, scope, heads: {}, reference: undefined };
	// Fail-closed is sticky (design D6): with an own missing-baseline record, nothing is compared.
	if (baseline === undefined || failedClosed(input)) return input;
	input.heads = await requirementDigests(git, pinned.head, scope);
	if (changedIds(acknowledgedDigests(input), input.heads).length === 0) return input;
	const ref = await integrationRef(t.session, git, pinned.head, change.header.base);
	if (ref !== undefined) input.reference = await requirementDigests(git, ref, scope);
	return input;
}

// --- applying a plan ---------------------------------------------------------------------

/** One run over a target; `wrote` turns true at the first forge write, so a later failure still refreshes. */
type Run = Target & { wrote: boolean };

/** Posts the plan's `stale` comment unless an own comment with its id exists. */
async function postStale(r: Run, marked: MarkedComment[], plan: Extract<SpecCascadePlan, { id: string }>): Promise<void> {
	if (marked.some((m) => m.kind === "stale" && m.id === plan.id)) return;
	await r.forge.createComment(r.state.issue.number, writeMarked("stale", plan.id, plan.data));
	r.wrote = true;
}

/** One `unit-done` entry with `done: false` per planned unit still done; a unit the ledger already reads not done is skipped. */
async function untickUnits(r: Run, input: CascadeInput, units: string[]): Promise<boolean> {
	const n = r.state.issue.number;
	const done = new Set(input.change.units.filter((u) => u.done).map((u) => u.id));
	const after = lastForgeRef(input.marked);
	for (const unit of units.filter((u) => done.has(u))) {
		if (await appendUnitDone(r.session.ledger, n, unit, false, { fallback: true, ...(after === undefined ? {} : { after }) })) r.wrote = true;
	}
	return true;
}

async function moveBack(r: Run): Promise<void> {
	const moved = await advancePhase(r.forge, r.state.issue.number, DEFINE, r.pack);
	if (moved.status === "refused") throw new Error(`cannot move the change back to define: ${moved.reason}`);
	if (moved.status === "moved") r.wrote = true;
}

/** `stale` comment, then untick, then the move; false when the plan was none or a body conflict stopped it. */
async function applyCascade(r: Run, input: CascadeInput, plan: SpecCascadePlan): Promise<boolean> {
	if (plan.kind === "none") return false;
	if (plan.kind !== "complete") await postStale(r, input.marked, plan);
	if (plan.kind !== "legacy-missing" && !(await untickUnits(r, input, plan.untick))) return false;
	if (plan.moveBack) await moveBack(r);
	return true;
}

// --- run ----------------------------------------------------------------------------------

/** Plans applied per run: one, then a re-read and one more, so a completion and a new cascade land in one trigger. */
const PASSES = 2;

async function cascadeChange(t: Target): Promise<boolean> {
	const r: Run = { ...t, wrote: false };
	try {
		const [branch, head] = await Promise.all([t.session.git.branch(), t.session.git.head()]);
		const pinned: Pinned = { branch, head };
		for (let pass = 0; pass < PASSES; pass++) {
			const input = await readCascadeInput(r, pinned);
			if (input === undefined || !(await applyCascade(r, input, planSpecCascade(input)))) break;
		}
	} catch (error) {
		r.session.record(STEP, error);
	}
	if (r.wrote) {
		// The writes stand even when the refresh fails: report them, record the failure.
		try {
			await r.session.comments?.invalidate(r.state.issue.number);
			await r.session.refresh();
			await refreshStatusNote(r.session, r.state.issue.number);
			await r.session.refresh();
		} catch (error) {
			r.session.record(STEP, error);
		}
	}
	return r.wrote;
}

async function runOnce(session: Session): Promise<boolean> {
	try {
		const target = cascadeTarget(session);
		return target === undefined ? false : await cascadeChange(target);
	} catch (error) {
		session.record(STEP, error);
		return false;
	}
}

/**
 * Cascades requirement edits since the plan lock; true when it wrote. Never throws. Single-flight per session:
 * concurrent triggers await the same run. Runs from other sessions or machines are not coordinated (known gap).
 */
export function runSpecCascade(session: Session): Promise<boolean> {
	session.cascadeInFlight ??= runOnce(session).finally(() => {
		session.cascadeInFlight = undefined;
	});
	return session.cascadeInFlight;
}
