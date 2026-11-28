# Subagent answer guard Implementation Plan

> Executed via `/opsx-apply`, which chooses the executor.
> Spec reference: this change's `specs/` and `design.md`.

**Goal:** `subagent_answer` refuses scope decisions without a human basis, stop orders, ungrounded phase/file claims and answers past the question budget; `subagent_abort` stops a waiting child without a respawn.

**Architecture:** Launches pass a `questionSchema`; the child's `topic` is stored on the `QUESTION` ledger entry. A pure `checkAnswer` in `src/subagents/answer-guard.ts` decides; `subagent_answer` and the next-step rule feed it from the change state and ledger readers. Every new record is a `dispatch` ledger entry; no forge write is added.

**Tech Stack:** TypeScript, vitest, bun.

## Global Constraints

- No forge write, no new marker kind or comment type; new data goes on `dispatch` ledger entries only.
- Topics, exactly: `fact`, `scope`, `requirement`, `contract`, `acceptance`, `phase`, `files`, `other`.
- `loops.child_questions` default 3.
- Check order: budget, basis, stop order, grounding; first failure wins and nothing is written or resumed.
- Stored `QUESTION` entries without `topic` read as unknown topic.
- Run tests with `bun run test` (vitest); typecheck with `bunx tsc --noEmit`.

## Review Focus

- A factual answer that mentions paths or the words "abort"/"do not edit" for other reasons must pass (Task 2 tests "ordinary answers pass").
- A child with no `structuredQuestion` (older executor) must still be answerable with `basis: fact` (Task 4 test "older executor").
- A redispatch after `subagent_abort` must start a fresh budget (Task 4 test "fresh count after an abort").
- `subagent_abort` racing a `subagent_answer` on the same target must refuse (Task 5 test "in flight").
- A malformed `structuredQuestion` (wrong type, unknown topic) must be stored as no topic, not crash (Task 1 test "invalid topic ignored").

---

## Contracts

| Name | new / modified | Shape | public |
|---|---|---|---|
| `QuestionTopic` | new | `"fact" \| "scope" \| "requirement" \| "contract" \| "acceptance" \| "phase" \| "files" \| "other"` (`src/subagents/roles.ts`) | no |
| `QUESTION_SCHEMA` | new | `{ type: "object", properties: { topic: { type: "string", enum: QUESTION_TOPICS } }, required: ["topic"], additionalProperties: false }` | no |
| `SpawnOptionsLike.questionSchema` | modified | `questionSchema?: JsonSchema` | no |
| `RecordLike.structuredQuestion` | modified | `structuredQuestion?: unknown` | no |
| `ResultDecision` question | modified | `{ kind: "question"; text: string; topic?: QuestionTopic }` | no |
| `DispatchQuestionData` | modified | `QUESTION` gains `topic?: QuestionTopic`; `ANSWERED` gains `basis?: string`; new `{ status: "ABORTED"; role; unit?; subject?; finding?; agentId; attempt?; reason: string }` | no |
| `NON_RUN_STATUSES` | modified | adds `"ABORTED"` | no |
| `isDispatchData` | modified | accepts `ABORTED` with string `agentId`, string `reason`, optional string `finding` (`src/subagents/validate.ts`) | no |
| `dispatchComment` id for `ABORTED` | new | `dispatch.<scope>.<role>.<attempt ?? 0>.aborted.<agentId>` | no |
| `Basis` | new | `"fact" \| \`question:Q${number}\` \| \`amend:${number}\`` (`src/subagents/answer-guard.ts`) | no |
| `checkAnswer` | new | `(i: AnswerCheckInput) => { ok: true; basis: Basis } \| { ok: false; check: "budget" \| "basis" \| "stop" \| "grounding"; reason: string }` | no |
| `AnswerCheckInput` | new | `{ question: QuestionData; answer: string; basis?: string; phase: string \| undefined; phases: string[]; facts: BasisFacts; asked: number; budget: number }` | no |
| `effectiveTopic` | new | `(question: QuestionData, unitFiles: string[] \| undefined) => QuestionTopic \| undefined` (`answer-guard.ts`) | no |
| `questionsAsked` | new | `(marked: MarkedComment[], agentId: string) => number` (`records.ts`) | no |
| `BasisFacts` | new | `{ answeredQuestions: ReadonlySet<string>; approvedAmends: ReadonlyMap<string, string>; unitFiles(unit: string): string[] \| undefined; stuckSince(index: number): boolean }` (`index`: position in `state.marked`) (`src/subagents/answer-basis.ts`) | no |
| `basisFacts` | new | `(state: ChangeState) => BasisFacts`; the only reader of forge-backed facts for the guard, repointed by LS-12 #61/#62 | no |
| `Caps.childQuestions` / `SnapshotDeps.caps.childQuestions` | new | `childQuestions?: number \| undefined`, from `pack.loops.child_questions` in `src/hooks/card-input.ts` and `src/interaction/complete-validate.ts` | no |
| `PendingQuestion` | modified | adds `topic?: QuestionTopic` (`records.ts` `toPending`) | no |
| `ChangeState.subagents.pending` | modified | adds `asked: number`, `overBudget: boolean` and `topic?: QuestionTopic`; the snapshot computes `overBudget` from `pack.loops.child_questions ?? 3` | no |
| `subagent_answer` params | modified | `{ id: string; answer: string; basis?: string }`; description says the tool refuses scope answers without a basis, stop orders, ungrounded claims and answers past the budget | yes (agent tool) |
| `subagent_abort` | new | tool, params `{ id: string; reason: string }` | yes (agent tool) |
| `loops.child_questions` | new | number, default pack value `3` | yes (pack key) |
| `PROTOCOL_VERSION` | modified | `3` | no |

The three public entries are the ones the approved brainstorm and specs define; no other public change.

Internal additions during apply (recorded in apply.md "Contract deviations"):

| Name | new / modified | Shape | public |
|---|---|---|---|
| `AnswerVerdict` | new | the return union of `checkAnswer`, exported by name (`answer-guard.ts`) | no |
| `amendRequestSubjects` | new | `(marked: MarkedComment[]) => Map<string, Subject>` request id → `amend:<n>` subject, shared by `amendSubject` and `basisFacts` (`src/interaction/requests.ts`); reason: one source for amendment numbering | no |
| `stuckAfter` | new | `(marked, index: number) => boolean` (`answer-basis.ts`); `basisFacts.stuckSince` delegates to it; reason: the snapshot needs it without a full `ChangeState` | no |
| `latestQuestionIndex` | new | `(marked, agentId) => number` (`records.ts`), latest `QUESTION` of the RETRY chain | no |
| `questionRoute`, `DEFAULT_CHILD_QUESTIONS`, `childQuestionBudget` | new | one text helper for card, dispatch and `spec_review` question routing, and the single budget default (`src/subagents/question-route.ts`); reason: card and result texts disagreed | no |
| `ChangeState.subagents.pending` | modified | adds `stuckSent?: boolean` | no |
| `DispatchOutcome` question | modified | adds `topic?: QuestionTopic` and `overBudget?: true`; `overBudget` is set in the tool layer (`withBudget`), not in `finish`, which has no records | no |


---

## Task 1: Question topic on launch and record — implements 1

**Covers:** 1.1, 1.2, 1.3
**Difficulty:** Normal
**Blocked by:** none

**Files:**
- Modify: `src/subagents/roles.ts`, `src/subagents/launch.ts`, `src/subagents/executor.ts`, `src/subagents/result.ts`, `src/subagents/dispatch.ts`, `src/subagents/records.ts` (type only), `src/subagents/protocol.ts`
- Test: `tests/subagents/roles.test.ts`, `tests/subagents/dispatch.test.ts`, `tests/subagents/protocol.test.ts`, `tests/tools/subagent-dispatch.test.ts`

**Interfaces:** Produces `QuestionTopic`, `QUESTION_TOPICS`, `QUESTION_SCHEMA`, `isQuestionTopic(v: unknown): v is QuestionTopic`, `QUESTION.topic`.

- [ ] **Step 1:** Tests: `spawnOptions(...)` has `questionSchema` deep-equal `QUESTION_SCHEMA` with the eight topics (scenario "Implementer launch"); `interpret({ pendingQuestion: "Expand U2?", structuredQuestion: { topic: "files" } })` → `{ kind: "question", text: "Expand U2?", topic: "files" }`; with `structuredQuestion: { topic: "nope" }` or `42` or absent → no `topic`; dispatch harness with `records: [{ pendingQuestion: "Expand U2?", structuredQuestion: { topic: "files" } }]` → latest `dispatch` data has `topic: "files"` ("Topic recorded"); without `structuredQuestion` → no `topic` key ("Older executor"); protocol text contains `topic`, all eight topic names and "`fact`" with "only", and `PROTOCOL_VERSION` is 3 ("Question topic explained").
- [ ] **Step 2:** Run `bun run test tests/subagents tests/tools/subagent-dispatch.test.ts` → the new tests FAIL.
- [ ] **Step 3:** Implement. Protocol line under "When something is missing": call `ask_parent` with one specific question and a `topic` (list the eight); use `fact` only for a fact the parent can know, another topic for anything only the user decides. Update the existing `PROTOCOL_VERSION` assertion to 3.
- [ ] **Step 4:** Run the same tests and `bunx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `feat(subagents): question topic schema on launch and QUESTION record`.

---

## Task 2: Pure answer guard — implements 2

**Covers:** 2.1, 2.2
**Difficulty:** Hard
**Blocked by:** Task 1

**Files:**
- Create: `src/subagents/answer-guard.ts`, `src/subagents/answer-basis.ts` (the `BasisFacts` type only), `tests/subagents/answer-guard.test.ts`, `tests/fixtures/iroh-268-answers.json`

**Interfaces:** Consumes `QuestionTopic`, `QuestionData` (Task 1); `BasisFacts` type (declared here, implemented in Task 3; tests build it as a literal). Produces `Basis`, `AnswerCheckInput`, `checkAnswer`, `effectiveTopic`, and `BasisFacts` in `src/subagents/answer-basis.ts` (type only).

- [ ] **Step 1:** Fixture `tests/fixtures/iroh-268-answers.json`: the six answers verbatim from #67 Evidence, in order.
- [ ] **Step 2:** Tests, one per scenario, with a base input `{ phase: "build", phases: pack ids, facts: { unitFiles: U2→["src/a.ts"], answeredQuestions: {Q1}, approvedAmends: {amend:2→U2} }, asked: 1, budget: 3 }` and `question.unit = "U2"`:
  - "One refusal at a time": topic `scope`, no basis, answer with "End this dispatch" → `check: "basis"`.
  - Basis: `files` no basis → `basis`, reason contains `unit_amend`; `amend:2` → ok, `basis: "amend:2"`; `amend:1` (U1) → refused; question with no unit + `amend:2` → refused; `requirement` + `question:Q3` unchecked → reason contains `Q3` and `spec_question`; `fact` no basis → `basis: "fact"`; no topic no basis → refused, with `basis: "fact"` → ok; `fact` + `basis: "bogus"` → refused.
  - Effective topic: topic `fact`, text "May I edit crates/tunnel/src/main.rs?", answer "Yes." → `basis`, reason contains `unit_amend`; same with `amend:2` → ok; topic `fact`, text "Is the signature in src/b.ts?" → `effectiveTopic` is `fact`, answer without basis ok.
  - Stop: "Yes. Do not edit anything. End this dispatch now with BLOCKED" → `stop`, reason contains `subagent_abort`; "Do not edit generated files; the client should abort the request when the token expires" → ok.
  - Grounding: "Phase is plan; use the project config" → `grounding`; "Build phase is active; use the project config" → ok; "also change src/b.ts" → `grounding`, reason contains `src/b.ts`; "the signature is in src/b.ts; do not touch dist/" → ok; edit of `src/a.ts` → ok.
  - Budget: `asked: 4` → `budget`, reason contains `spec_stuck`; `asked: 3` → ok.
  - Incident: each fixture answer with topic `files`, no basis → refused; with `amend:2`, answers 1, 2 and 4 → refused by `stop` or `grounding`; answers 3, 5 and 6 are not asserted with that basis; say so in a test comment (they carry no stop order or phase claim the spec defines).
- [ ] **Step 3:** Run `bun run test tests/subagents/answer-guard.test.ts` → FAIL (module missing).
- [ ] **Step 4:** Implement `checkAnswer` per design D3 and D3a (`effectiveTopic` first, reusing the grounding edit-claim matcher on the question text): four small functions `budgetCheck`, `basisCheck`, `stopCheck`, `groundingCheck`, each `(i) => string | undefined`, run in that order. Sentences split on `.`, `;`, `!`, `?` and newlines. Refusal reasons name the fix: `spec_question` for `scope`/`requirement`/`contract`/`acceptance`/`other`/`phase`, `unit_amend` for `files`, `subagent_abort` for stop, `spec_stuck` then `subagent_abort` for budget.
- [ ] **Step 5:** Run tests → PASS; `bunx tsc --noEmit` → PASS.
- [ ] **Step 6:** Commit `feat(subagents): pure answer guard`.

---

## Task 3: Ledger readers and default pack — implements 3

**Covers:** 3.1, 3.2
**Difficulty:** Normal
**Blocked by:** Task 1, Task 2

**Files:**
- Modify: `src/subagents/records.ts`, `src/subagents/validate.ts`, `src/subagents/answer-basis.ts` (add `basisFacts`), `src/packs/agent-skills.yaml`, `tests/fixtures/agent-skills.pack.json`, `src/engine/counters.ts`
- Test: `tests/subagents/records.test.ts`, `tests/engine/pack-load.test.ts`, `tests/subagents/policy.test.ts` (uses the same fixture), `tests/engine/next-step.test.ts` (counter)

**Interfaces:** Consumes `DispatchQuestionData` (Task 1), `BasisFacts` type (Task 2). Produces `questionsAsked`, `basisFacts`, `ABORTED` in `NON_RUN_STATUSES`.

- [ ] **Step 1:** Tests: `isDispatchData` accepts `{ status: "ABORTED", role, agentId, reason }` and rejects it without `reason`; `dispatchComment` of an `ABORTED` record has id ending `.aborted.<agentId>` and differs from the attempt's run record id; `questionsAsked` counts three `QUESTION` records with the same id for agent `a1` as 3 (raw records, not `current()`), counts records of agent `a1` and of `a2` when a `RETRY` links `a1`→`a2` (both directions), and ignores agent `b1` of the same unit; `pendingQuestionOf(marked, "a1")` is undefined when the latest record of `a1` is `ABORTED`; `nextAttempt` ignores an `ABORTED` record ("Abort is not an attempt"); `basisFacts(state).approvedAmends` maps `amend:2`→`U2` for an approved `amendment` record whose request has subject `amend:2`, and omits a superseded or `changes_requested` one; `basisFacts(state).answeredQuestions` holds the checked questions only; `unitFiles("U2")` returns U2's `Files`, `unitFiles("U9")` undefined; `stuckSince(i)` is true only when an own stuck report `S<n>` follows position `i`; the default pack has `loops.child_questions` 3 and deep-equals the fixture; with a `counter` entry `child_questions` value 9, `nextStep(...).counters` has no `child_questions` ("Child questions is not a counter").
- [ ] **Step 2:** Run `bun run test tests/subagents/records.test.ts tests/engine` → FAIL.
- [ ] **Step 3:** Implement. `questionsAsked` iterates the raw `marked` list, keeping only entries that pass `isDispatchData`. Add `child_questions` to `DERIVED_COUNTERS`. `basisFacts` (in `answer-basis.ts`, with a header comment naming it the seam LS-12 #61/#62 repoint): `stuckSince` via `isStuckReport` from `src/engine/iterations.ts`; `answeredQuestions` from `state.change.questions` with `checked`; `unitFiles` from `state.change.units`; `approvedAmends` maps the own `amendment` marked comment's `request` id to its subject through `allRequests(marked)` and the `answer` records' `request.subject` (the same lookup `amendSubject` uses), and keeps it only when `validApproval` holds.
- [ ] **Step 4:** Run tests and `bunx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `feat(subagents): ABORTED record, question count and approved amendment readers`.

---

## Task 4: subagent_answer and the next step — implements 4

**Covers:** 4.1, 4.2
**Difficulty:** Hard
**Blocked by:** Task 2, Task 3

**Files:**
- Modify: `src/tools/subagent-answer.ts`, `src/engine/snapshot.ts`, `src/engine/state-types.ts`, `src/engine/next-step.ts`, `src/subagents/records.ts` (`PendingQuestion.topic`, `toPending`), `src/hooks/card-input.ts`, `src/interaction/complete-validate.ts`, `src/tools/subagent-outcome.ts`, `src/review/stages.ts`
- Test: `tests/tools/subagent-answer.test.ts`, `tests/engine/next-step.test.ts`, `tests/tools/subagent-dispatch.test.ts`

**Interfaces:** Consumes `checkAnswer`, `effectiveTopic`, `questionsAsked`, `basisFacts`. Produces `subagent_answer { id, answer, basis? }`, `pending.asked`, `pending.overBudget`, `pending.topic`.

- [ ] **Step 1:** Tests (harness from `tests/tools/subagent-helpers.ts`, records with `structuredQuestion`):
  - "Ask and answer" updated: topic `fact` → `ANSWERED` has `basis: "fact"`.
  - "Scope expansion without a basis": topic `files`, answer "Yes, edit it" → `isError`, marked count unchanged, `fake.resumed` empty, text contains `unit_amend`.
  - "Stop order refused" through the tool → refused, not resumed, text contains `subagent_abort`.
  - "Older executor": no `structuredQuestion`, no basis → refused; `basis: "fact"` → resumed.
  - "Fourth question": four `QUESTION` records for one agent (script four `pendingQuestion` records, answering the first three with `fact`) → fourth answer refused with `spec_stuck`; `cardState(h).step.next` contains `spec_stuck` and `subagent_abort`.
  - "Fresh count after an abort": after the budget is spent, append an `ABORTED` record (Task 5 not needed: write it with `dispatchComment` through the harness ledger), dispatch U1 again, new child asks a `fact` question → answered.
  - "Question for the user": topic `requirement` → `cardState(h).step.next` contains `spec_question` and `question:Q`; topic `files` → contains `unit_amend`; topic `fact` → contains `subagent_answer`.
  - Over budget, the `subagent_dispatch` result text for the pending question names `spec_stuck` (not "Answer it with subagent_answer").
- [ ] **Step 2:** Run `bun run test tests/tools/subagent-answer.test.ts tests/engine/next-step.test.ts` → FAIL.
- [ ] **Step 3:** Implement. In `runSubagentAnswer`, after the fresh read and before `answerRun`, build `AnswerCheckInput`: `phase` from `state.phase` (`kind: "ok"`), `phases` from `w.pack.phases`, `facts: basisFacts(state)` (no other forge-backed read), `asked = questionsAsked(state.marked, p.id)`, `budget = w.pack.loops.child_questions ?? 3`. On refusal return `refusal(TOOL, reason)`. Pass the effective basis to the `ANSWERED` record. Add `basis` to the tool parameters with a description naming the three forms; update the tool description (no longer "do not answer…" only: the tool refuses). `snapshot.ts` (add `childQuestions?: number` to `Caps` and `SnapshotDeps.caps`, filled in `card-input.ts:148` and `complete-validate.ts:30` from `pack.loops.child_questions`, and pass it to `deriveSubagents`) sets `pending.asked`, `pending.topic` and `pending.overBudget`; `childQuestion` returns the stuck step when `pending.overBudget`, else routes by `effectiveTopic` (design D6a). `outcomeBody` (`subagent-outcome.ts`) and the `spec_review` question line (`stages.ts`) name `spec_stuck` when the question is over budget: `DispatchOutcome` question gains `overBudget?: true`, set by `subagent_dispatch`/`subagent_answer` from `questionsAsked`.
- [ ] **Step 4:** Run the full suite `bun run test` and `bunx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `feat(subagents): subagent_answer enforces basis, stop, grounding and budget`.

---

## Task 5: subagent_abort — implements 5

**Covers:** 5.1, 5.2
**Difficulty:** Normal
**Blocked by:** Task 3

**Files:**
- Create: `src/tools/subagent-abort.ts`, `tests/tools/subagent-abort.test.ts`
- Modify: `src/tools/change-tools.ts`; `tests/tools/subagent-helpers.ts` (`subagentHarness` calls `registerSubagentAnswer(...)` directly: add `registerSubagentAbort(h.pi.api as never)` beside it)
- Test: also the child-session refusal test (`rg -l "CHILD_REFUSAL\|child session" tests/tools`)

**Interfaces:** Consumes `ABORTED` record type, `basisFacts` (`stuckSince`), `questionsAsked`, `pendingQuestionOf`, `claim`/`release`/`targetKey`, `findExecutor`/`knows`. Produces tool `subagent_abort { id, reason }`.

- [ ] **Step 1:** Tests: "No silent abort loop": abort child 1 of U1, dispatch U1 again, abort child 2 → refused with `spec_stuck`; after a stuck report comment is written, abort child 2 → ok. "Over-budget child needs a stuck report": fourth question pending, no stuck report → refused; "abort call throws": `service.abort` throws → `ABORTED` still appended and the text says the abort call failed. "Stop a child" → `fake.aborted` is `["agent-1"]`, one new `dispatch` entry `{ status: "ABORTED", agentId: "agent-1", reason }` in the ledger, `fake.spawned` length unchanged, `commentsOf("dispatch")` empty, `cardState(h).step.pendingChild` undefined; "Child the executor no longer knows" (`unknownIds: ["agent-1"]`) → `aborted` empty, entry appended; "Refusals": unknown id, empty reason, child session, target claimed with `claim(targetKey(...))` → `isError`, marked count unchanged; "Abort is not an attempt": after abort, `subagent_dispatch implementer U1` spawns with metadata attempt 1 and no `RETRY` entry.
- [ ] **Step 2:** Run `bun run test tests/tools/subagent-abort.test.ts` → FAIL.
- [ ] **Step 3:** Implement following `subagent-answer.ts`'s structure: `childRefusal`, empty-reason refusal, `changeOf`-style read of the pending question, `claim` the target key (refuse naming the running id), re-read under the claim, the loop bound (`questionsAsked > budget` or an `ABORTED` record of the same target, unless `basisFacts(state).stuckSince(position)`), `service.abort(id)` in a try/catch only when `findExecutor()` is ok and `knows(service, id)`, append via `recordDeps(w, issue)` / `dispatchComment`, `release` in `finally`. Register in `change-tools.ts` next to `registerSubagentAnswer`.
- [ ] **Step 4:** Run `bun run test` and `bunx tsc --noEmit` → PASS.
- [ ] **Step 5:** Commit `feat(subagents): subagent_abort stops a waiting child without a respawn`.

---

## Scenario → test

- subagent-dispatch / One refusal at a time → `tests/subagents/answer-guard.test.ts` "one refusal at a time"
- Scope expansion without a basis → `answer-guard.test.ts` "files without basis"; `tests/tools/subagent-answer.test.ts` "scope expansion without a basis"
- Scope expansion with an approved amendment → `answer-guard.test.ts` "amend basis"
- Amendment of another unit → `answer-guard.test.ts` "amend of another unit"
- Open question as basis → `answer-guard.test.ts` "unchecked question basis"
- Fact answered directly → `answer-guard.test.ts` "fact default basis"; `subagent-answer.test.ts` "ask and answer"
- Mislabelled scope question → `answer-guard.test.ts` "effective topic files"
- Question naming a path for reading → `answer-guard.test.ts` "effective topic stays fact"
- Unknown topic needs a basis → `answer-guard.test.ts` "unknown topic"; `subagent-answer.test.ts` "older executor"
- Stop order refused → `answer-guard.test.ts` "stop order"; `subagent-answer.test.ts` "stop order refused"
- Ordinary answer with the same words → `answer-guard.test.ts` "ordinary answers pass"
- Wrong phase refused → `answer-guard.test.ts` "wrong phase"
- Phase claim matching the state → `answer-guard.test.ts` "matching phase"
- Edit outside the unit → `answer-guard.test.ts` "edit outside unit"
- Path named for reading → `answer-guard.test.ts` "path for reading"
- Answers from the incident → `answer-guard.test.ts` "iroh-268 answers"
- Fourth question → `answer-guard.test.ts` "budget"; `subagent-answer.test.ts` "fourth question"
- Third question answered → `answer-guard.test.ts` "budget"
- Fresh count after an abort → `subagent-answer.test.ts` "fresh count after an abort"
- Stop a child → `tests/tools/subagent-abort.test.ts` "stop a child"
- Child the executor no longer knows → `subagent-abort.test.ts` "unknown to the executor"
- Refusals → `subagent-abort.test.ts` "refusals"
- No silent abort loop → `subagent-abort.test.ts` "no silent abort loop"
- Over-budget child needs a stuck report → `subagent-abort.test.ts` "over-budget child needs a stuck report"
- Abort is not an attempt → `subagent-abort.test.ts` "not an attempt"; `tests/subagents/records.test.ts` "ABORTED not an attempt"
- Ask and answer (modified) → `subagent-answer.test.ts` "ask and answer"
- Question for the user → `subagent-answer.test.ts` "question for the user" (next step by topic)
- Pending question on the card → `subagent-answer.test.ts` "pending question on the card"
- Topic recorded → `tests/tools/subagent-dispatch.test.ts` "topic recorded"
- Older executor → `subagent-dispatch.test.ts` "no structuredQuestion"
- Implementer launch → existing launch test in `tests/tools/subagent-dispatch.test.ts`, extended with `questionSchema`
- Audit scout launch → existing test, unchanged
- Discoveries reach the dependent unit / Marker kind registered / Audit scout writes no dispatch record / Retry record is not a result → existing tests, unchanged
- subagent-packets / Flow-neutral protocol, Optional sources explained → existing `tests/subagents/protocol.test.ts`
- Question topic explained → `protocol.test.ts` "question topic"
- flow-pack / Default pack loads, Default pack contents, Spot check → existing pack tests with the updated fixture and `loops.child_questions`
- flow-engine / Child questions is not a counter → `tests/engine/next-step.test.ts` (Task 3) "child_questions not a counter"; other Loop counters scenarios → existing `tests/engine` counter tests
- child-sessions / Guard in a child, No skills from livespec → existing tests; `subagent_abort` refusal → `subagent-abort.test.ts` "refusals"
