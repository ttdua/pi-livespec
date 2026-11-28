## 1. Question topic on launch and record

Blocked by: none

- [x] 1.1 Add `QUESTION_SCHEMA` and `QuestionTopic` (`src/subagents/roles.ts`), pass `questionSchema` in `spawnOptions` (`src/subagents/launch.ts`), and add `questionSchema?` / `structuredQuestion?` to `SpawnOptionsLike` / `RecordLike` (`src/subagents/executor.ts`)
- [x] 1.2 `interpret` reads a valid `topic` from `structuredQuestion` (`src/subagents/result.ts`); `finish` stores it on the `QUESTION` entry (`src/subagents/dispatch.ts`, `src/subagents/records.ts` type)
- [x] 1.3 Protocol text asks for a `topic` and names the eight topics; `PROTOCOL_VERSION` 3 (`src/subagents/protocol.ts`)

## 2. Pure answer guard

Blocked by: 1

- [x] 2.1 `src/subagents/answer-guard.ts`: `checkAnswer` with the effective topic, then budget, basis, stop-order and grounding checks in that order, returning the effective basis or one refusal reason
- [x] 2.2 Unit tests covering every scenario of "Answer checks", "Effective topic", "Answer basis", "Stop orders refused", "Grounded answers" and "Question budget", including the six iroh-tunnel#268 answers and ordinary answers that must pass

## 3. Ledger readers and default pack

Blocked by: 1, 2

- [x] 3.1 `ABORTED` record type, its `isDispatchData` branch (`src/subagents/validate.ts`), its own `dispatchComment` id `.aborted.<agentId>`, and `NON_RUN_STATUSES`; `ANSWERED` gains `basis`; `questionsAsked(marked, agentId)` counting `QUESTION` records of one dispatch across `RETRY` links (`src/subagents/records.ts`); the seam `src/subagents/answer-basis.ts` with `basisFacts(state)` (answered questions, approved amendments, unit `Files`)
- [x] 3.2 `loops.child_questions: 3` in `src/packs/agent-skills.yaml` and `tests/fixtures/agent-skills.pack.json`; `child_questions` in `DERIVED_COUNTERS` (`src/engine/counters.ts`)

## 4. subagent_answer and the next step

Blocked by: 2, 3

- [x] 4.1 `subagent_answer` takes `basis`, runs `checkAnswer` before any write, and records `basis` on `ANSWERED` (`src/tools/subagent-answer.ts`)
- [x] 4.2 The pending question on the state carries `asked`, `overBudget` and `topic` (`Caps.childQuestions` filled in `src/hooks/card-input.ts` and `src/interaction/complete-validate.ts`); `childQuestion` routes by topic and says to send a stuck report when the budget is spent; the dispatch and `spec_review` question texts say the same (`src/engine/{snapshot,state-types,next-step}.ts`, `src/subagents/records.ts`, `src/tools/subagent-outcome.ts`, `src/review/stages.ts`)

## 5. subagent_abort

Blocked by: 3

- [ ] 5.1 `src/tools/subagent-abort.ts`: refusals (including the loop bound via `stuckSince`), in-flight claim, executor `abort`, one `ABORTED` entry; register in `src/tools/change-tools.ts`
- [ ] 5.2 Tests: stop a child, unknown id, not an attempt and no respawn, no forge write
