// Renders the pull request body and status comment of a change and writes them (pull-request-surface "Pull request
// rendering on push"): the one place `change_push` and `change_ship` share.

import type { ChangeState } from "../engine/state-types.ts";
import type { CheckSummary, Forge } from "../forge/types.ts";
import { reviewPayload } from "../review/payload.ts";
import { renderPullRequest, renderStatus, surfaceInput } from "./pr-surface.ts";
import type { PublishOutcome } from "./publish-surface.ts";

const NO_FACTS = { specsStat: "", specsFiles: [], specsDiff: "" };
const ISSUE_PATH = /\/issues\/\d+\/?$/;

export type Rendered = { title: string; body: string; status: string; login: string };

/** The repository web URL for commit links: the issue `url` without `/issues/<n>`; none when unknown. */
export function repoUrlOf(state: ChangeState): string | undefined {
	const url = state.issue.url;
	return url !== undefined && ISSUE_PATH.test(url) ? url.replace(ISSUE_PATH, "") : undefined;
}

/** Renders from the state, the checks of HEAD (none when they cannot be read) and the latest routed review round. */
export async function renderSurfaces(forge: Pick<Forge, "whoami" | "getChecks">, state: ChangeState): Promise<Rendered> {
	const { login } = await forge.whoami();
	const checks: CheckSummary | undefined = await forge.getChecks(state.git.head).catch(() => undefined);
	// The review result of the latest routed round, in any phase: change_push in `review` shows it too (pull-request-surface "Pull request body").
	const review = reviewPayload(state, NO_FACTS) ?? "";
	const input = { ...surfaceInput(state, checks, repoUrlOf(state)), ...(review.trim() === "" ? {} : { review }) };
	return { ...renderPullRequest(input), status: renderStatus(input), login };
}

/** One sentence naming a failed surface write; empty when both were written. */
export function surfaceNote(outcome: PublishOutcome): string {
	return outcome.body === "written" && outcome.status === "written" ? "" : ` The pull request body or status comment was not fully written (${outcome.message ?? "unknown"}); run change_push again.`;
}
