// Applying a question answer (design D2, D8): the `question` result comment, which records the human's answer and
// the class the question's latest `question-open` entry holds. The issue body is not written; an answer never moves
// the change.

import type { Change } from "../core/change.ts";
import { writeMarked } from "../forge/markers.ts";
import type { Answered, QuestionClass } from "./approver.ts";
import { snapshotOf } from "./requests.ts";
import { type ApplyFn, currentChange } from "./complete-effects.ts";

/** The class of the question's latest `question-open` entry; only without one, an answer stored before the class choice was removed may name it. */
function classOf(change: Change, id: string, answer: Answered): QuestionClass {
	return change.questions.find((q) => q.id === id)?.kind ?? answer.questionClass ?? "blocking";
}

export const applyQuestion: ApplyFn = async (run, record) => {
	const { request, answer } = record;
	const typed = snapshotOf(request);
	if (typed.kind !== "question") throw new Error(`${request.subject} is not a question request`);
	const id = typed.snapshot.id;
	const answered = answer.outcome !== "dismissed";
	const change = await currentChange(run);
	const data: Record<string, unknown> = { request: request.id, class: classOf(change, id, answer), answer: answered ? (answer.answer ?? "") : "" };
	Object.assign(data, { by: answer.by, at: answer.at, adapter: answer.adapter });
	if (answer.answerComment) data.answer_comment = answer.answerComment;
	return { comment: writeMarked("question", `${id}.${request.id}`, data) };
};
