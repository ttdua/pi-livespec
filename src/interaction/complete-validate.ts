// Validating an answer once, before it is recorded (design D2): a gate checks
// the waive rule, HEAD, the gate digest and the gate refusal conditions
// (ignoring the request itself), for every adapter alike; an amendment checks the affected unit's digest and done state and the
// validity of the resulting plan. Other kinds are always valid.

import { isLegacyBody } from "../core/legacy-body.ts";
import { readChange } from "../core/read-change.ts";
import { unitDigest } from "../core/digest.ts";
import { checkDoneMapsScenarios, validateUnits } from "../core/validate-units.ts";
import { runChecks } from "../engine/checks.ts";
import { gateRefusal, gateValidator, namedGate } from "../engine/gates.ts";
import { digestUnder } from "../engine/locks.ts";
import { deriveCommentFacts, phaseFromLabels, readGitFacts, sectionPresence } from "../engine/snapshot.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { Issue } from "../forge/types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { amendedUnits } from "./amend-body.ts";
import type { Answered, RequestRecord } from "./approver.ts";
import type { CompletionCtx } from "./complete-effects.ts";
import { snapshotOf } from "./requests.ts";
import { failingWaivableOf, unwaivedApproval } from "./waive-rule.ts";

export type Verdict = { verdict: "valid" } | { verdict: "superseded"; reason: string };

const VALID: Verdict = { verdict: "valid" };
const superseded = (reason: string): Verdict => ({ verdict: "superseded", reason });

/** The change state as `spec_gate` would see it now, from the issue, own comments and git. */
async function stateNow(ctx: CompletionCtx, issue: Issue): Promise<ChangeState> {
	const change = readChange(issue.body, (await ctx.ledger.read(ctx.issue)).entries, ctx.marked);
	const facts = deriveCommentFacts(ctx.marked, change, { iterations: ctx.pack.loops.change_iterations, unitAttempts: ctx.pack.loops.unit_attempts, reviewRounds: ctx.pack.loops.review_rounds, discoveredDeps: ctx.pack.loops.discovered_deps, childQuestions: ctx.pack.loops.child_questions });
	const git = await readGitFacts(ctx.git, change.header.base);
	const snapshot: Omit<ChangeState, "checks"> = {
		issue: { number: issue.number, title: issue.title, labels: [...issue.labels], state: issue.state },
		phase: phaseFromLabels(issue.labels),
		change,
		sections: sectionPresence(issue.body, change),
		...facts,
		gateComments: ctx.gateComments,
		git: git.git,
		stale: false,
		readOnly: false,
		warnings: git.warnings,
		commandWarnings: [],
		unpushedUnits: [],
	};
	const ship = await ctx.shipFor?.(snapshot);
	return { ...snapshot, checks: await runChecks(ctx.pack, snapshot, { root: ctx.root, git: ctx.git, ...(ship === undefined ? {} : { ship }) }) };
}

/** Why the answer no longer matches HEAD or the issue body; a gate with a proposer is bound to neither. */
async function headBoundReason(ctx: CompletionCtx, req: RequestRecord, issue: Issue): Promise<string | undefined> {
	if ((await ctx.git.head()) !== req.head_sha) return "HEAD moved since the request";
	if (req.gate_digest !== undefined && digestUnder(req, issue.body) !== req.gate_digest) return "the issue changed since the request";
	return undefined;
}

/** Why the plan's units are no longer the ones the plan gate displayed (a request without the map is not checked). */
async function unitsChanged(ctx: CompletionCtx, shown: Record<string, string> | undefined, issue: Issue): Promise<string | undefined> {
	if (shown === undefined) return undefined;
	const now = new Map(readChange(issue.body, (await ctx.ledger.read(ctx.issue)).entries, ctx.marked).units.map((u) => [u.id, unitDigest(u)]));
	const differing = [...new Set([...Object.keys(shown), ...now.keys()])].filter((id) => shown[id] !== now.get(id));
	return differing.length === 0 ? undefined : `the units changed since the plan was shown (${untrusted(differing.join(", "))})`;
}

async function validateGate(ctx: CompletionCtx, req: RequestRecord, ans: Answered, issue: Issue): Promise<Verdict> {
	const unwaived = unwaivedApproval(failingWaivableOf(req.snapshot), ans);
	if (unwaived !== undefined) return superseded(unwaived);
	const typed = snapshotOf(req);
	if (typed.kind !== "gate") throw new Error(`${req.subject} is not a gate request`);
	const target = typed.snapshot.target;
	const isPhase = ctx.pack.phases.some((p) => p.id === target);
	const proposer = !isPhase && namedGate(target)?.proposer !== undefined;
	const moved = proposer ? undefined : await headBoundReason(ctx, req, issue);
	if (moved !== undefined) return superseded(moved);
	const changed = target === "plan" ? await unitsChanged(ctx, typed.snapshot.units, issue) : undefined;
	if (changed !== undefined) return superseded(changed);
	const refusal = gateRefusal(await stateNow(ctx, issue), ctx.pack, target, req.id, { proposer });
	if (refusal !== undefined) return superseded(refusal);
	// Like a refusal, a validator's reason wraps the forge text it quotes itself.
	const reason = isPhase ? undefined : await gateValidator(target)?.(ctx, req, ans);
	return reason === undefined ? VALID : superseded(reason);
}

async function validateAmend(ctx: CompletionCtx, req: RequestRecord, issue: Issue): Promise<Verdict> {
	const typed = snapshotOf(req);
	if (typed.kind !== "amend") throw new Error(`${req.subject} is not an amendment request`);
	const s = typed.snapshot;
	const name = untrusted(s.unit);
	// change-issue-format "Legacy body refusal": an amendment is not applied to a body that still holds its units.
	if (isLegacyBody(issue.body)) return superseded(`the body of #${ctx.issue} is in the old format; run /livespec migrate-comments #${ctx.issue}, then amend again`);
	const change = readChange(issue.body, (await ctx.ledger.read(ctx.issue)).entries, ctx.marked);
	const unit = change.units.find((u) => u.id === s.unit);
	if (s.action === "add" && unit) return superseded(`${name} is already a unit of the plan`);
	if (s.action !== "add") {
		if (!unit) return superseded(`${name} is no longer a unit of the plan`);
		if (s.oldDigest !== undefined && unitDigest(unit) !== s.oldDigest) return superseded(`${name} changed since the request`);
		if (s.oldDone !== undefined && unit.done !== s.oldDone) return superseded(`${name} was ${unit.done ? "ticked done" : "unticked"} since the request`);
	}
	const after = { ...change, units: amendedUnits(change.units, s) };
	const errors = [...validateUnits(after), ...checkDoneMapsScenarios(after)].filter((r) => r.severity === "error");
	return errors.length === 0 ? VALID : superseded(`the amended plan is invalid: ${untrusted(errors.map((e) => e.message).join("; "))}`);
}

/** Whether the human's answer still applies to what they saw. Run once, before the answer is recorded. */
export async function validateAnswer(ctx: CompletionCtx, req: RequestRecord, ans: Answered): Promise<Verdict> {
	if (req.subject.startsWith("gate:")) return validateGate(ctx, req, ans, await ctx.forge.getIssue(ctx.issue));
	if (req.subject.startsWith("amend:")) return validateAmend(ctx, req, await ctx.forge.getIssue(ctx.issue));
	return VALID;
}
