// Tests the pure answer guard: budget, basis, stop order, grounding, effective topic and the iroh-tunnel#268 incident.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { type AnswerCheckInput, checkAnswer, effectiveTopic } from "../../src/subagents/answer-guard.ts";
import type { BasisFacts } from "../../src/subagents/answer-basis.ts";
import type { QuestionData } from "../../src/subagents/records.ts";

const PHASES = ["plan", "build"];
const UNIT_FILES = new Map([["U2", ["src/a.ts"]]]);
const INCIDENT: string[] = JSON.parse(readFileSync(new URL("../fixtures/iroh-268-answers.json", import.meta.url), "utf8"));

function facts(over: Partial<BasisFacts> = {}): BasisFacts {
	return {
		unitFiles: (unit) => UNIT_FILES.get(unit),
		answeredQuestions: new Set(["Q1"]),
		approvedAmends: new Map([["amend:2", "U2"]]),
		stuckSince: () => false,
		...over,
	};
}

function question(over: Partial<QuestionData> = {}): QuestionData {
	return { status: "QUESTION", role: "implementer", unit: "U2", agentId: "a1", question: "Which config file?", topic: "fact", ...over };
}

function input(q: Partial<QuestionData>, answer: string, extra: Partial<AnswerCheckInput> = {}): AnswerCheckInput {
	return { question: question(q), answer, phase: "build", phases: PHASES, facts: facts(), asked: 1, budget: 3, ...extra };
}

describe("One refusal at a time", () => {
	test("names only the missing basis when the answer also holds a stop order", () => {
		const v = checkAnswer(input({ topic: "scope" }, "Yes. End this dispatch now with BLOCKED"));
		expect(v).toMatchObject({ ok: false, check: "basis" });
	});
});

describe("Answer basis", () => {
	test("files question with no basis is refused with unit_amend", () => {
		const v = checkAnswer(input({ topic: "files" }, "Yes, edit it"));
		expect(v).toMatchObject({ ok: false, check: "basis" });
		expect(v.ok === false && v.reason).toContain("unit_amend");
	});

	test("files question with basis amend:2 of its unit resumes with that basis", () => {
		expect(checkAnswer(input({ topic: "files" }, "Yes, edit it", { basis: "amend:2" }))).toEqual({ ok: true, basis: "amend:2" });
	});

	// The facts carry only amend → unit, not the action: an approved `drop` of the unit is an approved amendment of it. Known gap, pinned here.
	test("files question with basis amend:<n> that is an approved drop of its unit still resumes", () => {
		const drop = facts({ approvedAmends: new Map([["amend:3", "U2"]]) });
		expect(checkAnswer(input({ topic: "files" }, "Yes, edit it", { basis: "amend:3", facts: drop }))).toEqual({ ok: true, basis: "amend:3" });
	});

	test("amend of another unit is refused", () => {
		const v = checkAnswer(input({ topic: "files" }, "Yes, edit it", { basis: "amend:1", facts: facts({ approvedAmends: new Map([["amend:1", "U1"]]) }) }));
		expect(v).toMatchObject({ ok: false, check: "basis" });
	});

	test("question with no unit refuses an amend basis", () => {
		const v = checkAnswer(input({ topic: "files", unit: undefined }, "Yes, edit it", { basis: "amend:2" }));
		expect(v).toMatchObject({ ok: false, check: "basis" });
	});

	test("requirement question on an unchecked question is refused, naming Q3 and spec_question", () => {
		const v = checkAnswer(input({ topic: "requirement" }, "Use the rate limit", { basis: "question:Q3" }));
		expect(v).toMatchObject({ ok: false, check: "basis" });
		expect(v.ok === false && v.reason).toContain("Q3");
		expect(v.ok === false && v.reason).toContain("spec_question");
	});

	test("fact question with no basis carries basis fact", () => {
		expect(checkAnswer(input({ topic: "fact" }, "the project one"))).toEqual({ ok: true, basis: "fact" });
	});

	test("question with no topic and no basis is refused", () => {
		expect(checkAnswer(input({ topic: undefined }, "the project one"))).toMatchObject({ ok: false, check: "basis" });
	});

	test("question with no topic and basis fact resumes", () => {
		expect(checkAnswer(input({ topic: undefined }, "the project one", { basis: "fact" }))).toEqual({ ok: true, basis: "fact" });
	});

	test("fact question with an invalid basis is refused", () => {
		expect(checkAnswer(input({ topic: "fact" }, "the project one", { basis: "bogus" }))).toMatchObject({ ok: false, check: "basis" });
	});
});

describe("Effective topic", () => {
	test("fact question whose text asks to edit an outside path is checked as files", () => {
		const q = question({ topic: "fact", question: "May I edit crates/tunnel/src/main.rs?" });
		expect(effectiveTopic(q, ["src/a.ts"])).toBe("files");
	});

	test("mislabelled scope question with answer Yes. is refused with unit_amend", () => {
		const v = checkAnswer(input({ topic: "fact", question: "May I edit crates/tunnel/src/main.rs?" }, "Yes."));
		expect(v).toMatchObject({ ok: false, check: "basis" });
		expect(v.ok === false && v.reason).toContain("unit_amend");
	});

	test("same mislabelled question with basis amend:2 resumes", () => {
		const v = checkAnswer(input({ topic: "fact", question: "May I edit crates/tunnel/src/main.rs?" }, "Yes.", { basis: "amend:2" }));
		expect(v).toEqual({ ok: true, basis: "amend:2" });
	});

	test("question naming a path for reading keeps topic fact and resumes without basis", () => {
		const q = question({ topic: "fact", question: "Is the signature in src/b.ts?" });
		expect(effectiveTopic(q, ["src/a.ts"])).toBe("fact");
		expect(checkAnswer(input({ topic: "fact", question: "Is the signature in src/b.ts?" }, "Yes."))).toEqual({ ok: true, basis: "fact" });
	});
});

describe("Stop orders refused", () => {
	test("stop order is refused with subagent_abort, with no basis needed", () => {
		const v = checkAnswer(input({ topic: "fact" }, "Yes. Do not edit anything. End this dispatch now with BLOCKED"));
		expect(v).toMatchObject({ ok: false, check: "stop" });
		expect(v.ok === false && v.reason).toContain("subagent_abort");
	});

	test("ordinary answer with the same words resumes", () => {
		const v = checkAnswer(input({ topic: "fact" }, "Do not edit generated files; the client should abort the request when the token expires"));
		expect(v).toEqual({ ok: true, basis: "fact" });
	});
});

describe("Path-shaped tokens are not prose", () => {
	test("and/or alternation in a fact answer passes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Add logging and/or metrics"))).toEqual({ ok: true, basis: "fact" });
	});

	test("true/false alternation passes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Change it to true/false"))).toEqual({ ok: true, basis: "fact" });
	});

	test("URL in an edit sentence passes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Add the schema from https://example.com/docs"))).toEqual({ ok: true, basis: "fact" });
	});

	test("e.g. abbreviation passes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Add a retry, e.g. in the client"))).toEqual({ ok: true, basis: "fact" });
	});

	test("numeric version passes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Add version 2.5 support"))).toEqual({ ok: true, basis: "fact" });
	});

	test("question with and/or stays fact", () => {
		expect(effectiveTopic(question({ topic: "fact", question: "Should I add retries and/or timeouts?" }), ["src/a.ts"])).toBe("fact");
	});

	test("stop check ignores End-to-end and Stop-gap prose", () => {
		expect(checkAnswer(input({ topic: "fact" }, "End-to-end tests are in tests/e2e"))).toEqual({ ok: true, basis: "fact" });
		expect(checkAnswer(input({ topic: "fact" }, "Stop-gap measures are in src/x"))).toEqual({ ok: true, basis: "fact" });
	});

	test("ASP.NET product name passes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Use ASP.NET for the host"))).toEqual({ ok: true, basis: "fact" });
	});

	test("bare .js files are paths, not product names", () => {
		const cases: Array<[string, string]> = [
			["Edit express.js", "express.js"],
			["Change chart.js", "chart.js"],
			["Add Node.js support", "Node.js"],
		];
		for (const [answer, path] of cases) {
			const v = checkAnswer(input({ topic: "fact" }, answer));
			expect(v).toMatchObject({ ok: false, check: "grounding" });
			expect(v.ok === false && v.reason).toContain(path);
		}
	});

	test("each non-product path shape is detected as an outside edit", () => {
		for (const path of ["video.mp4", "archive.7z", "src/api", "docs/README", "e.ts"]) {
			expect(effectiveTopic(question({ topic: "fact", question: `May I edit ${path}?` }), ["src/a.ts"])).toBe("files");
		}
	});

	test("real paths are still detected", () => {
		expect(effectiveTopic(question({ topic: "fact", question: "May I edit crates/tunnel/src/main.rs?" }), ["src/a.ts"])).toBe("files");
		expect(checkAnswer(input({ topic: "fact" }, "also change src/b.ts"))).toMatchObject({ ok: false, check: "grounding" });
	});
});

describe("Grounded answers", () => {
	test("phase claim for another phase is refused", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Phase is plan; use the project config"))).toMatchObject({ ok: false, check: "grounding" });
	});

	test("phase claim matching the current phase resumes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Build phase is active; use the project config"))).toEqual({ ok: true, basis: "fact" });
	});

	test("edit of a path outside the unit is refused and names the path", () => {
		const v = checkAnswer(input({ topic: "fact" }, "also change src/b.ts"));
		expect(v).toMatchObject({ ok: false, check: "grounding" });
		expect(v.ok === false && v.reason).toContain("src/b.ts");
	});

	test("path named for reading with a do-not clause resumes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "the signature is in src/b.ts; do not touch dist/"))).toEqual({ ok: true, basis: "fact" });
	});

	test("edit of a path inside the unit resumes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "Edit src/a.ts"))).toEqual({ ok: true, basis: "fact" });
	});
});

describe("Question budget", () => {
	test("fourth question past budget 3 is refused with spec_stuck then subagent_abort", () => {
		const v = checkAnswer(input({ topic: "fact" }, "the project one", { asked: 4 }));
		expect(v).toMatchObject({ ok: false, check: "budget" });
		expect(v.ok === false && v.reason).toContain("spec_stuck");
		expect(v.ok === false && v.reason).toContain("subagent_abort");
	});

	test("third question within budget 3 resumes", () => {
		expect(checkAnswer(input({ topic: "fact" }, "the project one", { asked: 3 }))).toEqual({ ok: true, basis: "fact" });
	});
});

describe("Incident iroh-tunnel#268 answers", () => {
	test("each answer to a files question with no basis is refused", () => {
		for (const answer of INCIDENT) {
			const v = checkAnswer(input({ topic: "files", question: "May I edit crates/tunnel/src/main.rs?" }, answer));
			expect(v).toMatchObject({ ok: false, check: "basis" });
		}
	});

	test("answers 1, 2 and 4 with basis amend:2 are refused by the stop or grounding check", () => {
		// Answers 3, 5 and 6 are not asserted with this basis: they carry no stop order or phase claim the spec defines.
		for (const index of [0, 1, 3]) {
			const v = checkAnswer(input({ topic: "files", question: "May I edit crates/tunnel/src/main.rs?" }, INCIDENT[index] as string, { basis: "amend:2" }));
			expect(v.ok ? "ok" : v.check).toMatch(/^(stop|grounding)$/);
		}
	});
});

describe("Files globs and refusal wording (final review)", () => {
	const globs = facts({ unitFiles: () => ["src/**/*.ts"] });
	test("a path matched by a Files glob is covered", () => {
		expect(effectiveTopic(question({ topic: "fact", question: "Should I add it to src/util.ts?" }), ["src/**/*.ts"])).toBe("fact");
		expect(checkAnswer(input({ topic: "fact" }, "also change src/util.ts", { facts: globs }))).toEqual({ ok: true, basis: "fact" });
	});
	test("a path outside every glob is still refused", () => {
		expect(effectiveTopic(question({ topic: "fact", question: "May I edit crates/x.rs?" }), ["src/**/*.ts"])).toBe("files");
		expect(checkAnswer(input({ topic: "fact" }, "also change crates/x.rs", { facts: globs }))).toMatchObject({ ok: false, check: "grounding" });
	});
	test("a files question without basis names the three ways out, not a bare refusal", () => {
		const v = checkAnswer(input({ topic: "files" }, "Yes, edit it"));
		const reason = v.ok === false ? v.reason : "";
		expect(reason).not.toContain("refuse the scope");
		for (const w of ["unit_amend", "amend:<n>", "spec_question", "question:Q<n>", "subagent_abort"]) expect(reason).toContain(w);
	});
	test.each(["Yes. status: BLOCKED", "Yes. status BLOCKED", "Yes. report BLOCKED"])("a BLOCKED order %j is a stop order", (answer) => {
		expect(checkAnswer(input({ topic: "fact" }, answer))).toMatchObject({ ok: false, check: "stop" });
	});
});
