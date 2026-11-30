// Where a prose gate comment lives: the change issue or its pull request (a pull request
// conversation is an issue thread, so both are read and written by number).

import type { ChangeState } from "../engine/state-types.ts";

export type GateSurface = { kind: "issue" | "pull"; number: number };

/** A pending prose gate: its request id, its target and the surface its comment is on. */
export type ProseGate = { requestId: string; target: string; surface: GateSurface };

const PULL_TARGETS = new Set(["review", "ship"]);
const GATE_PREFIX = "gate:";

/** The pull request for a `review` or `ship` gate while the `PR` line names an open one; the change issue otherwise. */
export function gateSurface(state: Pick<ChangeState, "pr" | "issue">, target: string): GateSurface {
	const pr = state.pr;
	if (PULL_TARGETS.has(target) && pr?.state === "open") return { kind: "pull", number: pr.number };
	return { kind: "issue", number: state.issue.number };
}

const ISSUE_URL = /\/issues\/\d+\/?$/;

/**
 * A comment's web link builder for `issueUrl` (`…/issues/<n>`): `…/issues/<surface>#issuecomment-<id>`, which both forges
 * resolve for a pull request too; without a usable url the link is the plain text `comment <id>`.
 */
export function commentLinker(issueUrl: string | undefined): (surface: GateSurface, id: string) => string {
	const usable = issueUrl !== undefined && ISSUE_URL.test(issueUrl);
	return (surface, id) => (usable ? `[comment ${id}](${issueUrl.replace(ISSUE_URL, `/issues/${surface.number}`)}#issuecomment-${id})` : `comment ${id}`);
}

/** Whether request `id` was posted as a prose gate (it reads from a `gate-request` ledger entry). */
export function isProseRequest(state: Pick<ChangeState, "marked">, id: string): boolean {
	return state.marked.some((m) => m.stored === "gate-request" && m.id === id);
}

/** Where the `gate-request` of request `id` says its gate comment lives; undefined for a legacy or unknown request. */
export function requestedSurface(marked: Pick<ChangeState, "marked">["marked"], id: string): GateSurface | undefined {
	return marked.find((m) => m.stored === "gate-request" && m.id === id)?.gate?.surface;
}

/** The pending prose gates of the change; a gate's surface is the one its `gate-request` names. */
export function pendingProseGates(state: Pick<ChangeState, "marked" | "requests" | "pr" | "issue">): ProseGate[] {
	return state.requests.pending
		.filter((r) => isProseRequest(state, r.id) && r.subject.startsWith(GATE_PREFIX))
		.map((r) => {
			const target = r.subject.slice(GATE_PREFIX.length);
			return { requestId: r.id, target, surface: requestedSurface(state.marked, r.id) ?? gateSurface(state, target) };
		});
}

/** The gate of `gates` on `surface`, if any; `ignoreRequest` is the request being completed. */
export function proseGateOn(gates: ProseGate[], surface: GateSurface, ignoreRequest?: string): ProseGate | undefined {
	return gates.find((g) => g.surface.number === surface.number && g.requestId !== ignoreRequest);
}
