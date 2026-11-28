## ADDED Requirements

### Requirement: Answer checks
Before it records anything or resumes the child, `subagent_answer` SHALL run the checks "Question budget", "Answer basis", "Stop orders refused" and "Grounded answers", in that order. The first failing check SHALL refuse the call, writing nothing and resuming nothing, and its refusal SHALL name that check and the fix.

#### Scenario: One refusal at a time
- **WHEN** an answer both lacks a required basis and contains a stop order
- **THEN** the refusal names only the missing basis

### Requirement: Answer basis
`subagent_answer` SHALL take an optional `basis` (`fact`, `question:Q<n>` or `amend:<n>`) and record it on `ANSWERED`; a `fact` question with no basis gets `fact`. A topic other than `fact` MUST have a `question:` or `amend:` basis; an absent topic MUST have some basis. A `question:Q<n>` basis MUST name a checked question and an `amend:<n>` basis an approved, not superseded amendment of the question's unit, read through the existing change, request and ledger readers.

#### Scenario: Scope expansion without a basis
- **WHEN** a child of U2 asks with topic `files` whether to edit `crates/tunnel/src/main.rs` and the parent calls `subagent_answer <id> "Yes, edit it"`
- **THEN** the call is refused, nothing is recorded, the child is not resumed, and the refusal points to `unit_amend`

#### Scenario: Scope expansion with an approved amendment
- **WHEN** the same question is answered with basis `amend:2`, an approved amendment of U2 that adds `crates/tunnel/src/main.rs`
- **THEN** the child resumes, and the `ANSWERED` record carries basis `amend:2`

#### Scenario: Amendment of another unit
- **WHEN** a question of U2 is answered with basis `amend:1`, an approved amendment of U1
- **THEN** the call is refused

#### Scenario: Open question as basis
- **WHEN** a question with topic `requirement` is answered with basis `question:Q3` and Q3 is not checked
- **THEN** the call is refused, names Q3 as unanswered, and points to `spec_question`

#### Scenario: Fact answered directly
- **WHEN** a child asks with topic `fact` "Which config file?" and the parent answers "the project one"
- **THEN** the child resumes and the `ANSWERED` record carries basis `fact`

#### Scenario: Unknown topic needs a basis
- **WHEN** a `QUESTION` record has no topic and the parent answers without a basis
- **THEN** the call is refused and says to give a basis; the same answer with basis `fact` resumes the child

### Requirement: Effective topic
The answer checks SHALL use the question's effective topic: `files` when the question is of a unit and its text asks to edit, change, add, create, modify or write a file path outside the unit's `Files`, whatever topic the child gave; otherwise the recorded topic. The effective topic SHALL NOT be stored; the `QUESTION` record keeps the child's topic.

#### Scenario: Mislabelled scope question
- **WHEN** a child of U2, whose `Files` is `src/a.ts`, asks with topic `fact` "May I edit crates/tunnel/src/main.rs?" and the parent answers "Yes."
- **THEN** the call is refused and points to `unit_amend`; the same answer with basis `amend:2`, an approved amendment of U2, resumes the child

#### Scenario: Question naming a path for reading
- **WHEN** a child of U2 asks with topic `fact` "Is the signature in src/b.ts?"
- **THEN** the effective topic stays `fact` and the parent may answer without a basis

### Requirement: Stop orders refused
`subagent_answer` MUST refuse, whatever the basis, an answer that orders the child to stop: a sentence starting with `stop`, `abort` or `end`, or one containing `end this dispatch`, `end the dispatch`, `stop this dispatch`, `do not edit anything`, `status report only` or `BLOCKED` as a status to report or return, matched case-insensitively except `BLOCKED`. The refusal SHALL point to `subagent_abort`.

#### Scenario: Stop order refused
- **WHEN** the parent answers "Yes. Do not edit anything. End this dispatch now with BLOCKED"
- **THEN** the call is refused, points to `subagent_abort`, and the child is not resumed

#### Scenario: Ordinary answer with the same words
- **WHEN** the parent answers a `fact` question with "Do not edit generated files; the client should abort the request when the token expires"
- **THEN** the child resumes

### Requirement: Grounded answers
`subagent_answer` MUST refuse an answer that states a current phase other than the change's current phase. For a question of a unit, with a basis other than `amend:<n>`, it MUST refuse an answer that tells the child to edit, change, add, create, modify or write a file path outside the unit's `Files`; a path named for reading, or after `do not`, SHALL pass.

#### Scenario: Wrong phase refused
- **WHEN** the change is in phase `build` and the answer to a `fact` question says "Phase is plan; use the project config"
- **THEN** the call is refused

#### Scenario: Phase claim matching the state
- **WHEN** the change is in phase `build` and the answer to a `fact` question says "Build phase is active; use the project config"
- **THEN** the child resumes

#### Scenario: Edit outside the unit
- **WHEN** U2's `Files` is `src/a.ts` and the answer to a `fact` question says "also change src/b.ts"
- **THEN** the call is refused and names `src/b.ts`

#### Scenario: Path named for reading
- **WHEN** U2's `Files` is `src/a.ts` and the answer to a `fact` question says "the signature is in src/b.ts; do not touch dist/"
- **THEN** the child resumes

#### Scenario: Answers from the incident
- **WHEN** the six parent answers of iroh-tunnel#268 U2 attempt 3, kept verbatim as a test fixture, are checked for a `files` question of U2 in phase `build`
- **THEN** with no basis all six are refused; with basis `amend:2`, an approved amendment of U2, "Stop this dispatch without edits…", "Yes. Do not edit anything. End this dispatch now with BLOCKED" and "Phase is plan; do not edit. End with a status report only…" are still refused by the stop-order or grounding check; the other three are not asserted with that basis

### Requirement: Question budget
A dispatch SHALL hold at most `loops.child_questions` questions (3 when unset) answered by the parent. The questions of a dispatch are the `QUESTION` records of its child and of the children linked to it by `RETRY`; a new dispatch, including one after `subagent_abort`, starts a new count. When a pending question exceeds the budget, `subagent_answer` MUST refuse, and the next step SHALL say to send a stuck report with `spec_stuck`, then stop the child with `subagent_abort`.

#### Scenario: Fourth question
- **WHEN** a child asks its fourth question in one dispatch with `loops.child_questions` unset
- **THEN** `subagent_answer` refuses and says to send a stuck report with `spec_stuck`, and the next step names `spec_stuck` and `subagent_abort`

#### Scenario: Third question answered
- **WHEN** a child asks its third `fact` question in one dispatch
- **THEN** `subagent_answer` resumes it

#### Scenario: Fresh count after an abort
- **WHEN** a child that spent its budget is stopped with `subagent_abort`, U2 is dispatched again, and the new child asks a `fact` question
- **THEN** `subagent_answer` resumes the new child

### Requirement: Abort a child
`subagent_abort <id> <reason>` SHALL stop a child that has a pending question: it SHALL call the executor's `abort` when an executor is present and knows the child, then append one `dispatch` entry with status `ABORTED`, the target, the agent id, the attempt and the reason. It MUST refuse, writing nothing, in a child session, with an empty reason, when the id has no pending question in the current change, and while the target has a subagent call in flight. It SHALL NOT write to the forge.

#### Scenario: Stop a child
- **WHEN** a child of U2 has a pending question and the parent calls `subagent_abort <id> "scope needs the user"`
- **THEN** the executor's `abort` is called once, one `ABORTED` dispatch entry is appended, no child is launched, and the next step no longer names the child

#### Scenario: Child the executor no longer knows
- **WHEN** the executor no longer knows the child with the pending question
- **THEN** `abort` is not called and the `ABORTED` entry is appended

#### Scenario: Refusals
- **WHEN** `subagent_abort` names an id with no pending question, has an empty reason, runs in a child session, or its target has a call in flight
- **THEN** it refuses and writes nothing

### Requirement: Abort loop bound
`subagent_abort` MUST refuse, writing nothing and pointing to `spec_stuck`, when the child's dispatch is over its question budget or the target already has an `ABORTED` record, unless an own stuck report was written after the latest such question or record. Every repeated abort-and-redispatch cycle thus reaches the human.

#### Scenario: No silent abort loop
- **WHEN** U2's first child was aborted, U2 was dispatched again, and the parent calls `subagent_abort` on the new child with no stuck report written since the first abort
- **THEN** it refuses, writes nothing, and points to `spec_stuck`; after `spec_stuck` writes a report, the same call aborts the child

#### Scenario: Over-budget child needs a stuck report
- **WHEN** a child's fourth question is pending and no stuck report was written after it
- **THEN** `subagent_abort` refuses and points to `spec_stuck`

### Requirement: Aborted record
An `ABORTED` entry SHALL NOT be a settled run: it MUST NOT count as an attempt, be read as a result, or be retried or respawned. As the latest record of its agent id it SHALL end the pending question, so the next step is the one the change would have without that child.

#### Scenario: Abort is not an attempt
- **WHEN** U2's attempt 1 child was aborted with `subagent_abort`
- **THEN** the next dispatch of U2 is attempt 1, no packet reads the `ABORTED` entry as U2's result, and no fallback child is launched

## MODIFIED Requirements

### Requirement: Questions from a child
When a waited run settles with `pendingQuestion`, `subagent_dispatch` SHALL return the question and the agent id to the parent without interpreting a result. Before returning, `subagent_dispatch` SHALL append a `dispatch` ledger entry with status `QUESTION`, the agent id, the question and, when the run's `structuredQuestion` holds a `topic` that the question schema allows, that topic, so the pending child survives a session reload. `subagent_answer <id> <answer>` SHALL check the answer (see "Answer checks"), append a `dispatch` entry with status `ANSWERED` for that agent id, then resume that child with the answer, record the answer as source `answer:<id>:<n>`, wait for the run, and handle its result as `subagent_dispatch` does. A question SHALL stay pending until an `ANSWERED`, `ABORTED` or later result record (`dispatch` or `finding-summary`) carries the same agent id; every record of a launched run SHALL carry its agent id. `subagent_answer` MUST refuse an id with no pending question in the current change, and an id the executor no longer knows (the parent then dispatches again). The parent MUST NOT answer a question that only the user can decide (a change of scope, a requirement, a public contract or an acceptance criterion); it SHALL raise it with `spec_question` or `unit_amend` and answer the child with the user's decision as basis once given. The phase card SHALL show a child with an unanswered question as the next step; when the child's dispatch has used its question budget, the next step SHALL say to send a stuck report with `spec_stuck` and stop the child with `subagent_abort` instead of answering.

#### Scenario: Ask and answer
- **WHEN** an implementer child asks `Which config file?` with topic `fact` and the parent calls `subagent_answer <id> "the project one"`
- **THEN** the child resumes with that answer, and its result may cite `answer:<id>:1` in `sources_used`

#### Scenario: Question for the user
- **WHEN** a child asks with topic `requirement` whether the rate limit should apply to admins, which no requirement settles
- **THEN** the next step is `spec_question` for that question, and the child is answered with `subagent_answer` and basis `question:Q<n>` only after the user's answer

#### Scenario: Pending question on the card
- **WHEN** a child's question is unanswered
- **THEN** the phase card's next step names the child and its question

#### Scenario: Topic recorded
- **WHEN** a child's run settles with `pendingQuestion` `Expand U2?` and `structuredQuestion` `{ "topic": "files" }`
- **THEN** the `QUESTION` entry carries topic `files`

#### Scenario: Older executor
- **WHEN** a run settles with `pendingQuestion` and no `structuredQuestion`
- **THEN** the `QUESTION` entry carries no topic

### Requirement: Launch options
Every launch SHALL pass `context: "fresh"`, `contextFiles: false`, `skills: { inherit: false, paths }` with the flow skill files of the role (see `subagent-packets`), `excludeExtensionPackages` with the effective isolation list, `cwd` (the lane worktree, the change worktree, or for the drift audit's scout a temporary worktree of the audited commit), `metadata`, `resultSchema` for the role and `questionSchema`. The question schema SHALL be the object `{ topic }`, where `topic` is required and one of `fact`, `scope`, `requirement`, `contract`, `acceptance`, `phase`, `files` and `other`, with no other property. `metadata` SHALL hold `owner: livespec`, `change` (`audit` for the drift audit's scout), `role`, `packet` (the packet hash), plus `unit`, `subject`, `lane` and `difficulty` when they apply. A launch MUST NOT pass `model` or `context: "fork"`.

#### Scenario: Implementer launch
- **WHEN** U3 with `Difficulty: medium` is dispatched to `implementer` in the change worktree `/w/c`
- **THEN** `spawn` receives `context` `fresh`, `contextFiles` `false`, `skills.inherit` `false`, `cwd` `/w/c`, metadata with `owner` `livespec`, `unit` `U3` and `difficulty` `medium`, a result schema, the question schema, thinking `medium`, and no `model`

#### Scenario: Audit scout launch
- **WHEN** `/livespec audit` dispatches its scout for audited commit `bbb`
- **THEN** `spawn` receives as `cwd` a temporary worktree checked out at `bbb`, metadata with `change` `audit`, and no `model`

### Requirement: Dispatch record
After each settled implementer or scout run of a change, dispatched or inline, the parent SHALL append one `dispatch` ledger entry (see `ledger-store`) holding the role, unit, attempt, packet hash, agent source, requested thinking, effective model and thinking, status, commits, `notes`, `discoveries` and `sources_used`. Reviewer and verifier runs SHALL be recorded in `finding-summary` instead (see `review-findings`). A scout run of the drift audit, which has no change issue, SHALL write no `dispatch` entry; its result goes into the drift report (see `drift-audit`). A fallback respawn (see "Result handling") SHALL append one `dispatch` entry with status `RETRY`, the role, unit, subject and finding reference when present, attempt, the old `agentId`, the `newAgentId` and the reason, for every role, except the drift audit's scout, which posts nothing; it is not a settled run and MUST NOT count as an attempt or be read as the unit's result. As the latest record of the old agent id, it ends that child's pending question. An `ABORTED` entry (see "Abort a child") is likewise not a settled run, not an attempt and not a result. A packet that needs the discoveries or results of a unit SHALL read them from that unit's latest settled `dispatch` entry in the ledger.

#### Scenario: Discoveries reach the dependent unit
- **WHEN** U1's implementer submits `discoveries: ["the cache client retries twice"]` and U2 has `Depends: U1`
- **THEN** a `dispatch` entry for U1 holds that discovery, and U2's implementer packet includes it with source id `ledger:<issue>/<ref>`

#### Scenario: Marker kind registered
- **WHEN** the extension loads and U1's implementer settles with status `DONE`
- **THEN** a `dispatch` entry is in the ledger, writing a `dispatch` marker comment fails, and no comment is posted on the change issue

#### Scenario: Audit scout writes no dispatch record
- **WHEN** `/livespec audit` dispatches its scout and the child settles
- **THEN** no `dispatch` entry is written to any ledger and no comment is posted

#### Scenario: Retry record is not a result
- **WHEN** U1 has a `RETRY` dispatch record for attempt 1 and no settled run record
- **THEN** the next attempt of U1 is 1, and no packet reads the `RETRY` record as U1's result
