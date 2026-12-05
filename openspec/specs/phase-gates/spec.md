# phase-gates Specification

## Purpose

Defines `spec_gate` and `registerGate`: per-phase self and human gates, the review payload a human sees, waivable checks, the plugin-written `gate` comment, and how gate outcomes move or keep the phase.

## Requirements

### Requirement: Gate tool
`spec_gate <target>` SHALL accept the current phase id or a gate registered with `registerGate(name, { checks, options })`. It SHALL run that phase's or gate's checks, including its gate-only checks, before it evaluates the refusals below, then:
- for a `self` gate, pass when every check passes, unless "Self gate escalation" sends it to the human;
- for a `human` gate, post its gate comment ("Prose gate comment", "Gate surface") with the briefing the agent passed as the `briefing` parameter, and ask in session in parallel as approver-adapters "Answer on the forge" defines.

For a target whose gate is `human`, the `briefing` parameter SHALL be required, and `spec_gate` SHALL validate its shape (request-briefing "Briefing validation and storage") before it runs any check, asks any question or evaluates the refusals below. Its `recommended` choice, when set, MUST be one the request offers; `approve` MUST NOT be recommended while a waivable check fails, which SHALL be refused after the checks run. For a `self` gate the parameter SHALL be ignored, valid or not, unless the gate escalates ("Self gate escalation"). A proposer tool SHALL require a briefing with `recommended` and `rationale` and SHALL refuse without one, naming `briefing`, before it writes or sends anything. Scenarios in any spec that run `spec_gate` on a human gate SHALL be read as passing a valid briefing unless they say otherwise.

A named gate SHALL always be a `human` gate and MUST NOT move the phase, except through an effect it registers. Its `options` SHALL be offered to the human after the `waive` option, and the chosen option id SHALL be recorded as the gate result's `choice`. Choosing a named gate's option MUST NOT waive a failing check.

A named gate MAY name a `proposer` tool; `spec_gate` for such a gate MUST refuse and name that tool, which sends the request itself with its drafts and may offer a subset of its options. A gate with a proposer SHALL NOT be bound to HEAD or to the issue body: neither the request nor its validation refuses on a dirty tree, a moved HEAD or a changed body, and its validator checks the forge state it depends on instead. A named gate MAY register a validator with `registerGateValidator(name, fn)`, which completion SHALL run when it validates an answer and which supersedes the answer when it returns a reason. A named gate MAY register effects with `registerGateEffect(name, fn)`; completion SHALL run them, in registration order, only for a valid answer with outcome `approved` or `approved_with_notes`, before the `gate` comment is written. Each effect MUST be skippable when already applied, so a completion left applying can be finished again.

It MUST refuse, writing nothing, when:
- the target is neither the current phase nor a registered named gate;
- the phase gate is `none`;
- a blocking question is open;
- a stuck report is unanswered;
- the iteration cap blocks, as questions-and-stuck "Iteration cap" defines it;
- the change is parked, unless the target is `new-dependency` or `initiative`;
- a request for the same subject is pending;
- the gate is `human` and "Gate surface" refuses it (forge not writable, or another prose gate pending on the same issue or pull request);
- the working tree is dirty;
- a check that is not waivable fails.

For the `define` and `review` targets whose phase lists the `behavior-change` check, that check is the one exception: `spec_gate` SHALL evaluate the refusals above with the `behavior-change` results left out, and only when none applies MAY it write the agent's `decision` records of durable-doc-checks "Behavior conclusion at the gate". It SHALL then run the checks again, `behavior-change` included, and refuse without sending the gate request when one that is not waivable fails. `spec_gate` SHALL accept the `behavior` parameter of that requirement for every target and validate its shape before any check, with the briefing.

#### Scenario: Blocking question keeps the gate closed
- **WHEN** Q1 is an open blocking question and `spec_gate define` runs
- **THEN** the tool refuses, names Q1, and requests nothing

#### Scenario: Failing check that is not waivable
- **WHEN** `spec-format` fails in define and `spec_gate define` runs
- **THEN** the tool refuses and names the failing check

#### Scenario: Gate-only check runs at the gate
- **WHEN** the change is in `plan`, `verify-red-on-base` has not run in this session, and `spec_gate plan` runs
- **THEN** `verify-red-on-base` runs before the refusals are evaluated, and its results are in the gate request's review payload

#### Scenario: Forge answer completed without rerunning gate-only checks
- **WHEN** a `plan` gate comment was posted after `verify-red-on-base` passed, and a new session completes a writer's 👍 on it with HEAD and the issue unchanged
- **THEN** the answer is valid, the plan gate is approved, and no unit's `Verify` runs during the completion

#### Scenario: Self gate
- **WHEN** the change is in `shape`, whose gate is `self`, and `spec_gate shape` runs
- **THEN** a `gate` comment with `by: livespec` and outcome `approved` is written and the change moves to `define`

#### Scenario: Registered gate
- **WHEN** a test registers gate `custom-gate` with no checks and `spec_gate custom-gate` is approved
- **THEN** a `gate` comment for `custom-gate` is written and the phase does not move

#### Scenario: Named gate option recorded
- **WHEN** a test registers gate `custom-gate` with option `accept`, its checks pass, and the human chooses `accept`
- **THEN** the `gate` comment for `custom-gate` records choice `accept` and no waivers

#### Scenario: Named gate option does not waive
- **WHEN** a test registers gate `custom-gate` with option `accept` and waivable check `size-limits`, `size-limits` fails, and the human chooses `accept`
- **THEN** the `gate` comment is marked `superseded` with no waivers and the tool says to choose `waive`

#### Scenario: Gate with a proposer
- **WHEN** a test registers gate `initiative` with proposer `initiative_propose` and `spec_gate initiative` runs
- **THEN** the tool refuses, names `initiative_propose`, and requests nothing

#### Scenario: Gate effect runs once before the result
- **WHEN** a test registers an effect for gate `new-dependency` and an approved answer is completed twice after a crash between the effect and the `gate` comment
- **THEN** the effect's write happens once and one `gate` comment is written after it

#### Scenario: Proposer gate survives work in progress
- **WHEN** `new_dependency` sends its request with uncommitted lane edits, and before the answer a unit is ticked and HEAD moves
- **THEN** the request is sent, and the approved answer is valid

#### Scenario: Parked change refuses the plan gate
- **WHEN** the change is parked and `spec_gate plan` runs
- **THEN** the tool refuses, names the parked state, and requests nothing

#### Scenario: Forge answer on a parked change
- **WHEN** the change is parked and a writer's 👍 answers a `plan` gate comment posted before the park
- **THEN** the answer is recorded as superseded and the phase does not move

#### Scenario: Validator supersedes
- **WHEN** gate `initiative` has a validator that returns a reason, and an approved answer is completed
- **THEN** the answer is recorded as superseded with that reason and no effect runs

#### Scenario: No effect on changes requested
- **WHEN** the `new-dependency` request is answered with `changes`
- **THEN** no registered effect runs

#### Scenario: Bad behavior shape on another target
- **WHEN** `spec_gate plan` runs with a `behavior` entry whose outcome is `maybe`
- **THEN** the tool refuses naming `behavior`, runs no check, and writes nothing

#### Scenario: Behavior answer before a refusal
- **WHEN** `spec_gate define` runs with no other refusal and one behavior item, with `behavior` concluding it `changed`
- **THEN** the agent `decision` record is written, the tool refuses naming `behavior-change`, and no `gate:define` request is sent

#### Scenario: Human gate without a briefing
- **WHEN** `spec_gate define` runs without `briefing`
- **THEN** the tool refuses, names `briefing`, runs no check, asks nothing and sends no request

#### Scenario: Self gate ignores the briefing
- **WHEN** the change is in `shape` and `spec_gate shape` runs without `briefing`, or with a `briefing` whose `summary` is empty
- **THEN** the self gate passes as before

#### Scenario: Approve not recommended while a check must be waived
- **WHEN** waivable check `size-limits` fails at `plan` and `spec_gate plan` runs with a briefing recommending `approve`
- **THEN** the tool refuses, says to recommend `waive` or another action, and sends no request

#### Scenario: Proposer briefing
- **WHEN** `initiative_propose` runs with valid drafts and a briefing recommending `approve`
- **THEN** the `initiative` request carries that briefing, and without a briefing the tool refuses, names `briefing`, and sends nothing

### Requirement: Gate review payload
Every gate request SHALL carry the content the human reviews for that phase, in the dialog for in-session and in the gate comment for forge ("Prose gate comment"):
- **define:** the `Capabilities` line, the `Product impact` line, the Proposal (or its start, with a link to the issue), the stat and files of `git diff <Base>..HEAD -- specs/`, and, when the change has behavior items, "Behavior conclusions (please check)" with one line per item (in a gate comment, one findings row each): capability, outcome, source, rationale (neutralised) and the number of files;
- **plan:** each unit's id, title, `Difficulty`, `Tags` and `Covers`, with the reason of each decision record and any `agent_additions`;
- **ship:** the `## Durable docs` table, plus the review result when a later spec registers it.

Later specs SHALL be able to add payload for a phase through `registerGatePayload`.

#### Scenario: Plan payload
- **WHEN** `spec_gate plan` sends a forge gate for units U1 (`high`, `[security]`) and U2 (`low`, `[]`)
- **THEN** the gate comment lists both units with their `Difficulty`, `Tags` and `Covers` and the reasons of their decision records

#### Scenario: Define payload
- **WHEN** `spec_gate define` sends an in-session request
- **THEN** the dialog text includes the `Capabilities` and `Product impact` lines and the changed spec files

#### Scenario: Behavior conclusions listed
- **WHEN** `spec_gate define` sends a forge gate after concluding `rate-limit` and `forge-read` `unchanged` with rationales
- **THEN** the gate comment's findings table, before the briefing, holds one `F<n>` row each for `rate-limit` and `forge-read` naming `unchanged`, `agent` and the rationale

#### Scenario: No behavior section without items
- **WHEN** `spec_gate define` sends a request for a change with no behavior item
- **THEN** the payload has no "Behavior conclusions" section

#### Scenario: Ship confirmation items shown
- **WHEN** the ship gate payload has two "Needs your confirmation" items
- **THEN** the gate comment lists both as `F<n>` rows outside the collapsed `<details>` block

### Requirement: Waivable checks
`registerCheck(name, fn, { waivable: true })` SHALL mark a check as waivable. When only waivable checks fail at a human gate, the request MUST offer a `waive` option, and the human MAY waive them in the same answer: in session by choosing `waive`, on the forge by a 👍 on a gate whose recommendation is `waive`. A plain approve MUST NOT pass a gate with a failing waivable check. Waived checks SHALL be listed in the gate result's `waivers`. A check waived by the phase's valid gate result MUST NOT hold the next step: the approved gate then moves the change as "Gate outcomes" says, so it moves to the successor except at `ship`, unless a rule earlier in "Next step precedence" holds it. A `self` gate MUST NOT pass with a failing check, waivable or not; when a waivable check fails at a phase that "Self gate escalation" covers, the gate SHALL escalate to the human instead of refusing.

#### Scenario: Waive at the gate
- **WHEN** a test registers waivable check `size-limits` for `plan`, it fails, and the human chooses `waive`
- **THEN** the gate is approved, its result lists `size-limits` under `waivers`, and the change moves to `build`

#### Scenario: Waive by reaction
- **WHEN** `size-limits` fails at `plan`, the gate's briefing recommends `waive`, and a writer adds 👍 to the gate comment
- **THEN** the gate is approved with choice `waive` and `size-limits` under `waivers`

#### Scenario: Waived ship gate stays in ship
- **WHEN** a test registers waivable check `size-limits` for `ship`, it fails, and the human chooses `waive` at the ship gate
- **THEN** the gate is approved with `size-limits` under `waivers`, the change stays in `ship`, and the next step says to run `change_ship`

#### Scenario: Approve without waiving
- **WHEN** a waivable check fails and the human approves in session without choosing `waive`
- **THEN** the answer is superseded with a reason saying the failing check must be waived

### Requirement: Gate comment
On completion, the plugin SHALL write a gate result record, a `gate-result` ledger entry (see ledger-store "Gate records"), with:
- request;
- phase or gate name;
- outcome, choice and notes;
- by, at and adapter;
- `head_sha`, the commit the request saw;
- waivers;
- for the plan gate, the locked digests, the agent-skills commit, and the `requirements` and `requirement_scope` the request recorded;
- for a human gate, the gate comment's id;
- for a forge answer, the reply comment ids and the item ids they pointed at.

Only a `gate-result` entry SHALL count as a gate result: one written by a passing self gate (`by: livespec`), or one written after an approver answer whose gate comment is settled to the matching state ("Gate settlement"). A result whose gate comment is not settled reads as applying, and the next poll or livespec tool SHALL settle it, except as "Unrecoverable gate comment" says. A gate request posted before prose gates, as an own `request` comment, SHALL keep its old lifecycle: its answer is an own `answer` comment, and its result an own `gate` comment with a `yaml` block. An own `gate` comment with a `yaml` block SHALL count as a gate result. In every spec, "the `gate` comment" of a gate, quoted with the kind in code, SHALL be read as its gate result record, while the unquoted "gate comment" always means the posted prose comment.

At completion, the plugin MUST re-check what the human saw:
- HEAD equals the request's `head_sha`;
- the gate digest of the issue body (without the status note region and the `## Changelog` section) is unchanged;
- the refusal conditions of the gate tool still do not hold, ignoring the request being completed, so an answer read while the working tree is dirty is superseded.

These checks run once, when the answer is recorded. When any check fails, the result MUST be marked `superseded`, nothing advances, and the gate must be requested again. Completion MUST write its effects before the result, and a recorded answer whose effects were partly applied MUST be finished without being validated again.

#### Scenario: Plan gate locks digests
- **WHEN** the plan gate is approved with units U1 and U2
- **THEN** the plan `gate-result` entry lists the digests of U1 and U2, the active agent-skills commit and the requirement baseline

#### Scenario: HEAD moved before the answer
- **WHEN** a forge approval is read in the same poll as a new commit on the branch
- **THEN** the gate result is marked `superseded`, the phase does not move, and the next step asks to request the gate again

#### Scenario: Forge approval completes
- **WHEN** the only pending gate is `define`, nothing changed since it was posted, and a writer adds 👍 to its gate comment
- **THEN** the gate is approved, not superseded, the change moves to `plan`, and no `gate` or `answer` comment is posted

#### Scenario: Issue edited before the answer
- **WHEN** a define gate is pending, someone edits `## What changes` on the web without a new commit, and a writer then adds 👍
- **THEN** the gate comment is settled `⚪ superseded` and the change stays in `define`

#### Scenario: Dirty tree when the answer is read
- **WHEN** a define gate is pending, the working tree has uncommitted changes, and a writer adds 👍
- **THEN** the next poll records the answer as superseded with a reason naming the dirty tree, settles the comment ⚪, and the change stays in `define`

#### Scenario: Unsettled human result does not count
- **WHEN** a human `gate-result` entry for `define` exists and its gate comment still reads `🚦`
- **THEN** the change state has no valid define result yet, and the next poll settles the comment, after which the change moves to `plan`

#### Scenario: Legacy gate comment
- **WHEN** an own `gate` comment with a yaml block, written before this version, approves `plan` with locked digests
- **THEN** the plan lock and its baseline are read from it as before

#### Scenario: Legacy request completed the old way
- **WHEN** a `gate:define` `request` comment posted before prose gates is answered by `/livespec approve`
- **THEN** an own `answer` comment and an own `gate` comment are posted, no gate ledger entry is appended, and the change moves to `plan`

### Requirement: Gate outcomes
On `approved` or `approved_with_notes`, a phase gate SHALL move the change to the successor through `advancePhase`, except at `ship`, where no phase moves. The move SHALL be derived from the valid gate result of the current phase, so a failed move is retried on the next refresh. The valid gate result is the latest gate result for that phase that is newer than the latest own `stale` comment listing the phase. When that result is superseded, there is no valid result, and an older one MUST NOT be used. An older approval MUST NOT reopen a phase after a newer result or `stale` comment. On `changes_requested`, the plugin SHALL write a `stale` comment that lists every phase after the gated one, and the phase MUST NOT move. On `dismissed`, nothing moves, and the next step MUST tell the agent to ask the human how to proceed.

#### Scenario: Define approved
- **WHEN** the define gate is approved in session
- **THEN** the change moves to `plan`

#### Scenario: Old approval not reused after a cascade
- **WHEN** define and plan were approved, a spec edit in `build` cascades the change back to `define`, and every define check passes
- **THEN** the change stays in `define` and the next step says it is ready for the `define` gate

#### Scenario: Superseded result does not fall back
- **WHEN** an older define gate is approved and the latest define gate result is superseded
- **THEN** the change stays in `define` and the next step asks to request the gate again

#### Scenario: Failed move retried
- **WHEN** the define gate result is written and settled but moving the label fails
- **THEN** the next refresh moves the change to `plan` without another approval

#### Scenario: Ship approved
- **WHEN** the ship gate is approved
- **THEN** the gate result is written, the change stays in `ship`, and the next step says to run `change_ship`

#### Scenario: Changes requested
- **WHEN** the define gate gets `changes_requested` with notes
- **THEN** the change stays in `define`, a `stale` comment lists `plan`, `build`, `review`, `ship` and `close`, and the next step asks to revise and request the gate again

#### Scenario: Dismissed
- **WHEN** the plan gate is dismissed in session
- **THEN** the change stays in `plan`, its gate comment is settled ⚪, and the next step says to ask the human how to proceed

### Requirement: Self gate escalation
A `self` phase gate listed in the `gate-escalation` config's `phases` SHALL consult `decide("gate-escalation", facts)` after its checks and refusals; a `human` phase gate MUST NOT. On `human` without a valid `briefing` it MUST refuse naming `briefing`, writing nothing. Otherwise it SHALL append the `decision` `gate-escalation.<phase>` to the ledger unless the latest has equal facts, then pass, or send a human gate, with `waive` when a waivable check fails, whose payload names the reason.

#### Scenario: Plan without triggers passes alone
- **WHEN** the change is in `plan`, every check passes, the plan reviewer's advisory review at HEAD has no `CRITICAL` finding, no unit is tagged `security` or `migration`, and `spec_gate plan` runs without a briefing
- **THEN** a `gate-escalation.plan` decision ledger entry with outcome `self` is appended, a `gate` comment with `by: livespec` records the locked digests, the change moves to `build`, and no request is sent

#### Scenario: Waived size limit asks the human
- **WHEN** the change is in `plan`, `size-limits` fails, and `spec_gate plan` runs with a briefing recommending `waive`
- **THEN** a `gate-escalation.plan` decision ledger entry with outcome `human` names `size-limits`, and a `gate:plan` request offering `waive` is sent

#### Scenario: Security unit asks the human
- **WHEN** the change is in `plan`, every check passes, U2 is tagged `security`, and `spec_gate plan` runs with a briefing recommending `approve`
- **THEN** a `gate:plan` request is sent and its payload names U2's `security` tag as the reason

#### Scenario: Critical advisory finding asks the human
- **WHEN** the plan reviewer's advisory review at HEAD reports a `CRITICAL` finding and `spec_gate plan` runs with a briefing
- **THEN** a `gate:plan` request is sent

#### Scenario: Escalated gate without a briefing
- **WHEN** U2 is tagged `migration` and `spec_gate plan` runs without a briefing
- **THEN** the tool refuses, names `briefing`, sends no request, and appends no `gate-escalation` decision

#### Scenario: Project keeps a human plan gate
- **WHEN** `.pi/livespec/flow.yaml` sets phase `plan` to `gate: human` and no trigger holds
- **THEN** `spec_gate plan` requires a briefing and sends a `gate:plan` request, and no `gate-escalation` decision is appended

#### Scenario: Unlisted self gate unchanged
- **WHEN** the change is in `shape` and `spec_gate shape` runs
- **THEN** no `gate-escalation` decision is appended and the self gate passes as before

### Requirement: Escalation in the next step
Before a gate that "Self gate escalation" covers is requested, the next step SHALL forecast its outcome from the same facts, writing nothing; gate-only checks that have not run are left out. On `human` it SHALL say the gate will ask the human, name the reasons, and say to pass a briefing; it SHALL name a missing advisory review's dispatch first. On `self` it SHALL say the gate can pass, and SHALL add "unless a gate-only check fails" while any gate-only check of the gate has no valid last result (flow-engine "Named checks over LS-02 validators"); for a gate with an unkeyed gate-only check the caveat therefore always stays.

#### Scenario: Next step names the escalation
- **WHEN** the change is in `plan`, every check passes and U1 is tagged `security`
- **THEN** the next step says the plan gate will ask the human because U1 is tagged `security`, and to pass a briefing, and no comment is written

#### Scenario: Failing waivable check names the escalation
- **WHEN** the change is in `plan`, `size-limits` fails and every other check passes
- **THEN** the next step says the plan gate will ask the human because `size-limits` fails, and that the human can waive it or it can be fixed first

#### Scenario: Failing gate-only result names the escalation
- **WHEN** the change is in `plan`, no trigger holds, and `spec_gate plan` ran in this session with `verify-red-on-base` reporting an error for U2 and refused for a missing briefing
- **THEN** the next step says the plan gate will ask the human because `verify-red-on-base` fails, and to pass a briefing

#### Scenario: No gate-only result keeps the caveat
- **WHEN** the change is in `plan`, no trigger holds, and `verify-red-on-base` has no valid last result for the current `Base` and unit digests
- **THEN** the next step says "Checks pass; the plan gate can pass unless a gate-only check fails."

#### Scenario: Passing gate-only result drops the caveat
- **WHEN** the change is in `plan`, no trigger holds, and `verify-red-on-base` has a valid last result with no error for the current `Base` and unit digests
- **THEN** the next step says "Checks pass; the plan gate can pass."

### Requirement: Prose gate comment
Every human gate request SHALL be posted as one own comment, the gate comment, that holds markdown only. Its first line SHALL be the marker `<!-- livespec:gate:<target>.<head7> -->`, where `<head7>` is the first seven characters of the HEAD the request saw (for a gate with a proposer too), and it MUST hold no `yaml` block. Below the marker, livespec's facts SHALL come before the agent's text, in this order:
1. the title line `## 🚦 <Title> gate — waiting for you`, where `<Title>` is the target with its first letter upper-cased and every `-` as a space;
2. the decision line, livespec-written: `👍 will <built-in description of the recommended action or option>` (request-briefing "Built-in action descriptions");
3. the findings table with one row per item a human must weigh, numbered `F1`, `F2`, … in order: failing waivable checks, then the ship gate's "Needs your confirmation" items, then behavior conclusions, then the subagent findings of the gate payload; it is left out when there is none;
4. a link to the diff the gate reviews (`<Base>..<head7>`); for `define` the link is followed by the list of changed spec files, because the forge compare view cannot filter paths;
5. the briefing under its author heading (request-briefing "Briefing placement and author"): the summary, the rationale, and "What to check" with the `watch` points numbered `C1`, `C2`, … in order;
6. the rest of the gate review payload inside one collapsed `<details>` block;
7. the answer footer (request-briefing "Gate answer footer").

The item ids `C<n>` and `F<n>` SHALL be written by livespec only, each at the start of its own row or list item. Agent text in the comment SHALL be neutralised as request-briefing "Agent text is untrusted" says. A gate comment SHALL never be a state record by itself; its title state is read only as forge-markers "Gate comment marker" defines, and comments are always matched by comment id, never by marker text.

#### Scenario: Define gate comment
- **WHEN** `spec_gate define` sends a gate at HEAD `a1b2c3d4` with two watch points, behavior conclusion `rate-limit changed`, and a briefing recommending `approve`
- **THEN** one comment starts with `<!-- livespec:gate:define.a1b2c3d -->`, holds no yaml block, shows the decision line and the findings row `F1` before the agent-authored briefing, numbers the watch points `C1` and `C2`, links the specs diff, and ends with the answer footer

#### Scenario: No findings table without findings
- **WHEN** a ship gate has no failing waivable check, confirmation item, behavior conclusion or listed finding
- **THEN** its gate comment has no findings table and numbers no `F` item

#### Scenario: Waive recommendation in the decision line
- **WHEN** waivable check `size-limits` fails at `plan` and the briefing recommends `waive`
- **THEN** the decision line says 👍 will waive `size-limits`, and the findings table lists `size-limits` as `F1`

#### Scenario: Named gate title
- **WHEN** the `new-dependency` proposer posts its gate
- **THEN** the title reads `## 🚦 New dependency gate — waiting for you` and the marker carries the HEAD it saw

### Requirement: Gate surface
A gate SHALL be posted where its reviewer works: a `review` or `ship` gate on the pull request that the `PR` line names when it is open, and every other gate on the change issue. At most one prose gate SHALL be pending per issue or pull request; requests with an own `request` comment do not count. `spec_gate`, and every proposer tool, MUST refuse a human gate, writing nothing and asking nothing, when the forge is not writable, and when another prose gate is pending on the same issue or pull request, naming that gate. The `interaction.adapter` chain SHALL NOT decide whether a gate is posted (approver-adapters "Adapter configuration"). A pending gate's comment SHALL stay unchanged until the gate is settled.

#### Scenario: Ship gate on the pull request
- **WHEN** the change is in `ship`, its issue has `PR: #41` and pull request 41 is open, and `spec_gate ship` runs
- **THEN** the gate comment is posted on pull request 41 and nothing is posted on the change issue

#### Scenario: Define gate on the issue
- **WHEN** `spec_gate define` runs on change #20
- **THEN** the gate comment is posted on issue #20

#### Scenario: Second gate refused
- **WHEN** a `new-dependency` gate is pending on change #20 and `spec_gate define` runs
- **THEN** the tool refuses, names the pending `new-dependency` gate, and posts nothing

#### Scenario: Proposer refused by a pending gate
- **WHEN** a define gate is pending on change #20 and `new_dependency` runs with valid drafts
- **THEN** the tool refuses, names the pending define gate, and posts nothing

#### Scenario: Forge read-only
- **WHEN** the forge is read-only and `spec_gate define` runs with every check passing
- **THEN** the tool refuses, says that the gate needs a writable forge, and asks nothing in session

#### Scenario: Pending question does not block a gate
- **WHEN** Q3 is a pending non-blocking question with its own `request` comment on change #20 and `spec_gate define` runs with every check passing
- **THEN** the define gate comment is posted

### Requirement: Gate settlement
When the result of a human gate with a gate comment is written, the plugin SHALL settle the comment: it SHALL rewrite the title line to `## ✅ <Title> gate — approved` (outcome `approved` or `approved_with_notes`), `## ✏️ <Title> gate — changes requested` (`changes_requested`), or `## ⚪ <Title> gate — superseded` (superseded, or `dismissed`), and SHALL insert under it one settlement line: `Answered by <by> via <adapter>[ in <reply links>][ · on <item ids>]` for an answer, `Dismissed by <by> in session` for `dismissed`, or `Superseded: <reason>` for a superseded result. Every other line of the comment MUST stay unchanged, whether or not the comment has reactions. A rerun SHALL skip a comment already settled to the same state.

#### Scenario: Settled title
- **WHEN** a define gate is approved with notes from reply comment 6 whose first line starts `C1:`
- **THEN** the gate comment's title reads `## ✅ Define gate — approved`, the next line links comment 6 and names `C1`, and every other line is unchanged

#### Scenario: Settlement retried
- **WHEN** the result of a gate was written and the title edit failed
- **THEN** the next poll edits the title and writes no second result

### Requirement: Gate supersede while pending
At every poll, and before any answer of a pending prose gate is read, the plugin SHALL supersede the gate when its gated phase is no longer the current phase, or, for a gate without a proposer, when HEAD differs from its `head_sha` or the gate digest of the issue changed. It SHALL record a superseded answer with `by: livespec` naming the reason, write the result, and settle the comment ⚪, without reading any reaction. Replies that followed the gate comment SHALL be named in the card as not applied. The next step SHALL then ask to request the gate again, and the new request SHALL post a new gate comment. A 👍 on a superseded gate comment MUST NOT count.

#### Scenario: HEAD moved while pending
- **WHEN** a define gate is pending at HEAD `a1b2c3d`, a commit moves HEAD, and the human then adds 👍
- **THEN** the next poll settles the comment `⚪ superseded` naming the moved HEAD, the change stays in `define`, and the next step asks to request the gate again

#### Scenario: Phase moved while pending
- **WHEN** a ship gate is pending on pull request 41 and a feedback round moves the change to `review`
- **THEN** the next poll settles the ship gate comment ⚪ naming the phase move, and a later `spec_gate ship` may post a new gate on pull request 41

#### Scenario: Replies on a superseded gate
- **WHEN** a define gate is superseded at the next poll and a writer had replied `tighten C1` under it
- **THEN** the card names that reply as not applied

### Requirement: Unrecoverable gate comment
When a human `gate-result` cannot be settled because its gate comment no longer exists, or because it is no longer an own gate comment, the plugin SHALL treat the gate as superseded: its result MUST NOT count, its request SHALL no longer be open, the card SHALL warn naming the missing comment, and the next step SHALL ask to request the gate again. A settlement that fails for any other reason SHALL be retried by the next poll or livespec tool.

#### Scenario: Gate comment deleted
- **WHEN** a human `gate-result` approves `define` and its gate comment was deleted on the web
- **THEN** the change has no valid define result, the card warns about the missing gate comment, and `spec_gate define` may post a new gate
