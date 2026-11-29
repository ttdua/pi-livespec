// The pull request a change's `PR` line names, read fresh and validated before any write to it (pull-request-surface
// "Linked pull request"): head = the `Branch` line, base = the integration branch, opened by the current account,
// `Refs #<change>` in the body, and the state the operation needs.

import { messageOf } from "../core/messages.ts";
import { integrationBranch } from "../engine/git.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { Forge, PullRequest } from "../forge/types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { Session } from "../hooks/session.ts";
import { parsePrNumber } from "./pull-request.ts";

/** `open`: open and not merged; `draft` and `ready` also fix the draft flag. */
export type Need = "open" | "draft" | "ready";

export type Linked = { pr: PullRequest } | { refused: string };

type LinkedInput = { login: string; base: string | undefined; need: Need };

/** The integration branch of the session's project; undefined when unknown. */
export async function baseOf(session: Session): Promise<string | undefined> {
	const project = session.config.project;
	return project === null ? undefined : integrationBranch(project, session.git);
}

function stateRefusal(pr: PullRequest, need: Need): string | undefined {
	if (pr.state !== "open" || pr.merged) return `pull request #${pr.number} is ${pr.merged ? "merged" : "closed"}, not open.`;
	if (need === "draft" && !pr.draft) return `pull request #${pr.number} is open and not a draft; a human closes #${pr.number} on the forge first.`;
	if (need === "ready" && pr.draft) return `pull request #${pr.number} is a draft, not ready.`;
	return undefined;
}

/** The ownership refusal of a read pull request; undefined when it is the change's own. */
export function ownershipRefusal(pr: PullRequest, state: Pick<ChangeState, "change" | "issue">, i: Pick<LinkedInput, "login" | "base">): string | undefined {
	const branch = state.change.header.branch;
	if (branch === undefined || pr.head !== branch) return `pull request #${pr.number} has head ${untrusted(pr.head)}, but the issue's Branch line is ${untrusted(branch ?? "(none)")}.`;
	if (i.base === undefined) return "no integration branch to compare the pull request base with.";
	if (pr.base !== i.base) return `pull request #${pr.number} has base ${untrusted(pr.base)}, but the integration branch is ${untrusted(i.base)}.`;
	if (pr.author !== i.login) return `pull request #${pr.number} was opened by ${untrusted(pr.author)}, not ${untrusted(i.login)}; a human closes it on the forge first.`;
	if (!new RegExp(`\\bRefs #${state.issue.number}\\b`).test(pr.body)) return `pull request #${pr.number} does not hold \`Refs #${state.issue.number}\` in its body.`;
	return undefined;
}

/** Reads the `PR` line's pull request and checks ownership and `need`; the refusal names the pull request and what differs. */
export async function linkedPullRequest(forge: Pick<Forge, "getPullRequest">, state: Pick<ChangeState, "change" | "issue">, i: LinkedInput): Promise<Linked> {
	const number = parsePrNumber(state.change.header.pr ?? "");
	if (number === undefined) return { refused: `the pull request ${untrusted(state.change.header.pr ?? "")} cannot be read: run spec_next to see the warnings.` };
	let pr: PullRequest;
	try {
		pr = await forge.getPullRequest(number);
	} catch (error) {
		return { refused: `pull request #${number} cannot be read (${untrusted(messageOf(error))}).` };
	}
	const refused = stateRefusal(pr, i.need) ?? ownershipRefusal(pr, state, i);
	return refused === undefined ? { pr } : { refused };
}
