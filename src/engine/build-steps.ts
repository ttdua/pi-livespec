// Build next steps around the draft pull request (flow-engine "Next step precedence" rules 17 and 18, design D9, D14):
// opening and pushing the draft, and the change-level pull request finding that holds `build`.

import type { Question } from "../core/change.ts";
import { untrusted } from "../hooks/phase-card.ts";
import { isSubject } from "../interaction/approver.ts";
import { openRequestFor } from "../interaction/requests.ts";
import { answeredFindingKeys, changeLevelFindings, findingKey, fixReference, type UnresolvedFinding } from "../subagents/records.ts";
import type { ChangeState, Decision } from "./state-types.ts";

const BUILD_PHASE = "build";
const PUSH_TOOL = "change_push";

/** Rule 17: in `build` with a writable forge, open the draft pull request, then push finished units to it. */
export function draftStep(state: ChangeState, phase: string): Decision | undefined {
	if (phase !== BUILD_PHASE || state.readOnly) return undefined;
	const line = state.change.header.pr;
	if (line === undefined) return { next: `Open the draft pull request with ${PUSH_TOOL}.` };
	if (state.pr === undefined) return { next: `The pull request ${untrusted(line)} cannot be read (see the warnings): run ${PUSH_TOOL} once the forge answers, or fix the PR line; the change does not advance.` };
	if (!state.pr.draft) return { next: `Pull request #${state.pr.number} is ready for review while the change is in build: convert it back to a draft on the forge; the change does not advance.` };
	if (state.unpushedUnknown !== undefined) return { next: `Which finished units are pushed is unknown (${untrusted(state.unpushedUnknown)}): fetch origin or run ${PUSH_TOOL}; the change does not advance.` };
	if (state.unpushedUnits.length > 0) return { next: `Push the finished units with ${PUSH_TOOL}.` };
	return undefined;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The question that names `finding:<key>` as a whole token, so `c9:1` never matches `finding:c9:10`. */
function questionOf(state: ChangeState, key: string): Question | undefined {
	const names = new RegExp(`finding:${escapeRegExp(key)}(?!\\d)`);
	return state.change.questions.find((q) => names.test(q.text));
}

function questionStep(state: ChangeState, q: Question, label: string): string | undefined {
	if (q.checked) return undefined;
	const subject = `question:${q.id}`;
	if (isSubject(subject) && openRequestFor(state.requests, subject) !== undefined) return `Wait for the answer to ${q.id}, which holds ${label}.`;
	return `${q.id} for ${label} was added to ## Questions but not sent: send it with spec_question { reask: "${q.id}" }.`;
}

function findingStep(state: ChangeState, o: UnresolvedFinding): string {
	const key = findingKey(o.comment, o.index);
	const label = `pull request finding ${key} (${o.finding.severity} ${o.finding.kind} at ${untrusted(o.finding.location)})`;
	const asked = o.finding.scope === "needs-decision" ? questionOf(state, key) : undefined;
	const question = asked === undefined ? undefined : questionStep(state, asked, label);
	if (question !== undefined) return question;
	return `The ${label} holds build: add a unit with unit_amend --add and the line "Fixes: ${fixReference(o)}", or rebut it with finding_rebut; the change does not advance.`;
}

/** Rule 18, once no unit is pending: the first unresolved change-level pull request finding. */
export function changeLevelStep(state: ChangeState, phase: string): Decision | undefined {
	if (phase !== BUILD_PHASE) return undefined;
	const open = changeLevelFindings(state.marked, answeredFindingKeys(state.change.questions, state.marked), state.change.units)[0];
	return open === undefined ? undefined : { next: findingStep(state, open) };
}
