# review-findings Specification

## Purpose

Defines the finding schema that every reviewer and verifier reports, which findings block `unit_finish`, the `finding-summary` record, rebuttals, and when a later review resolves a finding.

## Requirements

### Requirement: Finding schema
Every reviewer and verifier result SHALL report findings as a list of maps with exactly these fields: `severity` (`CRITICAL`, `WARNING` or `SUGGESTION`), `kind` (`defect`, `missed-context`, `lowered-standard`, `files-violation` or `other`), `location` (`path:line`), `evidence`, `fix` and `scope` (`unit`, `in-change`, `out-of-scope` or `needs-decision`). A finding missing a field MUST make the result invalid.

#### Scenario: Valid finding
- **WHEN** a reviewer submits a finding with all six fields
- **THEN** the result is accepted

#### Scenario: Missing location
- **WHEN** a finding has no `location`
- **THEN** `submit_result` rejects the result and the child may submit again

### Requirement: Blocking findings
A finding of a non-advisory review SHALL be blocking when its severity is `CRITICAL` or `WARNING`, or its kind is `missed-context`. Findings of an advisory review SHALL NOT be blocking. A blocking finding with scope `needs-decision` or `out-of-scope` SHALL NOT require a fix round. A `needs-decision` finding SHALL be raised with `spec_question` and SHALL count as resolved for `unit_finish` once that question is answered. An `out-of-scope` finding MUST NOT refuse `unit_finish`; it SHALL be listed in the payload of the next human gate until a gate has shown it. For an aggregate review finding (see `finding-routing`), the computed route SHALL replace the reviewer's `scope` in these rules (`question` for `needs-decision`, `out-of-scope` for `out-of-scope`), and a `DISPUTED` aggregate finding MUST NOT be blocking.

#### Scenario: Needs a decision
- **WHEN** a unit review reports a `WARNING` with scope `needs-decision`
- **THEN** the next step is `spec_question`, not a fix round

#### Scenario: Out of scope does not block the tick
- **WHEN** a unit review reports a `CRITICAL` finding with scope `out-of-scope` for U1, and no human gate has run since
- **THEN** `unit_finish U1` does not refuse for that finding, and the next human gate payload lists it

#### Scenario: Reviewer scope ignored in an aggregate
- **WHEN** a reviewer marks a `WARNING` at a file of U2's `Files` with scope `out-of-scope`, and the finding is confirmed by the verifier
- **THEN** the aggregate finding is routed `unit` to U2 and blocks the review gate

#### Scenario: Disputed finding
- **WHEN** an aggregate `CRITICAL` finding is `DISPUTED`
- **THEN** it does not block and is not listed as an out-of-scope follow-up

### Requirement: Finding summary comment
After each reviewer or verifier run, dispatched or inline, the parent SHALL append one `finding-summary` ledger entry (see `ledger-store`) that records the role, subject, unit, round, the agent id of a launched run, the run's `status`, `sources_used`, the required source ids of its packet, `completed` (see below), whether the entry is advisory, the reviewed HEAD SHA, packet hash, agent source, requested and effective thinking, effective model, the findings, and the run's `notes`, `reason` and `evidence` when they are non-empty. A `BLOCKED` result the parent writes SHALL carry its reason in `reason` and `notes`. A dispatched run's entry SHALL be appended by `subagent_dispatch` or `subagent_answer`; an inline run's by `subagent_record`. The entry SHALL be the only record the flow reads for findings, and a finding SHALL be named by the entry's `ref` and its index (`<ref>:<index>`). A review SHALL count as **completed** only when its status is `DONE` or `DONE_WITH_CONCERNS` and its `sources_used` holds every required source; the parent SHALL compute this when posting and record it as `completed`, and readers SHALL use the recorded value. Any other round SHALL resolve nothing and satisfy no review requirement. A `finding-summary` without `notes`, `reason` or `evidence` SHALL stay valid.

#### Scenario: Unit review recorded
- **WHEN** the unit reviewer returns two findings for U1 in round 1
- **THEN** one `finding-summary` entry holds both findings with unit `U1` and round 1, and no comment is posted

#### Scenario: Why of a run kept
- **WHEN** a unit reviewer returns `DONE_WITH_CONCERNS` with notes `checked the retry path` and a `BLOCKED` reviewer result carries reason `no diff` and evidence `empty range`
- **THEN** the first `finding-summary` records those notes, and the second records that reason and evidence

#### Scenario: Parent-written block names omitted ids
- **WHEN** the parent records a reviewer run as `BLOCKED` because its result still omits `file:specs/constraints.md`
- **THEN** the `finding-summary` has status `BLOCKED` and its `reason` names `file:specs/constraints.md`

#### Scenario: Older summary still valid
- **WHEN** a stored `finding-summary` has no `notes`, `reason` or `evidence`
- **THEN** it validates and is read as before

### Requirement: Rebuttal
The parent MAY rebut a blocking finding with the tool `finding_rebut <ref> <index> <reason> <evidence>`, where `<ref>` names a `finding-summary` entry by its `ref` or `from` (see ledger-store "Ledger entries"). It MUST refuse an empty reason or evidence, and a reference that names no `finding-summary` entry of the change by `ref` or `from`, and otherwise appends a `finding-summary` entry that names, by `ref`, the summary it rebuts and, per rebutted finding, its index, the reason and the evidence. A `missed-context` finding MUST NOT be rebutted. A rebutted finding SHALL count as resolved for `unit_finish`, and the rebuttals SHALL be listed in the payload of the next human gate.

#### Scenario: Rebutted warning
- **WHEN** the parent rebuts finding 1 of U1's summary with reason and evidence
- **THEN** `unit_finish U1` no longer refuses for that finding, and the next human gate lists the rebuttal

#### Scenario: Missed context
- **WHEN** the parent calls `finding_rebut` on a `missed-context` finding
- **THEN** the tool refuses and nothing is written

#### Scenario: Rebut without evidence
- **WHEN** `finding_rebut` is called with an empty evidence
- **THEN** the tool refuses and nothing is written

#### Scenario: Comment id refused
- **WHEN** `finding_rebut` is called with a forge comment id that no entry has as `ref` or `from`
- **THEN** the tool refuses, saying the first argument is the `ref` of a finding summary in the ledger, and nothing is written

### Requirement: Resolution by review
A blocking finding SHALL be resolved when a later completed review round of the same unit and subject reports no blocking finding at the same location and kind, or when it is rebutted or routed as `Blocking findings` describes.

#### Scenario: Fixed and re-reviewed
- **WHEN** round 2 of U1's unit review is completed and reports no findings
- **THEN** every finding of round 1 counts as resolved

#### Scenario: Blocked round resolves nothing
- **WHEN** round 2 of U1's unit review has status `BLOCKED` and no findings
- **THEN** the findings of round 1 stay unresolved

#### Scenario: Advisory unit review
- **WHEN** a pack declares the `build` unit reviewer with `advisory: true` and it reports a `CRITICAL` finding for U1
- **THEN** `unit_finish U1` does not refuse for that finding, and the next human gate lists it

### Requirement: Pull request findings during build
A `finding-summary` entry with `subject: pull-request` (see pull-request-feedback "Build feedback round") SHALL follow "Blocking findings" and "Rebuttal" like a non-advisory unit review of its unit. Because each build feedback entry holds only new items, a later `pull-request` entry MUST NOT resolve an earlier finding just by not reporting it. A finding at `check:<name>` SHALL be resolved only by a check recovery entry of the same scope (pull-request-feedback "Build feedback round"), whose `feedback_keys` hold `check-passed:<pushed head>:<name>`. A located finding of a unit SHALL also be resolved when a later completed non-advisory unit review of that unit, recorded at a reviewed HEAD other than the finding's pushed head, reports no blocking finding at the same location and kind; the readers order records only and do not check git ancestry, so a review recorded on a head that does not descend from the finding's pushed head (after a force-push or rebase) also counts, an accepted limit. Otherwise a finding is resolved by `finding_rebut`, whose evidence may name the fixing commit. Its blocking findings with no unit SHALL be **change-level**: while one is unresolved, the change MUST NOT leave `build`. A change-level finding SHALL be resolved by a rebuttal, by an answered question when it is `needs-decision`, by a check recovery entry when it is at `check:<name>`, or when a unit whose `Fixes` line names it (unit-planning "Unit amendments") is done. A raised question that could not be sent SHALL stay in `## Questions`, and the next step that names the finding SHALL say to send it with `spec_question`.

#### Scenario: Unit-less check finding holds build
- **WHEN** every unit is done and a `pull-request` entry with no unit holds an unresolved `CRITICAL` finding at `check:ci/lint`
- **THEN** the change does not advance to `review`, and the next step names the failing check, `unit_amend --add` and `finding_rebut`

#### Scenario: Rebutted unit-less finding
- **WHEN** that finding is rebutted with `finding_rebut`
- **THEN** it is resolved and the change may advance to `review`

#### Scenario: Located comment fixed and re-reviewed
- **WHEN** a `pull-request` entry for U2 holds a `WARNING` at `src/limit.ts:12`, a fix commit follows, and a completed unit review of U2 at the new HEAD reports nothing at `src/limit.ts:12`
- **THEN** the finding is resolved and `unit_finish U2` does not refuse for it

#### Scenario: Fixed by an added unit
- **WHEN** a change-level `CRITICAL` finding `ledger:59/fs~ab12cd34:0` is at `check:ci/lint`, U4 was added with `unit_amend --add` and `Fixes: finding:fs~ab12cd34:0`, and U4 is done
- **THEN** the finding is resolved and the change may advance to `review`

#### Scenario: New entry does not resolve a failing check
- **WHEN** U2 has a `pull-request` finding at `check:ci/test` and a later build feedback entry for U2 holds only a new review comment
- **THEN** the `check:ci/test` finding stays unresolved

#### Scenario: Answered comment
- **WHEN** a `needs-decision` change-level finding's question is answered
- **THEN** it no longer holds the change in `build`
