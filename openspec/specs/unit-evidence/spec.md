# unit-evidence Specification

## Purpose

Defines the build evidence the parent session owns: the `unit_start` and `unit_finish` tools, which run each unit's `Verify` command and record red-before and green-after receipts in the change's ledger; verifier-pending units; attempts and `BLOCKED` units; the `verify-red-on-base` plan check; and the work-in-progress signal derived from started units.

## Requirements

### Requirement: Unit start tool
`unit_start` SHALL take only a unit id. When a lane is open for the unit (see `parallel-lanes`), every check on the working tree, HEAD and `Verify` SHALL use the lane worktree; otherwise they use the change worktree. It MUST refuse, writing nothing, in each of these cases, checked in this order:
- the change is not in a `per: unit` phase;
- the change is parked (discovered-dependencies "Parked state");
- no unit lock exists;
- the unit is unknown or done;
- the unit is frozen or stale;
- a unit in its `Depends` is not done;
- the unit is blocked;
- the unit is already started with its current digest;
- the working tree is dirty;
- another unit is started in the same worktree;
- the guard blocks its `Verify` command.

Otherwise it SHALL record HEAD as the pre SHA. For a unit that is not verifier pending, it SHALL then run `Verify` at HEAD and require a valid red, or a green for a `Kind: refactor` unit or a **rebuild**. A `unit-start` older than an own `parked` record that lists its unit SHALL NOT count as started, and that unit's attempt budget SHALL start at that `parked` record. A unit SHALL be **resumed** when an own `parked` record newer than its latest `unit-start` lists it and a resume `parked` record follows that record; a resumed unit started green SHALL record verdict `resumed`. Records of the ledger and own marked comments SHALL be compared in the merged order of ledger-store "Ledger records in the change state". A unit SHALL be a rebuild when its latest own `rebuild` comment is newer than its latest receipt and its latest `unit-start`; a rebuild started green SHALL record verdict `rebuild`, and a red or invalid run SHALL still be accepted or refused as for any other unit. When the run has the wrong class, the tool MUST refuse, write nothing, and name the class, the exit code and the options: a regression pin or a drop through `unit_amend`, or a fixed `Verify`. On success it SHALL append one `unit-start` ledger entry with the unit, its digest, the `Verify` command, the pre SHA, the pre exit code, the verdict and the redacted output tail.

#### Scenario: Red at pre starts the unit
- **WHEN** U1 is locked, pending, with no unmet `Depends`, the tree is clean and `Verify` exits 1 at HEAD
- **THEN** a `unit-start` entry for U1 records the HEAD SHA and exit 1, U1 is started, and no comment is posted

#### Scenario: Green at pre is refused
- **WHEN** U1 is not a refactor unit and its `Verify` exits 0 at HEAD
- **THEN** `unit_start U1` refuses, names exit 0 and the regression-pin, drop and fix options, and writes nothing

#### Scenario: Refactor unit must pass at pre
- **WHEN** U2 has `Kind: refactor` and its `Verify` exits 1 at HEAD
- **THEN** `unit_start U2` refuses and writes nothing; and when its `Verify` exits 0, U2 is started with verdict `green`

#### Scenario: Dirty tree
- **WHEN** the tree has an uncommitted change and `unit_start U1` runs
- **THEN** the tool refuses, says to commit first, and does not run `Verify`

#### Scenario: Frozen unit
- **WHEN** U1 is frozen after a web edit
- **THEN** `unit_start U1` refuses and points to `unit_amend`

#### Scenario: Unmet dependency
- **WHEN** U3 has `Depends: U1` and U1 is pending
- **THEN** `unit_start U3` refuses and names U1

#### Scenario: One started unit at a time
- **WHEN** U1 is started in the change worktree, no lane is open for U2, and `unit_start U2` runs
- **THEN** the tool refuses and names U1

#### Scenario: Started in a lane
- **WHEN** U1 is started in the change worktree, a lane is open for U2, and `unit_start U2` runs with U2's lane clean and `Verify` red there
- **THEN** U2 is started with the lane's HEAD as its pre SHA

#### Scenario: Rebuild starts green
- **WHEN** U2 was ticked with a receipt for its current digest, review round 1 routed a confirmed `WARNING` to U2, the change returned to `build`, and `Verify` exits 0 at HEAD
- **THEN** `unit_start U2` appends a `unit-start` entry with verdict `rebuild`

#### Scenario: Restart after an amendment
- **WHEN** U1 is started and an approved amendment changes U1's `Verify`
- **THEN** `unit_start U1` runs again with the new `Verify` and appends a new `unit-start` entry

#### Scenario: Parked change refuses
- **WHEN** the change is parked and `unit_start U3` runs
- **THEN** the tool refuses, names the parked state, and writes nothing

#### Scenario: Resumed unit starts green
- **WHEN** U2 was started red, the change was parked with U2's wip branch and resumed, and U2's `Verify` exits 0 at HEAD
- **THEN** `unit_start U2` appends a `unit-start` entry with verdict `resumed`

### Requirement: Valid red
A `Verify` run SHALL be classified from its exit status:
- exit 0 is `green`;
- exit 126 or 127, a failure to spawn, and a timeout are `invalid`;
- any other non-zero exit is `red`.

An `invalid` run MUST NOT count as a red at pre or on `Base`, and SHALL count as a failed attempt at post. `Verify` SHALL run through `/bin/sh -c` with the worktree as its working directory, with `verify.timeout` seconds (default 600) as the limit. On timeout the process group is killed.

Before every run (at pre, at the pending test-only commit, on `Base` and at post), the `Verify` command MUST be classified by the command guard. A blocked command MUST NOT be spawned: the tools refuse and point to `unit_amend`, and `verify-red-on-base` reports an error for the unit. Known tokens MUST be redacted from captured output before it is written anywhere: a `unit-start` entry, a receipt, a `progress` record, or a tool result.

#### Scenario: Command not found is not red
- **WHEN** `Verify` is `nosuchtool test` and exits 127 at pre
- **THEN** `unit_start` refuses, saying the command could not run, and writes nothing

#### Scenario: Blocked Verify is never run
- **WHEN** U1's `Verify` is `npm test && git push`
- **THEN** `unit_start U1` refuses and points to `unit_amend`, `verify-red-on-base` reports an error for U1, and the command is never spawned

#### Scenario: Token redacted everywhere
- **WHEN** `Verify` prints the forge token at pre and again in a failed post run
- **THEN** neither the `unit-start` entry, the `progress.U1` record nor the tool results contain the token

#### Scenario: Timeout
- **WHEN** `verify.timeout` is 1 and `Verify` sleeps for 5 seconds
- **THEN** the run is `invalid` with reason timeout, and the process is no longer running

### Requirement: Verifier pending
A unit SHALL be verifier pending when at least one entry of its `Files` is a test file that does not exist at the pre commit. Test files are matched by the patterns `**/*.test.*`, `**/*.spec.*`, `**/*_test.*`, `**/test_*.*`, `**/tests/**` and `**/test/**`. The pending state MUST be decided by code; no tool parameter SHALL set it. A refactor unit MUST NOT be verifier pending: `unit_start` SHALL refuse it, saying that a refactor needs an existing test.

`unit_start` on a pending unit SHALL append a `unit-start` entry with `pending: true` and the HEAD SHA, without running `Verify`. Before its post run, `unit_finish` on a pending unit SHALL require that:
- a first commit after the recorded SHA exists;
- that commit changes only test files listed in the unit's `Files`;
- `Verify` is red at that commit, run in a temporary worktree.

It MUST refuse otherwise, naming the reason, and such a refusal MUST NOT count as an attempt. The receipt SHALL record that commit as the pre.

#### Scenario: Pending start
- **WHEN** U1 lists `test/limit.test.ts` in `Files`, the file does not exist at HEAD, and `unit_start U1` runs
- **THEN** a `unit-start` entry with `pending: true` is appended and `Verify` is not run

#### Scenario: First commit touches source
- **WHEN** U1 is pending and the first commit after the start changes `test/limit.test.ts` and `src/limit.ts`
- **THEN** `unit_finish U1` refuses, names `src/limit.ts`, and the attempt count is unchanged

#### Scenario: Test-only commit becomes the pre
- **WHEN** U1 is pending, the first commit after the start adds only `test/limit.test.ts`, `Verify` fails at that commit, and a later commit makes `Verify` pass
- **THEN** the receipt records the test-only commit as `pre.sha` with its non-zero exit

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

### Requirement: Receipt
A receipt SHALL be a ledger entry of kind `receipt` with id `U<n>.<suffix>` and data:
- `unit` and `digest`;
- `verify` (the command);
- `pre: { sha, exit }` and `post: { sha, exit }`;
- `output`, the tail of the post run's combined output, at most 8 KB, cut on a UTF-8 boundary and marked when truncated;
- `start`, the `ref` of the matching `unit-start` entry;
- `commits`, the full SHAs of the unit's commits (see "Unit commit trailer"), oldest first.

A receipt MUST NOT be changed after it is appended. A receipt written before `commits` existed SHALL stay valid without it.

#### Scenario: Output tail
- **WHEN** a green post run prints 20 KB
- **THEN** the receipt's `output` holds the last 8 KB or less, begins with a truncation mark, and is valid UTF-8

#### Scenario: Token redacted
- **WHEN** the post run prints the forge token
- **THEN** the receipt's `output` does not contain the token

#### Scenario: Commits recorded
- **WHEN** U1 started at `p0` and the work added commits `c1`, a clean merge `m2` of `origin/main` that brought `o1` and `o2`, and `c3` before a green post run at `c3`
- **THEN** U1's receipt lists `commits` `[c1, c3]`

### Requirement: Unit attempts and blocked units
`unit_attempts.U<n>` SHALL be derived as the number of `progress.U<n>` decision records newer than all of these:
- the unit's latest `unit-start` entry;
- its latest receipt;
- the latest stuck answer that lifts its block.

A `counter` entry for `unit_attempts.*` MUST be ignored.

A unit SHALL be blocked when, with no lifting stuck answer newer than the event, either:
- its attempts reached `loops.unit_attempts`;
- its latest `progress` record has outcome `stop`.

A stuck answer SHALL lift the block of every unit blocked before it when the answer has outcome `approved` or `approved_with_notes` and a chosen option. A dismissed stuck answer MUST NOT lift a block. While a unit is blocked, `unit_start` and `unit_finish` MUST refuse it and say to send a stuck report with `spec_stuck`, and `unit_finish`'s result SHALL name the unit's receipts and failed-attempt records as `ledger:<issue>/<ref>`.

#### Scenario: Cap reached
- **WHEN** `loops.unit_attempts` is 3 and U1's three post runs fail with a different signature each time
- **THEN** U1 is blocked with reason `attempts`, and `unit_finish U1` refuses, says to send a stuck report, and names the three `progress.U1` entries as `ledger:<issue>/<ref>`

#### Scenario: Chosen stuck answer restarts the budget
- **WHEN** U1 is blocked and a stuck report sent afterwards is answered with outcome `approved` and choice `B`
- **THEN** U1 is no longer blocked and `unit_attempts.U1` is 0

#### Scenario: Dismissed stuck answer keeps the block
- **WHEN** U1 is blocked and the only stuck answer after it is dismissed
- **THEN** U1 stays blocked

### Requirement: Verify red on base check
The check `verify-red-on-base` SHALL be registered as a waivable, gate-only check. For each unit, it SHALL run `Verify` on `Base` in a temporary worktree that is removed afterwards, whatever the outcome, and SHALL report:
- an error when a unit that is not a refactor unit is not `red`, or a refactor unit is not `green`, naming the unit and the exit code;
- an error naming the reason when the run is `invalid`;
- an error when no livespec session can provide the environment to run `Verify`, so the gate cannot pass unverified;
- a warning `verifier pending` for a unit that is not a refactor unit and whose test file does not exist on `Base`, exempt from the red requirement;
- an error for a refactor unit whose test file does not exist on `Base`, saying that a refactor needs an existing test.

The temporary worktree SHALL be prepared by running `verify.setup` from the project config when it is set; a failed setup makes the run `invalid`. When `verify.setup` is not set, each of `node_modules`, `.venv` and `vendor` that exists in the main worktree and is git-ignored there SHALL be symlinked into the temporary worktree. Results SHALL be memoized per project root, `Base`, unit id and unit digest for the session. A new session MUST run the check again.

#### Scenario: Green on base refuses the plan gate
- **WHEN** U2's `Verify` exits 0 on `Base` and `spec_gate plan` runs
- **THEN** `verify-red-on-base` reports an error for U2, and the human gate offers `waive` for it

#### Scenario: Pending unit exempt
- **WHEN** U1 is not a refactor unit and its test file does not exist on `Base`
- **THEN** `verify-red-on-base` reports a `verifier pending` warning for U1 and no error

#### Scenario: Refactor without a test
- **WHEN** U2 has `Kind: refactor` and its test file does not exist on `Base`
- **THEN** `verify-red-on-base` reports an error for U2; and when the test exists and `Verify` exits 0 on `Base`, it reports no result for U2

#### Scenario: Missing toolchain is not red
- **WHEN** `Verify` exits 127 on `Base` because a tool is missing
- **THEN** `verify-red-on-base` reports an error for that unit saying the command could not run

#### Scenario: Dependencies linked
- **WHEN** `verify.setup` is not set and the main worktree has an ignored `node_modules`
- **THEN** the temporary worktree has a `node_modules` symlink to it while `Verify` runs, and the temporary worktree no longer exists afterwards

#### Scenario: Memoized
- **WHEN** `spec_gate plan` runs twice with the same `Base` and unit digests
- **THEN** each unit's `Verify` runs on `Base` only once

### Requirement: Work in progress from started units
`livespec` SHALL register a work-in-progress predicate that is busy when an open `livespec` change in phase `build` has a started unit, and names that change and unit. A change in `build` with pending units and no started unit MUST NOT count as work in progress.

#### Scenario: Started unit blocks upgrades
- **WHEN** change #7 in `build` has U2 started and upstream has a compatible new commit
- **THEN** nothing is installed and the skip reason names #7 and U2

#### Scenario: Between units
- **WHEN** change #7 in `build` has U1 done, U2 pending, and no started unit
- **THEN** an automatic upgrade may install

### Requirement: Unit commit trailer
Every non-merge commit of a unit SHALL carry the git trailer `Livespec-Unit: U<n>` naming that unit, in the last paragraph of its message. `unit_start` SHALL record `trailers: true` in each `unit-start` entry it appends. A unit's **commits** SHALL be the non-merge commits on the first-parent chain from the start's pre SHA to HEAD, so the commits a merge brings in are not the unit's; for a unit that ran in a lane and was merged, they SHALL be the non-merge commits on the first-parent chain from the pre SHA to the lane head that the merge commit at HEAD brought in as its second parent. For a unit whose latest `unit-start` entry has `trailers: true`, `unit_finish` SHALL check the unit's commits, and MUST refuse, before running `Verify` and writing nothing, when one of them has no `Livespec-Unit` trailer or names another unit; the refusal SHALL name each such commit by short SHA and say how to add the trailer (`git commit --amend --trailer "Livespec-Unit: U<n>"`, or a reword with `git rebase -i`). Such a refusal MUST NOT count as an attempt. For a unit whose `unit-start` entry has no `trailers`, written by an earlier version, no trailer SHALL be required. For a verifier-pending unit, the test-only commit SHALL also carry the trailer. The implementer packet's task SHALL state the trailer for its unit.

#### Scenario: Missing trailer
- **WHEN** U2 was started by this version and its second commit `9f3e2a1` has no `Livespec-Unit` trailer
- **THEN** `unit_finish U2` refuses, names `9f3e2a1` and the trailer `Livespec-Unit: U2`, does not run `Verify`, and `unit_attempts.U2` is unchanged

#### Scenario: Trailer of another unit
- **WHEN** U2's range holds a commit with `Livespec-Unit: U3`
- **THEN** `unit_finish U2` refuses and names that commit and U3

#### Scenario: Unit started before the upgrade
- **WHEN** U2's latest `unit-start` entry has no `trailers` field and its commits carry no trailer
- **THEN** `unit_finish U2` does not refuse for trailers, and its receipt lists the commits

#### Scenario: Merge commits exempt
- **WHEN** U2's range holds a clean merge of `origin/main` without a trailer and every other commit carries `Livespec-Unit: U2`
- **THEN** `unit_finish U2` does not refuse for trailers

#### Scenario: Integration commits not checked
- **WHEN** U2's range holds a clean merge of `origin/main` that brought two commits of another change without trailers
- **THEN** `unit_finish U2` does not refuse for those commits, and U2's receipt does not list them

#### Scenario: Lane unit measured on its lane
- **WHEN** U2 ran in a lane with commits `l1` and `l2`, both with `Livespec-Unit: U2`, and the change branch HEAD is the merge of that lane after U1's commits
- **THEN** `unit_finish U2` checks only `l1` and `l2` and lists them in the receipt

#### Scenario: Packet names the trailer
- **WHEN** U2's implementer packet is built
- **THEN** its task states that every commit carries `Livespec-Unit: U2`
