// The completion context of a session (design D2): one builder shared by the
// tools that complete an in-session answer and by the poll that completes
// forge answers, so both record the same repository root and agent-skills commit.

import { basename } from "node:path";
import type { Pack } from "../engine/pack-types.ts";
import type { MarkedComment } from "../forge/markers.ts";
import type { GateCommentRef } from "../ledger/gate-records.ts";
import type { Forge } from "../forge/types.ts";
import type { Session } from "../hooks/session.ts";
import { shipFor } from "../ship/context.ts";
import type { CompletionCtx } from "./complete-effects.ts";
import { type GateSurface, requestedSurface } from "./gate-surface.ts";

/** The agent-skills commit: the basename of the active content tree, when one is active. */
export function agentSkillsOf(session: Pick<Session, "activeTree">): string | undefined {
	return session.activeTree === undefined ? undefined : basename(session.activeTree);
}

/** The surface a prose gate request's comment is on, as its `gate-request` names it; undefined for a legacy request. */
export function surfaceFrom(marked: MarkedComment[], _gateComments?: GateCommentRef[]): (requestId: string) => GateSurface | undefined {
	return (requestId) => requestedSurface(marked, requestId);
}

/**
 * The completion context for `issue` from the session's git, cwd and active content tree; `gateComments` are the own
 * prose gate comments read with `marked`.
 */
export function sessionCompletionCtx(session: Session, forge: Forge, pack: Pack, issue: number, marked: MarkedComment[], gateComments: GateCommentRef[]): CompletionCtx {
	const ctx: CompletionCtx = {
		forge,
		ledger: session.ledger,
		git: session.git,
		pack,
		issue,
		marked,
		root: session.cwd,
		now: () => new Date(),
		gateComments,
		surfaceOf: surfaceFrom(marked, gateComments),
		invalidate: async (n) => session.comments?.invalidate(n),
	};
	ctx.shipFor = (state) => shipFor(session, state);
	const skills = agentSkillsOf(session);
	if (skills !== undefined) ctx.agentSkills = skills;
	return ctx;
}
