## Context

`subagent_answer` (`src/tools/subagent-answer.ts`) records `ANSWERED` and resumes the child with any text. A child's question reaches livespec as `RecordLike.pendingQuestion` (plain text) and is stored as a `QUESTION` `dispatch` ledger entry (`src/subagents/dispatch.ts` `finish`). pi-subagents (ttdua/pi-subagents#23, merged at `e2997a4`) now accepts `SpawnOptions.questionSchema` and reports the validated fields as `structuredQuestion` on the waited record. The executor already exposes `abort(id)`. This change must stay inside the ledger and the change model so LS-12 (#60 to #62) can move forge surfaces without touching it.

## Goals / Non-Goals

**Goals:**
- The four "Done when" checks of #67.
- One pure guard module that decides whether an answer is allowed, testable without an executor.

**Non-Goals:**
- Any forge write, comment type or card layout change.
- Changing `spec_question`, `unit_amend` or `spec_stuck`.

## Decisions

**D1. Question schema per launch.** `spawnOptions` adds `questionSchema: QUESTION_SCHEMA`, `{ type: object, properties: { topic: { enum: [fact, scope, requirement, contract, acceptance, phase, files, other] } }, required: [topic], additionalProperties: false }`, for every role. `SpawnOptionsLike` and `RecordLike` gain the optional `questionSchema` and `structuredQuestion`. An executor that ignores the option behaves as before; livespec never requires the field. Not added to the post-launch check: the executor reports no fact for it.

**D2. Topic on the record.** `interpret` returns `{ kind: "question", text, topic? }`, reading `topic` from `structuredQuestion` only when it is one of the eight values. `finish` stores `topic` on the `QUESTION` entry. An absent topic means unknown.

**D3. Guard module `src/subagents/answer-guard.ts`.** `checkAnswer(input: AnswerCheckInput): { ok: true; basis: Basis } | { ok: false; check; reason }`, pure; its input carries `facts: BasisFacts` (D4), the asked count and the budget (shapes in plan.md Contracts). Order: budget, basis, stop order, grounding. The first refusal wins, so a refusal names one fix.
- **Basis**: `fact` | `question:Q<n>` | `amend:<n>`. Topic `fact` → basis defaults to `fact`. Other topic → `question:`/`amend:` required. Unknown topic → any basis required, `fact` allowed (fallback for older executors). A `question:Q<n>` basis must be in `answeredQuestions`; an `amend:<n>` must be in `approvedAmends` with the question's unit; a question with no unit refuses an `amend:` basis. A basis does not prove the answer matches the decision; the reviewer sees both on the records.
- **Stop order**: split the answer into sentences; refuse a sentence whose first word is `stop`, `abort` or `end`, or one containing `end this dispatch`, `end the dispatch`, `stop this dispatch`, `do not edit anything` or `status report only` (case-insensitive), or the word `BLOCKED` (case-sensitive) after `with`, `report`, `return` or `status`. Checked whatever the basis. The six iroh-tunnel#268 answers live verbatim in a test fixture.
- **Grounding**: a phase claim is `phase is <id>`, `<id> phase is active`, `in the <id> phase` or `current phase is <id>` for a pack phase id; refused when `<id>` differs from the current phase. Edit claims: a sentence with `edit`, `change`, `add`, `create`, `modify` or `write` not preceded by `do not`/`don't`, naming a path-shaped token (contains `/`, or a `name.ext`) that is not in `unitFiles` and not under one of its directory entries. Checked only for a unit question with a basis other than `amend:<n>`, since an approved amendment changes `Files`.
- **Why a phrase list, not a classifier**: deterministic, offline and reviewable; the primary guard is the child's topic, the phrases are a net.

**D3a. Effective topic.** `checkAnswer` derives the topic it checks: `files` when the question text has an edit claim (the same edit-claim matcher grounding uses) on a path outside `unitFiles`, else the recorded topic. This closes a child mislabelling a scope question as `fact` when the parent's answer names no path ("Yes."). The record keeps the child's label for audit.

**D4. Basis readers, one seam.** `src/subagents/answer-basis.ts` is the only module that reads the forge-backed facts the guard needs: `answeredQuestions(state)`, `approvedAmends(marked)` and `unitFiles(state, unit)`, combined as `basisFacts(state): BasisFacts`. LS-12 #61 (gate and question answers by reaction) and #62 (units and questions leave the issue body) change where these facts live; they edit this one file and nothing in the guard. It also exposes `stuckSince(index)`: whether an own stuck report follows a record position, through the existing `isStuckReport` reader (`src/engine/iterations.ts`), which #61/#62 also move. `answeredQuestions` comes from `state.change.questions` with `checked: true` (the change model, not the issue text). `approvedAmends` comes from own `amendment` marked comments (forge, not ledger) with an approved, not superseded outcome, mapped to their request subject through `allRequests`. Both use the existing readers; no new parsing of issue or comment text.

**D5. Budget.** `asked` = the number of `QUESTION` entries, read from the raw records (a resumed child's questions share one id, so `current()` would keep only the latest), of the child's agent id plus every agent id linked to it by `RETRY` (`agentId` → `newAgentId`, followed both ways). A new dispatch launches a new chain, so an abort or a `NEEDS_CONTEXT` redispatch starts at zero. `ABORTED` is not an attempt, so the attempt cap does not bound abort-and-redispatch cycles; D6 does: a second abort of a target, or an abort of an over-budget child, needs a stuck report after it, so every repeated cycle reaches the human. `child_questions` is added to `DERIVED_COUNTERS` in `src/engine/counters.ts`, so a `counter` entry for it is ignored and it is never reported as a counter (flow-engine "Loop counters"). `budget` = `pack.loops.child_questions ?? 3`. The snapshot computes `pending.overBudget` from the pack cap, since next-step rules read only the state. When `asked > budget`, `subagent_answer` refuses with "send a stuck report with spec_stuck", the dispatch and `spec_review` result texts for that question say the same (`src/tools/subagent-outcome.ts`, `src/review/stages.ts`), and the `childQuestion` next-step rule says to send a stuck report with `spec_stuck`, then stop the child with `subagent_abort`, instead of "Answer it with subagent_answer".

**D6. `subagent_abort <id> <reason>`.** Refuses in a child session, with an empty reason, when the id has no pending question in the current change, and while the target has a call in flight. It claims the target key like `subagent_answer`, calls `service.abort(id)` when an executor is present and knows the child (a child it no longer knows is recorded anyway), and appends one `dispatch` entry `{ status: "ABORTED", role, unit?, subject?, finding?, agentId, attempt?, reason }`. `ABORTED` gets its own `isDispatchData` branch and the record id `dispatch.<scope>.<role>.<attempt>.aborted.<agentId>`, so it never supersedes the attempt's run record. It joins `NON_RUN_STATUSES`, so it is not an attempt and not a result; as the agent's latest record it ends the pending question. Nothing respawns because no settle loop runs. Loop bound: it refuses, pointing to `spec_stuck`, when the child is over budget or the target already has an `ABORTED` record, unless `facts.stuckSince(<position of the latest such record>)`. When `service.abort` throws, the tool still appends `ABORTED` (the question must end; the child cannot be resumed by livespec afterwards) and says the abort call failed. Scope: children with a pending question, the case from #67; a running child is stopped by cancelling its tool call, as today. Registered in `child-sessions` "Child resources" as a tool that refuses in a child.

**D6a. Next step by topic.** `pending.topic` lets `childQuestion` route: effective topic `fact` → "Answer it with subagent_answer"; `files` → "raise it with unit_amend, then answer with basis amend:<n>"; other topics or unknown → "raise it with spec_question, then answer with basis question:Q<n>".

**D7. Answer record.** `ANSWERED` gains `basis`. The resume message stays the answer text.

**D8. Protocol.** "When something is missing" adds: give `ask_parent` a `topic`; use `fact` only for facts the parent can know, and the other topics for anything only the user decides. `PROTOCOL_VERSION` goes to 3.

## Risks / Trade-offs

- [A child labels a scope question `fact`] → the stop and grounding checks still run; the reviewer sees `topic` and `basis` on the records.
- [Phrase list refuses a legitimate answer] → `stop`/`abort`/`end` match only as the first word of a sentence; the refusal names the phrase so the parent can rephrase. Tests include ordinary answers that must pass.
- [Old executor] → topic unknown, so every answer needs a declared `basis`; one extra parameter, no loss of function.
- [Budget counts across a respawn] → intentional: a respawn is the same dispatch.

## Migration Plan

None: new fields are optional on read; stored `QUESTION` entries without `topic` are read as unknown topic.

## Open Questions

None.
