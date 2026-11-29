## ADDED Requirements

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
