// What the parent does with a child's question, by topic (design D6a). One text for the card, the dispatch result and spec_review.
import type { QuestionTopic } from "./roles.ts";

/** Questions a child may ask per dispatch when the pack sets no `loops.child_questions`. */
export const DEFAULT_CHILD_QUESTIONS = 3;

/** The question budget of a dispatch: `loops.child_questions`, else {@link DEFAULT_CHILD_QUESTIONS}. */
export const childQuestionBudget = (cap: number | undefined): number => cap ?? DEFAULT_CHILD_QUESTIONS;

export type QuestionRouteInput = { id: string; topic?: QuestionTopic; overBudget: boolean; stuckSent?: boolean };

/** Over budget → stuck report then abort (abort only once the report is sent); fact → answer; files → amend; the rest → ask the user. */
export function questionRoute(i: QuestionRouteInput): string {
	const { id } = i;
	if (i.overBudget) {
		const stop = `stop the child with subagent_abort ${id} "<reason>". Do not answer it.`;
		return i.stuckSent === true ? `The child is past its question budget and a stuck report is sent: ${stop}` : `The child is past its question budget: send a stuck report with spec_stuck, then ${stop}`;
	}
	if (i.topic === "fact") return `Answer it with subagent_answer ${id} "<answer>".`;
	if (i.topic === "files") return `It asks to change files outside the unit: raise it with unit_amend, then answer with subagent_answer ${id} "<answer>" and basis amend:<n>.`;
	return `Only the user can decide: raise it with spec_question, then answer with subagent_answer ${id} "<answer>" and basis question:Q<n>.`;
}
