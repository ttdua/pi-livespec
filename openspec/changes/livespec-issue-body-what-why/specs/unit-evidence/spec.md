## MODIFIED Requirements

### Requirement: Unit finish tool
`unit_finish` SHALL take only a unit id and SHALL be the only tool that marks a unit done, by appending a `unit-done` entry.

A unit is **started** when its latest `unit-start` entry is newer than its latest `receipt` entry and the unit is not done. A unit is **receipted, not ticked** when its latest receipt is newer than its latest `unit-start` and than its latest own `rebuild` comment (see `finding-routing` "Route effects"), matches its current digest, and the unit is not done. Before any other check, `unit_finish` MUST refuse, writing nothing, when the change is not in a `per: unit` phase, naming the current phase, for a started unit and for a receipted, not-ticked unit alike; only the session, change and unit-worktree resolution that every unit tool runs MAY refuse before it. It MUST also refuse first, writing nothing, when the unit has an unresolved blocking finding (see `review-findings`), or when the pack's non-advisory unit-reviewer entry holds for the unit (evaluated without `context>=N%` conditions) and no completed unit review (see `review-findings`) records the reviewed commit. The reviewed commit SHALL be HEAD; for a unit that ran in a lane and was merged, it SHALL be the lane head that the merge commit at HEAD brought in as its second parent. Findings of an advisory entry MUST NOT refuse a tick. For a receipted, not-ticked unit, `unit_finish` SHALL only tick the unit, without running `Verify` and without posting another receipt, provided the tree is clean and the unit is neither frozen nor stale. Otherwise it MUST refuse, writing nothing, when:
- the unit is not started;
- the unit is frozen or stale, or its digest differs from the digest in its `unit-start` entry;
- the unit has an open lane (it names `lane_merge` as the next step);
- the unit is blocked;
- the working tree is dirty;
- the guard blocks its `Verify` command.

Otherwise it SHALL run `Verify` at HEAD.

When the run is `green`, the tool SHALL first append a `receipt` entry, then append a `unit-done` entry with `done: true` and refresh the status note. A unit whose latest receipt is newer than its latest `unit-start` and matches its digest, while the unit is not done, SHALL be marked done by `unit_finish` without running `Verify` again.

When the run is `red` or `invalid`, the tool SHALL append a `progress` decision entry as a failed attempt and report the attempt count, the failure signature, and either a retry with the `debugging-and-error-recovery` skill or the block.

#### Scenario: Green at post
- **WHEN** U1 is started with pre exit 1, the work is committed, and `Verify` exits 0 at HEAD
- **THEN** a `receipt` entry records the pre and post SHAs and exits, a `unit-done` entry for U1 follows it, and no comment is posted

#### Scenario: Not green at post
- **WHEN** U1 is started and `Verify` exits 1 at HEAD
- **THEN** no receipt is written, U1 stays pending and started, a `progress.U1` entry is appended, and `unit_attempts.U1` is 1

#### Scenario: Not started
- **WHEN** U1 is pending and has no `unit-start` entry
- **THEN** `unit_finish U1` refuses and says to run `unit_start U1`

#### Scenario: Open lane refuses finish
- **WHEN** U2's lane is open and `unit_finish U2` is called
- **THEN** it refuses, names `lane_merge`, and writes nothing

#### Scenario: Crash between receipt and tick
- **WHEN** U1's receipt was appended and the `unit-done` append failed
- **THEN** U1 is not started, the next step says to run `unit_finish U1` again, and that run appends `unit-done` for U1 exactly once without running `Verify` or appending another receipt

#### Scenario: Digest changed since start
- **WHEN** U1 is started and a `unit-plan` entry changed its contract, so its digest differs from the `unit-start` entry's digest
- **THEN** `unit_finish U1` refuses and points to `unit_amend`

#### Scenario: Unresolved blocking finding
- **WHEN** U1 is started, committed and green, and its latest `finding-summary` holds a `WARNING` finding that is neither resolved by a later passing review nor rebutted
- **THEN** `unit_finish U1` refuses, writes nothing, and names the finding and the fix-or-rebut options

#### Scenario: Review required but not run
- **WHEN** U1 has `Difficulty: medium`, the unit-reviewer entry has `when: ["difficulty>=medium"]`, U1 is green at HEAD `abc`, and no unit `finding-summary` records `abc`
- **THEN** `unit_finish U1` refuses and names the unit review as the next step

#### Scenario: Lane review accepted after merge
- **WHEN** U2 was reviewed in its lane at `l1` with no blocking finding, and HEAD of the change branch is the merge commit whose second parent is `l1`
- **THEN** `unit_finish U2` does not refuse for a missing review

#### Scenario: Incomplete review does not count
- **WHEN** the only unit review of U1 at HEAD has status `NEEDS_CONTEXT`
- **THEN** `unit_finish U1` refuses and names the unit review as the next step

#### Scenario: Receipted unit with a new blocking finding
- **WHEN** U1 is receipted, not ticked, and a later `finding-summary` for U1 holds an unresolved `CRITICAL` finding
- **THEN** `unit_finish U1` refuses and does not tick

#### Scenario: Rebuild is not re-ticked
- **WHEN** U2 has a receipt for its current digest, a newer `rebuild.U2.1` comment, and a later `unit-done` entry with `done: false`
- **THEN** U2 is not receipted-not-ticked, `unit_finish U2` refuses and says to run `unit_start U2`

#### Scenario: Not in a per-unit phase
- **WHEN** U2 is started and its `Verify` would pass, the change was moved back to `define` by a requirement cascade, and `unit_finish U2` runs
- **THEN** the tool refuses, names the phase `define`, does not run `Verify`, and U2 stays pending

#### Scenario: Receipted unit outside a per-unit phase
- **WHEN** U2 is receipted, not ticked, and the change is in `plan`, and `unit_finish U2` runs
- **THEN** the tool refuses, names the phase `plan`, and U2 stays pending
