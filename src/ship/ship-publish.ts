// The publish step of `change_ship` (ship-phase "Ship tool", pull-request-surface "Pull request rendering on push"),
// after the branch is pushed. Each step reads what is already done, so a rerun resumes: the pull request (open or
// adopt, `PR:` line), the body, the ready state, the reviewers, the `ship` record and, last, the status comment.

import { messageOf } from "../core/messages.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { PullRequest } from "../forge/types.ts";
import { afterStatusChange, requireChange, type ToolResult, toolResult } from "../tools/guard.ts";
import { withStep, withWarning } from "../tools/request-flow.ts";
import { durableDocsRule } from "./durable-docs.ts";
import { baseOf } from "./linked-pull-request.ts";
import { openOrAdoptPullRequest } from "./open-pull-request.ts";
import { promote } from "./promote.ts";
import { publishBody, publishStatus } from "./publish-surface.ts";
import { type Rendered, renderSurfaces } from "./render-surface.ts";
import type { Ship } from "./ship-check.ts";
import { freshLegacyRefusal, postShipRecord, writePrLine } from "./ship-writes.ts";

const TOOL = "change_ship";

const refuse = (message: string): ToolResult<undefined> => toolResult(`${TOOL} refused: ${message} Nothing was pushed or opened.`, undefined, true);
/** A failure after the branch was pushed: names the push and the step left. */
const failed = (s: Ship, message: string): ToolResult<undefined> => toolResult(withWarning(s.w.session, `${TOOL} failed: ${s.branch} was pushed at ${s.state.git.head.slice(0, 7)}, but ${message}; run ${TOOL} again.`), undefined, true);

type Target = { pr: PullRequest; verb: string };

/** The pull request to ship: the linked one, or the adopted or newly opened one with its `PR:` line written. */
async function pullRequestToShip(s: Ship, linked: PullRequest | undefined, rendered: Rendered): Promise<Target | ToolResult<undefined>> {
	if (linked !== undefined) return { pr: linked, verb: "Promoted" };
	const base = await baseOf(s.w.session);
	if (base === undefined) return failed(s, "there is no integration branch to open the pull request against");
	const n = s.state.issue.number;
	const opened = await openOrAdoptPullRequest({ forge: s.w.forge, login: s.login, change: n, head: s.branch, base, title: rendered.title, body: rendered.body, draft: false });
	if ("refused" in opened) return failed(s, opened.refused);
	if ("failed" in opened) return failed(s, opened.failed);
	const line = await writePrLine(s.w.forge, n, opened.pr.number);
	if (!line.ok) {
		await afterStatusChange(s.w.session, n);
		return failed(s, line.message);
	}
	return { pr: opened.pr, verb: opened.adopted ? "Adopted" : "Opened" };
}

/** The status comment, rendered from the state after the `ship` record, so "ready for review" is listed; a note when it was not written. */
async function statusAfterRecord(s: Ship, pr: number): Promise<string> {
	const change = requireChange(s.w.session);
	if (!change.ok) return ` The status comment was not rendered (${untrusted(change.message)}); run change_push to write it.`;
	try {
		const rendered = await renderSurfaces(s.w.forge, change.state);
		const status = await publishStatus(s.w.forge, pr, rendered.status, s.login);
		return status.written ? "" : ` The status comment was not written (${untrusted(status.message)}); run change_push to write it.`;
	} catch (error) {
		return ` The status comment was not written (${untrusted(messageOf(error))}); run change_push to write it.`;
	}
}

/** Open or adopt → body → ready (read back) → reviewers → `ship` record → status comment. */
export async function publishShip(s: Ship, linked: PullRequest | undefined): Promise<ToolResult<undefined>> {
	const n = s.state.issue.number;
	const rendered = await renderSurfaces(s.w.forge, s.state);
	const legacy = await freshLegacyRefusal(s.w.forge, n, TOOL);
	if (legacy) return failed(s, legacy);
	const target = await pullRequestToShip(s, linked, rendered);
	if (!("pr" in target)) return target;
	const { pr } = target;
	const body = await publishBody(s.w.forge, pr.number, rendered);
	if (!body.written) {
		await afterStatusChange(s.w.session, n);
		return failed(s, `pull request #${pr.number} body was not written (${untrusted(body.message)}), so it was not made ready and no ship record was posted`);
	}
	let promoted: Awaited<ReturnType<typeof promote>>;
	try {
		promoted = await promote(s.w.forge, pr, s.w.session.config.project?.ship.reviewers ?? [], s.login);
	} catch (error) {
		await afterStatusChange(s.w.session, n);
		return failed(s, `pull request #${pr.number} could not be made ready (${untrusted(messageOf(error))})`);
	}
	const record = await postShipRecord(s.w.forge, n, { pr: pr.number, pushedHead: s.state.git.head, confirmed: durableDocsRule(s.context.facts).confirm });
	await afterStatusChange(s.w.session, n);
	if (!record.ok) return toolResult(withWarning(s.w.session, `${TOOL} failed: ${s.branch} was pushed and #${pr.number} is ready, but ${record.message}`), undefined, true);
	const status = await statusAfterRecord(s, pr.number);
	const reviewers = promoted.reviewersFailed === undefined ? "" : ` Requesting reviewers failed (${promoted.reviewersFailed}); request them on the forge.`;
	return toolResult(withStep(s.w.session, `Pushed ${s.branch} at ${s.state.git.head.slice(0, 7)}. ${target.verb} pull request #${pr.number} (ready for review) and recorded the ship record on #${n}.${reviewers}${status}`), undefined);
}

export { refuse as shipRefuse };
