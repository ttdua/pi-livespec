// Opens the change's one pull request or adopts the own open one (ship-phase "Ship tool" / "Push tool"); shared by
// `change_push` (a draft) and `change_ship` (a ready pull request), so a retry after a crash never opens a second one.

import { messageOf } from "../core/messages.ts";
import type { ChangeState } from "../engine/state-types.ts";
import type { Forge, PullRequest } from "../forge/types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { pullRequestChoice } from "./ship-refusals.ts";

export type OpenOrAdopt = { pr: PullRequest; adopted: boolean } | { refused: string } | { failed: string };

export type OpenInput = {
	forge: Pick<Forge, "listPullRequests" | "createPullRequest">;
	login: string;
	change: number;
	head: string;
	base: string;
	title: string;
	body: string;
	draft: boolean;
};

/** The open own pull request from `head` with `Refs #<change>` is adopted; any other one refuses; else one is created. */
export async function openOrAdoptPullRequest(o: OpenInput): Promise<OpenOrAdopt> {
	let choice: ReturnType<typeof pullRequestChoice>;
	try {
		choice = pullRequestChoice(await o.forge.listPullRequests({ state: "open", head: o.head }), { login: o.login, change: o.change });
	} catch (error) {
		return { failed: `listing the pull requests of ${untrusted(o.head)} failed (${untrusted(messageOf(error))})` };
	}
	if (choice.kind === "refused") return { refused: choice.reason };
	if (choice.kind === "adopt") return { pr: choice.pr, adopted: true };
	try {
		return { pr: await o.forge.createPullRequest({ head: o.head, base: o.base, title: o.title, body: o.body, draft: o.draft }), adopted: false };
	} catch (error) {
		return { failed: `opening the pull request failed (${untrusted(messageOf(error))})` };
	}
}

/**
 * The pull request the `PR` line names, read fresh: it must be open, not merged, opened by `login` and hold
 * `Refs #<change>`; otherwise the refusal.
 */
export async function linkedPullRequest(forge: Pick<Forge, "getPullRequest">, state: ChangeState, login: string): Promise<{ pr: PullRequest } | { refused: string }> {
	const linked = state.pr;
	if (linked === undefined) return { refused: `the pull request ${untrusted(state.change.header.pr ?? "")} cannot be read: run spec_next to see the warnings.` };
	if (linked.state !== "open" || linked.merged) return { refused: `pull request #${linked.number} is ${linked.merged ? "merged" : "closed"}, not open.` };
	let pr: PullRequest;
	try {
		pr = await forge.getPullRequest(linked.number);
	} catch (error) {
		return { refused: `pull request #${linked.number} cannot be read (${untrusted(messageOf(error))}).` };
	}
	if (pr.state !== "open" || pr.merged) return { refused: `pull request #${pr.number} is ${pr.merged ? "merged" : "closed"}, not open.` };
	const choice = pullRequestChoice([pr], { login, change: state.issue.number });
	return choice.kind === "refused" ? { refused: choice.reason } : { pr };
}
