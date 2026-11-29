// The feedback poll as a precondition of `change_push` and `change_ship` (pull-request-feedback "Feedback poll"):
// a failed poll refuses; ingested feedback refuses where the caller says so.

import { messageOf } from "../core/messages.ts";
import { untrusted } from "../hooks/phase-card.ts";
import type { Session } from "../hooks/session.ts";
import type { FeedbackPollResult } from "./feedback-poll.ts";

/** Polls the pull request's feedback (`pollFeedback`); `skipped` when there is nothing to poll. */
export type ShipPoll = (session: Session) => Promise<FeedbackPollResult>;

export type Polled = { ingested: number } | { refusal: string };

/** A failed poll (a failure result or a throw) refuses; otherwise the count of ingested items. */
export async function runPoll(poll: ShipPoll, session: Session): Promise<Polled> {
	let result: FeedbackPollResult;
	try {
		result = await poll(session);
	} catch (error) {
		return { refusal: `polling the pull request feedback failed: ${untrusted(messageOf(error))}.` };
	}
	if ("failed" in result) return { refusal: `polling the pull request feedback failed: ${untrusted(result.failed)}.` };
	return { ingested: "ingested" in result ? result.ingested : 0 };
}

/** The refusal for ingested feedback; undefined when nothing was ingested. */
export function ingestedRefusal(ingested: number): string | undefined {
	return ingested === 0 ? undefined : `new pull request feedback arrived (${ingested} comment(s) ingested as a feedback round): handle it with spec_review first.`;
}
