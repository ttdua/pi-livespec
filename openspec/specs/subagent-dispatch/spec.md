# subagent-dispatch Specification

## Purpose

Defines how livespec dispatches role work to the subagent executor: capability-based executor detection, the dispatch, answer, packet and record tools, launch options, the post-launch check, the return contract and its handling, child questions, the `dispatch` record and the inline fallback.

## Requirements

### Requirement: Executor detection
The system SHALL look up the subagent executor service at each dispatch under `globalThis[Symbol.for("@ttdua/pi-subagents:service")]`, and only when nothing is published there, under the legacy key `globalThis[Symbol.for("@gotgenes/pi-subagents:service")]`. It SHALL treat the executor as capable only when `spawn`, `wait`, `resume`, `abort`, `childSession` and `getAgentType` are functions. Detection MUST NOT depend on the package name or version. With no capable executor, every role SHALL run inline.

#### Scenario: Capable executor
- **WHEN** the published service has `spawn`, `wait`, `resume`, `abort`, `childSession` and `getAgentType`
- **THEN** a dispatch launches a child through `spawn`

#### Scenario: Missing capability
- **WHEN** the published service has no `wait`
- **THEN** `subagent_dispatch` launches nothing and returns that the role runs inline, with the packet

#### Scenario: New service key
- **WHEN** a capable service is published only under `Symbol.for("@ttdua/pi-subagents:service")`
- **THEN** a dispatch launches a child through it

#### Scenario: Legacy service key
- **WHEN** a capable service is published only under `Symbol.for("@gotgenes/pi-subagents:service")`
- **THEN** a dispatch launches a child through it

#### Scenario: Both keys published
- **WHEN** different services are published under both keys
- **THEN** the service under `@ttdua/pi-subagents:service` is used

#### Scenario: Renamed package
- **WHEN** the service reports an `implementation` other than `@ttdua/pi-subagents` and has every required function
- **THEN** a dispatch launches a child

### Requirement: Dispatch tool
`subagent_dispatch` SHALL take a role (`scout`, `implementer`, `reviewer`, `verifier`), a unit id when the role or subject needs one, for `reviewer` a subject (`spec`, `plan`, `unit`, `change` or `persona:<name>`), and for `verifier` a finding reference `<aggregateRef>:<index>`, where `<aggregateRef>` is the `ref` of an aggregate `finding-summary` entry in the ledger. `subagent_packet` and `subagent_record` SHALL take the same finding reference for `verifier`. It SHALL build the packet (see `subagent-packets`), launch the role's agent, wait for its run, and return the interpreted result. `subagent_dispatch`, `subagent_packet` and `subagent_record` SHALL treat a `unit`, `subject` or `finding` given as the empty string as omitted. They SHALL ignore a non-empty `subject` given for a role other than `reviewer` and a non-empty `finding` given for a role other than `verifier`, without validating it, and SHALL start the tool result with one warning per ignored parameter that names the parameter, its value and the role that takes it; the run and its records SHALL be the same as for a call that omitted it. It MUST refuse, launching nothing, when the role is unknown, a `reviewer` call has no subject or an unknown subject, a needed unit id is missing, the unit does not exist, a `verifier` call has no finding reference or one that names no aggregate finding, or the call is made in a child session. It MUST refuse, launching nothing and naming the agent id, while the same target (role, unit, subject and finding reference) already has a `subagent_dispatch` or `subagent_answer` call in flight in this session, or has a pending question (see "Questions from a child") whose child the executor still knows. A child counts as known unless the executor's `getRecord` reports it unknown; a pending question whose child the executor no longer knows SHALL NOT block. `subagent_answer` MUST refuse in the same way while the target of the child it would resume has a call in flight. A `QUESTION` record of a verifier SHALL carry its finding reference, so a question matches only its own target. With no capable executor the role runs inline and this guard does not apply. The concurrent dispatches of `spec_review` are outside this guard. It MUST NOT write to the forge or the ledger before the child's run has settled. A verifier run SHALL be recorded as a `finding-summary` with `role: verifier`, the finding reference it verifies and its verdict. The tool and parameter descriptions SHALL state which role takes `unit`, `subject` and `finding`, and that a parameter the role does not take is omitted.

#### Scenario: Unit role without a unit
- **WHEN** `subagent_dispatch implementer` is called with no unit id
- **THEN** it refuses and says a unit id is required

#### Scenario: Called in a child
- **WHEN** `subagent_dispatch` is called in a child session
- **THEN** it refuses and says only the main session dispatches

#### Scenario: Verifier without a finding
- **WHEN** `subagent_dispatch verifier` is called with no finding reference
- **THEN** it refuses, launches nothing, and says a finding reference is required

#### Scenario: Verifier recorded
- **WHEN** the verifier of `finding-summary.change.review.1~a1b2c3d4:0` returns `DONE` with verdict `refuted`
- **THEN** a `finding-summary` entry with `role: verifier`, `verifies: finding-summary.change.review.1~a1b2c3d4:0` and verdict `refuted` is appended

#### Scenario: Empty parameters are omitted
- **WHEN** `subagent_dispatch` is called with role `scout`, unit `""`, subject `""` and finding `""`
- **THEN** it launches the scout as for `subagent_dispatch scout`, and the result carries no warning

#### Scenario: Subject for a role that takes none
- **WHEN** `subagent_dispatch` is called with role `scout` and subject `spec`
- **THEN** it launches the scout as for `subagent_dispatch scout`, and the result starts with a warning that subject `spec` was ignored because only `reviewer` takes a subject

#### Scenario: Finding for a role that takes none
- **WHEN** `subagent_packet` is called with role `implementer`, unit `U1` and finding `c1:0`
- **THEN** it returns the packet of `implementer U1`, starting with a warning that finding `c1:0` was ignored because only `verifier` takes a finding reference

#### Scenario: Ignored values are not validated
- **WHEN** `subagent_dispatch` is called with role `scout`, subject `vibes` and finding `nope`
- **THEN** it launches the scout as for `subagent_dispatch scout`, and the result starts with two warnings, one for subject `vibes` and one for finding `nope`

#### Scenario: Inline record with an ignored finding
- **WHEN** `subagent_record` is called with role `implementer`, unit `U1`, finding `c1:0` and a valid result
- **THEN** the appended `dispatch` entry's data equals the one of `subagent_record implementer U1` with no finding reference, and the result starts with a warning that finding `c1:0` was ignored

#### Scenario: Required parameters given empty
- **WHEN** `subagent_dispatch` is called with role `implementer` and unit `""`, or with role `verifier` and finding `""`
- **THEN** it refuses, launches nothing, and says a unit id, respectively a finding reference, is required

#### Scenario: Reviewer with an empty subject
- **WHEN** `subagent_dispatch` is called with role `reviewer` and subject `""`
- **THEN** it refuses, launches nothing, and says a reviewer needs a subject

#### Scenario: Second dispatch while one runs
- **WHEN** `subagent_dispatch implementer U2` is called while an earlier `subagent_dispatch implementer U2` call still waits on child `agent-1`
- **THEN** it refuses, launches nothing, and names `agent-1`

#### Scenario: Dispatch while a question waits
- **WHEN** U2's child `agent-1` has an unanswered `QUESTION` record and the executor still knows `agent-1`
- **THEN** `subagent_dispatch implementer U2` refuses, launches nothing, names `agent-1` and points to `subagent_answer`

#### Scenario: Stale question does not block
- **WHEN** U2's child `agent-1` has an unanswered `QUESTION` record and the executor no longer knows `agent-1`
- **THEN** `subagent_dispatch implementer U2` launches a new child

### Requirement: Role agents
The system SHALL launch the executor's agents by role name: `scout` → `scout`, `implementer` → `implementer`, `reviewer` → `reviewer`, `verifier` → `verifier`. It MUST NOT ship, register or edit agent files. When `getAgentType(name)` reports a source other than the executor's built-in, the system SHALL still launch it, warn once per session naming the agent and its file, and record the source in the dispatch record.

#### Scenario: User override used
- **WHEN** `getAgentType("implementer")` reports source `global` from `~/.pi/agent/agents/implementer.md`
- **THEN** the dispatch launches `implementer`, the session shows one warning naming that file, and the dispatch record holds `agentSource: global`

#### Scenario: Disabled role agent
- **WHEN** `getAgentType("reviewer")` returns `undefined`
- **THEN** the dispatch launches nothing and returns that the role runs inline because its agent is disabled

### Requirement: Launch options
Every launch SHALL pass `context: "fresh"`, `contextFiles: false`, `skills: { inherit: false, paths }` with the flow skill files of the role (see `subagent-packets`), `excludeExtensionPackages` with the effective isolation list, `cwd` (the lane worktree, the change worktree, or for the drift audit's scout a temporary worktree of the audited commit), `metadata`, `resultSchema` for the role and `questionSchema`. The question schema SHALL be the object `{ topic }`, where `topic` is required and one of `fact`, `scope`, `requirement`, `contract`, `acceptance`, `phase`, `files` and `other`, with no other property. `metadata` SHALL hold `owner: livespec`, `change` (`audit` for the drift audit's scout), `role`, `packet` (the packet hash), plus `unit`, `subject`, `lane` and `difficulty` when they apply. A launch MUST NOT pass `model` or `context: "fork"`.

#### Scenario: Implementer launch
- **WHEN** U3 with `Difficulty: medium` is dispatched to `implementer` in the change worktree `/w/c`
- **THEN** `spawn` receives `context` `fresh`, `contextFiles` `false`, `skills.inherit` `false`, `cwd` `/w/c`, metadata with `owner` `livespec`, `unit` `U3` and `difficulty` `medium`, a result schema, the question schema, thinking `medium`, and no `model`

#### Scenario: Audit scout launch
- **WHEN** `/livespec audit` dispatches its scout for audited commit `bbb`
- **THEN** `spawn` receives as `cwd` a temporary worktree checked out at `bbb`, metadata with `change` `audit`, and no `model`

### Requirement: Other flows excluded
The effective isolation list SHALL be every configured package (pi user and project settings) whose source matches a built-in pattern of a known other flow, plus the user config `isolation.excludePackages`, without duplicates. The built-in patterns SHALL cover at least the Superpowers package and pi-superspec. A user MUST NOT need to configure anything for a known flow to be excluded.

#### Scenario: Superpowers installed
- **WHEN** pi settings list `git:github.com/obra/superpowers`
- **THEN** every launch passes that exact source in `excludeExtensionPackages`

#### Scenario: Extra user exclusion
- **WHEN** the user config sets `isolation.excludePackages: ["npm:acme-flow"]` and no known flow is installed
- **THEN** every launch passes exactly `["npm:acme-flow"]`

### Requirement: Effort and model
The requested thinking level SHALL be the dispatched `Difficulty`: the unit's for unit roles; for change-level roles the highest unit `Difficulty`, or `medium` before units exist; for the drift audit's scout, which has no change, `low`. After each failed attempt of a unit, the dispatched level SHALL rise one step, to at most `high`, without changing the issue. The dispatch record (see `Dispatch record`) SHALL record the requested thinking and the `effectiveModel` and `effectiveThinking` reported for the child, so a router that changed them is visible.

#### Scenario: Raised after a failure
- **WHEN** U2 has `Difficulty: low` and one failed attempt
- **THEN** the next dispatch requests thinking `medium`, and U2's `Difficulty` line is unchanged

#### Scenario: Routed by another layer
- **WHEN** the dispatch requests thinking `low` and the child's `session-created` reports `effectiveThinking` `high` and `effectiveModel` `p/m`
- **THEN** the dispatch record holds requested `low`, effective `high` and model `p/m`

#### Scenario: Audit scout effort
- **WHEN** `/livespec audit` dispatches its scout
- **THEN** the launch requests thinking `low` and sets no model

### Requirement: Post-launch check
On `subagents:child:session-created` for the launch's agent id, the system SHALL compare the effective `context`, `cwd`, `inheritSkills`, `skillPaths` and `contextFiles` with the request, and check that the effective `excludedExtensionPackages` contains every requested package. On any mismatch it MUST abort the child through the service's `abort`, record the mismatch, and run the role inline for this dispatch, except that a `cwd` mismatch in a lane SHALL re-run the unit sequentially (see `parallel-lanes`). A launch whose `session-created` event does not arrive before its run settles SHALL count as a mismatch.

#### Scenario: Skills ignored by the executor
- **WHEN** `session-created` reports `inheritSkills` `true` for a launch that requested `false`
- **THEN** the child is aborted and the dispatch returns that the role runs inline, naming `inheritSkills`

#### Scenario: Exclusion ignored
- **WHEN** a launch requested `excludeExtensionPackages: ["git:github.com/obra/superpowers"]` and `session-created` reports an empty `excludedExtensionPackages`
- **THEN** the child is aborted and the dispatch returns that the role runs inline, naming `excludedExtensionPackages`

#### Scenario: Context forced to fork
- **WHEN** the role's agent file locks `context: fork` and `spawn` refuses the launch
- **THEN** the dispatch returns the executor's refusal and that the role runs inline

### Requirement: Return contract
Each role's result schema SHALL require `status` (`DONE`, `DONE_WITH_CONCERNS`, `BLOCKED` or `NEEDS_CONTEXT`), `notes`, `discoveries` and `sources_used` (source ids), and SHALL accept `reason` and `evidence`. `sources_used` SHALL list every required source of the packet and MAY list optional sources the child used; an optional source missing from it MUST NOT make the result invalid or incomplete. `implementer` SHALL also require `commits`; `reviewer` and `verifier` SHALL also require `findings` in the `review-findings` schema; `verifier` SHALL also require `verdict` (`confirmed` or `refuted`); `scout` SHALL also accept `verdicts`, a list of `{ key, verdict, reason }` with `verdict` `confirmed` or `refuted`, used by the drift audit. `BLOCKED` and `NEEDS_CONTEXT` MUST carry `reason` and `evidence`; the system SHALL treat a result without them as a missing result.

#### Scenario: Blocked without evidence
- **WHEN** a child submits `status: BLOCKED` with no `evidence`
- **THEN** the result is treated as missing and the retry rule applies

#### Scenario: Verifier without a verdict
- **WHEN** a verifier child submits `status: DONE` with no `verdict`
- **THEN** the result is invalid and the child may submit again

#### Scenario: Scout verdicts accepted
- **WHEN** a scout child submits `status: DONE` with `verdicts: [{ key: "dead-paths:x:src/**", verdict: "refuted", reason: "moved" }]`
- **THEN** the result passes the scout schema

#### Scenario: Core sources only
- **WHEN** a change reviewer's packet holds `records:decisions` and `records:dispatch-answers`, and its `DONE` result lists every required source but neither of them
- **THEN** the result is accepted on the first run, not returned to the child, and its `finding-summary` has `completed: true`

### Requirement: Result handling
The system SHALL handle a settled run as follows:
- a run with no usable structured result (`structuredResultError`, a result that fails the role's schema, an error, a crash or an abort not caused by the parent) SHALL be retried once: the system SHALL resume the same child with a message that names the reason and asks it to submit its result with the result tool. It MUST NOT launch a new child unless the executor refuses the resume or the resume fails; then it SHALL launch one new child with the identical packet, append a `dispatch` entry with status `RETRY` naming the old agent id, the new agent id and the reason once that child's run has settled, and state the respawn in the tool result. A fallback child that is aborted for a launch mismatch or cancelled leaves no `RETRY` record. At most one fallback respawn SHALL happen per dispatch: when the child being resumed was itself launched as a fallback (a `RETRY` record names it as `newAgentId`), a resume that is refused or fails SHALL mark the unit `BLOCKED` instead. A resume interrupted by the user's cancel SHALL end as cancelled, launching nothing and posting no `RETRY` record. If the retried run still has no usable result, the unit SHALL be `BLOCKED`. `subagent_answer` SHALL apply the same rule to the run it resumes;
- a result whose `sources_used` lacks a required source of the manifest SHALL be returned to the child once, naming the missing required ids; a second miss SHALL be `BLOCKED`, and the reason of the parent's `BLOCKED` record SHALL name the required ids still missing; an optional source missing from `sources_used` MUST NOT return the result or block the run;
- `NEEDS_CONTEXT` naming source ids SHALL make the parent add those sources and dispatch again, not counted as a failed attempt, at most 2 times per unit, then `spec_stuck`;
- `BLOCKED` with reason `missing-prerequisite` SHALL name `new_dependency` with the unit and the child's evidence (discovered-dependencies "New dependency tool"), or `spec_stuck` while the `discovered_deps` cap blocks, and MUST NOT count as a failed attempt;
- a claimed commit that is not reachable from the child's cwd HEAD, or a claim no receipt or commit supports, MUST NOT count as evidence.

#### Scenario: Missing required source
- **WHEN** an implementer result for U1 omits `answer:Q2`, a required source, from `sources_used`
- **THEN** the child is resumed once with a message naming `answer:Q2`; if the next result still omits it, U1 is `BLOCKED`

#### Scenario: Missing optional source
- **WHEN** a unit reviewer result omits `records:decisions`, an optional source, and lists every required source
- **THEN** the child is not resumed and the result is accepted

#### Scenario: Blocked reason names the omitted ids
- **WHEN** a change reviewer's result omits `file:specs/constraints.md` twice
- **THEN** the run is `BLOCKED` and the reason of its `finding-summary` names `file:specs/constraints.md`

#### Scenario: Needs context capped
- **WHEN** U1's child returns `NEEDS_CONTEXT` a third time
- **THEN** the parent calls `spec_stuck` for U1 instead of dispatching again

#### Scenario: Crash retried once
- **WHEN** the child `agent-1` ends its run with `error`, or with text only, and no structured result
- **THEN** `agent-1` is resumed once with a message that names the reason and asks for its result, no new child is spawned, and a second run without a result marks the unit `BLOCKED`

#### Scenario: Resumed child submits its result
- **WHEN** the child `agent-1` ends with text only, is resumed, and then submits a valid `DONE` result
- **THEN** the result is recorded with `agentId: agent-1`, and no `RETRY` record is posted

#### Scenario: Refused resume falls back to one new child
- **WHEN** the child `agent-1` ends with `error` and no structured result, and the executor refuses to resume it
- **THEN** exactly one new child `agent-2` is launched with a packet whose hash equals the first, a `dispatch` entry with status `RETRY` names `agent-1`, `agent-2` and the reason, the tool result says `agent-1` was replaced by `agent-2`, and a failure of `agent-2` marks the unit `BLOCKED`

#### Scenario: Missing result after an answer
- **WHEN** `subagent_answer agent-1 "<answer>"` resumes the child and its run ends with text only
- **THEN** `agent-1` is resumed again with a message asking for its result, and no new child is spawned

#### Scenario: One fallback respawn per dispatch
- **WHEN** U2 has a `RETRY` record from `agent-1` to `agent-2`, `agent-2` asks a question, `subagent_answer agent-2` resumes it, its run ends without a result, and the executor refuses to resume `agent-2`
- **THEN** no new child is spawned and U2 is `BLOCKED`

#### Scenario: Missing prerequisite opens the dependency gate
- **WHEN** U3's implementer returns `BLOCKED` with reason `missing-prerequisite` and `discovered_deps` is 0 of 2
- **THEN** the parent is told to run `new_dependency` for U3 with the child's evidence, and no attempt is counted for U3

#### Scenario: Missing prerequisite past the cap
- **WHEN** U3's implementer returns `BLOCKED` with reason `missing-prerequisite` and `discovered_deps` is 2 of 2
- **THEN** the parent is told to send a stuck report with `spec_stuck`

#### Scenario: Review round with many records does not block
- **WHEN** round 1 of a change review is dispatched for a change with 29 `decision` records and 14 parent answers, and the reviewer returns `DONE` listing only the required sources it was given
- **THEN** the first dispatch is accepted without a return, and its `finding-summary` has status `DONE` and `completed: true`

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

### Requirement: Inline fallback
`subagent_packet <role> [U<n>] [subject]` SHALL return the same packet a dispatch would build, without launching. When a role runs inline, the parent SHALL do the work in its own session with that packet and then call `subagent_record <role> [U<n>] [subject]` with the same result shape a child submits; `subagent_record` SHALL validate it against the role's schema and record it as `subagent_dispatch` does. The evidence (receipts, findings, dispatch records, ticks) MUST be the same as for a dispatched run. The drift audit's scout is the one exception: it has no change, so it does not run inline, and its items stay unconfirmed (see `drift-audit`).

#### Scenario: No executor
- **WHEN** no capable executor is present and the next step is the implementer for U1
- **THEN** the phase card says to run U1 inline with `subagent_packet implementer U1` and to finish with `subagent_record implementer U1`, and `unit_start`/`unit_finish` produce the same receipt as with a subagent

#### Scenario: Inline review recorded
- **WHEN** the parent reviews U1 inline and calls `subagent_record reviewer U1 unit` with one finding
- **THEN** a `finding-summary` entry is appended exactly as for a dispatched review

#### Scenario: Audit scout not inline
- **WHEN** `/livespec audit` runs with no capable executor
- **THEN** no `subagent_packet` step is suggested, and the heuristic items are reported unconfirmed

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
