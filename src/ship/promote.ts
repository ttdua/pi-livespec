// Makes a pull request ready for review and requests the configured reviewers (design D6).

import { messageOf } from "../core/messages.ts";
import type { Forge, PullRequest } from "../forge/types.ts";
import { untrusted } from "../hooks/phase-card.ts";

/**
 * `markReady` only for a draft, so a retry after a partial promotion calls nothing failing; then a review request
 * for each of `reviewers` other than `login`. A failed reviewer request is returned, never thrown: the pull request
 * is already ready.
 */
export async function promote(forge: Pick<Forge, "markReady" | "requestReviewers">, pr: PullRequest, reviewers: string[], login: string): Promise<{ reviewersFailed?: string }> {
	if (pr.draft) {
		// The returned pull request is the one read after the write: reviewers and the ship record wait for it to read ready.
		const ready = await forge.markReady(pr.number);
		if (ready.draft) throw new Error(`pull request #${pr.number} still reads as a draft after markReady`);
	}
	const logins = reviewers.filter((r) => r !== login);
	if (logins.length === 0) return {};
	try {
		await forge.requestReviewers(pr.number, logins);
		return {};
	} catch (error) {
		return { reviewersFailed: untrusted(messageOf(error)) };
	}
}
