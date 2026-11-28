// Pure answer guard for `subagent_answer`: budget, basis, stop order, then grounding. The first refusal wins.
// Reads facts only through `BasisFacts`; no I/O.
import { matchGlob } from "../core/glob.ts";
import type { BasisFacts } from "./answer-basis.ts";
import type { QuestionData } from "./records.ts";
import type { QuestionTopic } from "./roles.ts";

export type Basis = "fact" | `question:Q${number}` | `amend:${number}`;

export type AnswerCheckInput = {
	question: QuestionData;
	answer: string;
	basis?: string;
	phase: string | undefined;
	phases: string[];
	facts: BasisFacts;
	asked: number;
	budget: number;
};

type CheckName = "budget" | "basis" | "stop" | "grounding";

export type AnswerVerdict = { ok: true; basis: Basis } | { ok: false; check: CheckName; reason: string };

const CHECKS: ReadonlyArray<readonly [CheckName, (i: AnswerCheckInput) => string | undefined]> = [
	["budget", budgetCheck],
	["basis", basisCheck],
	["stop", stopCheck],
	["grounding", groundingCheck],
];

export function checkAnswer(i: AnswerCheckInput): AnswerVerdict {
	for (const [check, run] of CHECKS) {
		const reason = run(i);
		if (reason !== undefined) return { ok: false, check, reason };
	}
	return { ok: true, basis: resolvedBasis(i) };
}

/** The topic the checks use: `files` when the question asks to edit a path outside its unit's `Files`, else the recorded topic. */
export function effectiveTopic(question: QuestionData, unitFiles: string[] | undefined): QuestionTopic | undefined {
	if (question.unit === undefined) return question.topic;
	const outside = editedPaths(question.question).some((p) => !isCovered(p, unitFiles ?? []));
	return outside ? "files" : question.topic;
}

function budgetCheck(i: AnswerCheckInput): string | undefined {
	if (i.asked <= i.budget) return undefined;
	return `spec_stuck: ${i.asked} questions exceed the budget ${i.budget}; send a stuck report with spec_stuck, then stop the child with subagent_abort`;
}

function basisCheck(i: AnswerCheckInput): string | undefined {
	if (i.basis !== undefined && !isBasis(i.basis)) return `basis "${i.basis}" is not fact, question:Q<n> or amend:<n>`;
	const topic = topicOf(i);
	if (topic === "fact") return i.basis === undefined ? undefined : existsCheck(i, i.basis);
	if (topic === undefined) return i.basis === undefined ? "no topic: give a basis, fact, question:Q<n> or amend:<n>" : existsCheck(i, i.basis);
	if (i.basis === undefined || i.basis === "fact") return missingBasis(topic);
	return existsCheck(i, i.basis);
}

function missingBasis(topic: QuestionTopic): string {
	if (topic === "files") return "unit_amend: the question asks to change files outside the unit; raise it with unit_amend and answer with basis amend:<n>, ask spec_question and answer with basis question:Q<n>, or stop the child with subagent_abort";
	return `spec_question: topic ${topic} needs basis question:Q<n> of a checked question; ask spec_question first`;
}

function existsCheck(i: AnswerCheckInput, basis: string): string | undefined {
	if (basis === "fact") return undefined;
	if (basis.startsWith("question:")) {
		const id = basis.slice("question:".length);
		return i.facts.answeredQuestions.has(id) ? undefined : `spec_question: ${id} is not checked as answered; ask spec_question first`;
	}
	const unit = i.facts.approvedAmends.get(basis);
	if (unit !== undefined && unit === i.question.unit) return undefined;
	return `unit_amend: ${basis} is not an approved amendment of this question's unit; answer with an amendment of that unit`;
}

const STOP_START = /^(stop|abort|end)(?![\w-])/i;
const STOP_PHRASES = [/end this dispatch/i, /end the dispatch/i, /stop this dispatch/i, /do not edit anything/i, /status report only/i];
const BLOCKED_ORDER = /\b(?:with|report|return|status:?)\s+BLOCKED\b/;

function stopCheck(i: AnswerCheckInput): string | undefined {
	const order = sentences(i.answer).some((s) => STOP_START.test(s) || STOP_PHRASES.some((p) => p.test(s)) || BLOCKED_ORDER.test(s));
	return order ? "subagent_abort: the answer orders the child to stop or end; stop the child with subagent_abort instead of answering" : undefined;
}

function groundingCheck(i: AnswerCheckInput): string | undefined {
	return phaseReason(i) ?? editReason(i);
}

function phaseReason(i: AnswerCheckInput): string | undefined {
	const claimed = i.phases.find((p) => p !== i.phase && phaseClaim(p).test(i.answer));
	return claimed === undefined ? undefined : `grounding: the answer states phase ${claimed}, but the change is in ${i.phase ?? "no phase"}; correct the phase in the answer`;
}

function editReason(i: AnswerCheckInput): string | undefined {
	if (i.question.unit === undefined || resolvedBasis(i).startsWith("amend:")) return undefined;
	const files = i.facts.unitFiles(i.question.unit) ?? [];
	const outside = editedPaths(i.answer).find((p) => !isCovered(p, files));
	return outside === undefined ? undefined : `grounding: the answer tells the child to edit ${outside}, outside ${i.question.unit}'s Files; grant it with basis amend:<n> or drop the edit`;
}

/** Splits on `;`, `!`, `?`, newlines and `.` before whitespace or the end, so `src/b.ts` stays whole. */
function sentences(text: string): string[] {
	return text
		.split(/[;!?\n]|\.(?=\s|$)/)
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

const EDIT_VERB = /\b(edit|change|add|create|modify|write)\b/i;
const NEGATION = /\b(do not|don't)\s*$/i;

/** Path-shaped tokens named in sentences that tell the reader to edit; negated sentences name none. */
function editedPaths(text: string): string[] {
	return sentences(text).flatMap((s) => {
		const verb = EDIT_VERB.exec(s);
		if (verb === null || NEGATION.test(s.slice(0, verb.index))) return [];
		return s
			.split(/\s+/)
			.map((t) => t.replace(/^[`"'(]+|[`"'),:]+$/g, "").replace(TRAILING_PUNCTUATION, ""))
			.filter(isPathShaped);
	});
}

// Non-paths that look like paths. Each list is closed; a token must match a whole entry, case-insensitively.
/** Prose alternations written with a slash: `and/or`, `true/false`. */
const ALTERNATION_WORDS = new Set(["and/or", "either/or", "true/false", "yes/no", "on/off", "read/write", "input/output", "client/server", "before/after", "start/end", "open/close", "enable/disable"]);
/** .NET product names, which no file can be named as. `.js` names are left out: `express.js` and `chart.js` are real files. */
const PRODUCT_NAMES = new Set(["asp.net", "vb.net"]);
/** Latin abbreviations followed by a dot in prose. `e.ts` and `i.ts` remain paths. */
const ABBREVIATIONS = new Set(["e.g", "i.e"]);

const TRAILING_PUNCTUATION = /[,;:)?!.]+$/;

/** A path-shaped token: contains `/`, or is `name.ext` with an alphanumeric 1-5 char extension, minus the listed non-paths. */
function isPathShaped(raw: string): boolean {
	const token = raw.replace(TRAILING_PUNCTUATION, "");
	const lower = token.toLowerCase();
	if (token.includes("://") || /^[\d.]+$/.test(token)) return false;
	if (ALTERNATION_WORDS.has(lower) || PRODUCT_NAMES.has(lower) || ABBREVIATIONS.has(lower)) return false;
	return token.includes("/") || /^[\w-]+\.[A-Za-z0-9]{1,5}$/.test(token);
}

/** A path is covered when a `Files` entry names it, matches it as a glob, or is a directory entry (trailing `/`) containing it. */
function isCovered(path: string, files: string[]): boolean {
	return files.some((f) => f === path || (f.endsWith("/") && path.startsWith(f)) || matchGlob(f, path));
}

function phaseClaim(phase: string): RegExp {
	const id = phase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`\\b(?:phase is ${id}|${id} phase is active|in the ${id} phase|current phase is ${id})\\b`, "i");
}

function isBasis(value: string): value is Basis {
	return /^(fact|question:Q\d+|amend:\d+)$/.test(value);
}

function topicOf(i: AnswerCheckInput): QuestionTopic | undefined {
	const unitFiles = i.question.unit === undefined ? undefined : i.facts.unitFiles(i.question.unit);
	return effectiveTopic(i.question, unitFiles);
}

function resolvedBasis(i: AnswerCheckInput): Basis {
	return i.basis !== undefined && isBasis(i.basis) ? i.basis : "fact";
}
