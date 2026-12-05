// `change_push` without a `PR` line, in `build` (ship-phase "Push tool", design D5): push, open (or adopt) the draft
// pull request, write `PR: #<n>`, render the surfaces. Each step is idempotent, so a retry resumes.

import { messageOf } from "../core/messages.ts";
import { integrationBranch } from "../engine/git.ts";
import type { ChangeState } from "../engine/state-types.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { afterStatusChange, type ToolResult, type WriteContext } from "../tools/guard.ts";
import { openOrAdoptPullRequest } from "./open-pull-request.ts";
import { publishSurface } from "./publish-surface.ts";
import { closingRefusal, failPush, okPush, PUSH_TOOL, type PushBranch, refusePush } from "./push-common.ts";
import { renderSurfaces, surfaceNote } from "./render-surface.ts";
import { pullRequestChoice } from "./ship-refusals.ts";
import { freshLegacyRefusal, writePrLine } from "./ship-writes.ts";

/** The refusals before anything is pushed: the Base line, closing references since Base, a foreign pull request. */
async function openRefusal(w: WriteContext, state: ChangeState, login: string): Promise<string | undefined> {
	const base = state.change.header.base;
	if (base === undefined) return "the issue has no Base line: run change_start first.";
	const closing = await closingRefusal(w, `${base}..HEAD`);
	if (closing !== undefined) return closing;
	try {
		const choice = pullRequestChoice(await w.forge.listPullRequests({ state: "open", head: state.git.branch }), { login, change: state.issue.number });
		return choice.kind === "refused" ? choice.reason : undefined;
	} catch (error) {
		return `listing the pull requests of ${untrusted(state.git.branch)} failed (${untrusted(messageOf(error))}).`;
	}
}

export async function openDraftMode(w: WriteContext, state: ChangeState, push: PushBranch): Promise<ToolResult<undefined>> {
	const n = state.issue.number;
	const { branch, head } = state.git;
	const { login } = await w.forge.whoami();
	const refusal = (await freshLegacyRefusal(w.forge, n, PUSH_TOOL)) ?? await openRefusal(w, state, login);
	if (refusal !== undefined) return refusePush(refusal);
	const project = w.session.config.project;
	const base = project === null ? undefined : await integrationBranch(project, w.session.git);
	if (base === undefined) return refusePush("no integration branch to open the pull request against.");
	const pushFailure = await push(branch);
	if (pushFailure !== undefined) return refusePush(pushFailure);
	const rendered = await renderSurfaces(w.forge, state);
	const legacy = await freshLegacyRefusal(w.forge, n, PUSH_TOOL);
	if (legacy) return failPush(`the branch ${branch} was pushed, but ${legacy}`, w.session);
	const opened = await openOrAdoptPullRequest({ forge: w.forge, login, change: n, head: branch, base, title: rendered.title, body: rendered.body, draft: true });
	// Both are found after the push, so neither says "nothing was pushed" (pull-request-surface "Pull request rendering on push").
	if ("refused" in opened) return failPush(`the branch ${branch} was pushed, but ${opened.refused} The draft was not opened; run ${PUSH_TOOL} again once that is resolved.`, w.session);
	if ("failed" in opened) return failPush(`the branch ${branch} was pushed, but ${opened.failed}; the draft was not opened; run ${PUSH_TOOL} again.`, w.session);
	const { pr, adopted } = opened;
	const line = await writePrLine(w.forge, n, pr.number, PUSH_TOOL);
	await afterStatusChange(w.session, n);
	if (!line.ok) return failPush(line.message, w.session);
	const published = await publishSurface(w.forge, pr.number, rendered, login);
	return okPush(w, `Pushed ${branch} at ${head.slice(0, 7)}. ${adopted ? "Adopted" : "Opened"} draft pull request #${pr.number} and recorded PR: #${pr.number} on #${n}.${surfaceNote(published)}`);
}
