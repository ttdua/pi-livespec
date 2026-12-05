# ship-phase Specification

## Purpose

Defines the ship phase: the change diff and the reviewed HEAD, the `Durable docs` table and the `durable-docs` rule and check, `change_ship` opening exactly one pull request, `change_push` for reviewed fixes, the ship tools in child sessions, and the ship phase's next steps.

## Requirements

### Requirement: Change diff at ship
The ship tools and the `durable-docs` check SHALL use the **change diff** `git diff <M>..HEAD`, where `M` is `git merge-base HEAD origin/<integration branch>` after fetching the integration branch. When the fetch or the merge base fails, `M` SHALL be `Base`. Changed files SHALL include deleted files and both paths of a rename.

#### Scenario: Integration merge excluded
- **WHEN** the change branch merged `origin/main`, which brought `src/other.ts` from another change
- **THEN** `src/other.ts` is not in the change diff

#### Scenario: Fetch fails
- **WHEN** fetching the integration branch fails
- **THEN** the change diff is `git diff <Base>..HEAD`

### Requirement: Reviewed HEAD
The **reviewed SHA** SHALL be the `head_sha` of the valid approved `review` gate result. The reviewed SHA SHALL be taken from the latest approved `review` gate result not listed by a newer `stale` comment, without comparing it to HEAD. HEAD SHALL count as reviewed against a SHA `s` when it equals `s`, or when every commit on the first-parent chain from `s` to HEAD is a merge commit whose first parent is the commit before it, whose second parent is an ancestor of `origin/<integration branch>`, and whose tree equals the tree `git merge-tree --write-tree` computes for its two parents without conflicts. Any other commit, a merge with conflicts, or a merge whose tree was edited SHALL make HEAD unreviewed. When git cannot run `merge-tree --write-tree`, only equality SHALL count, and the refusal SHALL say why.

#### Scenario: Equal to the reviewed SHA
- **WHEN** the review gate's `head_sha` is `c3` and HEAD is `c3`
- **THEN** HEAD is reviewed

#### Scenario: Commit after review
- **WHEN** the review gate's `head_sha` is `c3` and a commit `d4` that is not a merge follows it
- **THEN** HEAD is not reviewed

#### Scenario: Clean integration merge
- **WHEN** after `c3` the only commit is a merge of `origin/main` with no conflict and no hand edit
- **THEN** HEAD is reviewed

#### Scenario: Clean merge while the integration branch moved
- **WHEN** after `c3` the only commit on the first-parent chain is a clean merge of `origin/main`, which brought two new non-merge commits of other changes
- **THEN** HEAD is reviewed

#### Scenario: Conflicted merge
- **WHEN** after `c3` the only commit is a merge of `origin/main` whose conflicts were resolved by hand
- **THEN** HEAD is not reviewed

### Requirement: Durable docs output
The `ship` phase output `issue#Durable docs` SHALL be present when the `## Durable docs` table has at least one row, or when the `durable-docs` rule needs no row: the change diff changes nothing under `specs/` other than files under `specs/decisions/`, declares no `new` capability, and changes no file under a capability's `paths`. While it is missing, the next step SHALL name `docs_table`.

#### Scenario: Missing table
- **WHEN** the change is in `ship`, the diff changes `specs/rate-limit/spec.md`, and the table has no row
- **THEN** the next step asks to write the Durable docs table with `docs_table`

#### Scenario: Nothing durable touched
- **WHEN** the change diff changes only `tests/fixture.json`, which no capability's `paths` match, and declares no capability
- **THEN** the output counts as present with an empty table

### Requirement: Durable docs table tool
`docs_table` SHALL replace the rows of the change issue's `## Durable docs` table with the rows it is given, each a file and a status `updated` or `not needed — <reason>`, as `| File | Status |` rows. It SHALL refuse, writing nothing, when the change is not in `review` or `ship`, when a row is `updated` and its file is not in the change diff, when a row is `not needed` and a hard requirement of the `durable-docs` rule covers it, or when a `not needed` row has an empty reason. The write SHALL be a versioned body write that leaves every other section byte for byte.

#### Scenario: Updated row not in the diff
- **WHEN** `docs_table` is called with `specs/rate-limit/spec.md` `updated` and the change diff does not touch that file
- **THEN** the tool refuses, naming the file, and the issue is unchanged

#### Scenario: Not needed with a reason
- **WHEN** `docs_table` is called with `specs/glossary.md` `not needed — no new term`
- **THEN** the table holds the row `| specs/glossary.md | not needed — no new term |`

#### Scenario: Hard rule row
- **WHEN** the change declares `new [cache]` and `docs_table` marks `specs/product.md` `not needed — small`
- **THEN** the tool refuses, naming the `durable-docs` requirement for a new capability

### Requirement: Durable docs rule and check
The `durable-docs` decision point SHALL be registered with `registerRule`, configured as `decisions.durable-docs: { mode: rule }`, and MUST NOT ask. From facts built by code (the change diff's files, the `Capabilities` line, each living spec's capability and `paths`, the table rows, and for each capability its latest `behavior-change` conclusion of the change issue, as durable-doc-checks "Behavior conclusion precedence" orders them, from any source, if any) it SHALL return errors and confirmation items:
- a `new` capability and no `updated` row for `specs/product.md`: error;
- `specs/constraints.md` changed and no file added under `specs/decisions/` in the diff: error; with one, a confirmation item naming both files;
- a changed file matching a capability's `paths` and no `updated` row for `specs/<capability>/spec.md`: a confirmation item naming the capability and the files, unless that capability's latest conclusion has outcome `unchanged` and its `files` field includes every one of those files (a superset counts, since the ship diff and the define diff may start from different commits), in which case no item; a conclusion it replaced never counts;
- a changed file under `specs/` other than `specs/decisions/` with no row, an `updated` row not in the diff, or a `not needed` row a hard requirement covers: error.

The check `durable-docs` of the `ship` phase SHALL report each error with severity `error` and each confirmation item with severity `warning`; it is not waivable. The ship gate payload SHALL hold a "Needs your confirmation" section with every confirmation item, every `not needed` reason verbatim, and each new decision file, shown in a gate comment as findings rows (phase-gates "Prose gate comment"); approving the ship gate SHALL be the human's confirmation.

#### Scenario: Capability code without a spec row
- **WHEN** `specs/rate-limit/spec.md` lists `paths: [src/limit/**]`, the diff changes `src/limit/cap.ts`, the table marks `specs/rate-limit/spec.md` `not needed — refactor`, and the issue has no `behavior-change` record for `rate-limit`
- **THEN** the check reports a warning, and the ship gate payload asks the human to confirm that `rate-limit` behavior did not change and shows the reason `refactor`

#### Scenario: Behavior answered earlier
- **WHEN** the same diff and table, and the issue has a human `behavior-change` record for `rate-limit` with outcome `unchanged` listing `src/limit/cap.ts`
- **THEN** the check reports no confirmation item for `rate-limit`, and the payload still shows the reason `refactor`

#### Scenario: Agent conclusion covers the files
- **WHEN** the same diff and table, and the issue's latest conclusion for `rate-limit` is an agent record with outcome `unchanged` listing `src/limit/cap.ts`
- **THEN** the check reports no confirmation item for `rate-limit`, and the ship gate payload has no "Needs your confirmation" line for it

#### Scenario: Record misses a file
- **WHEN** the record lists only `src/limit/cap.ts` and the diff also changes `src/limit/window.ts`
- **THEN** the check reports the confirmation item for `rate-limit` naming both files

#### Scenario: Newer changed record wins
- **WHEN** the issue has an agent `unchanged` record for `rate-limit` listing `src/limit/cap.ts`, then a newer agent `changed` record for the same capability
- **THEN** the check reports the confirmation item for `rate-limit`

#### Scenario: Protected change of other files
- **WHEN** the latest conclusion for `rate-limit` is a human `changed` listing `src/limit/old.ts`, and the ship diff changes only `src/limit/cap.ts` under `rate-limit` with no `updated` row for its spec
- **THEN** the check reports the confirmation item for `rate-limit`

#### Scenario: Superset record
- **WHEN** the latest `unchanged` record lists `src/limit/cap.ts` and `src/limit/window.ts`, and the ship diff changes only `src/limit/cap.ts` under `rate-limit`
- **THEN** the check reports no confirmation item for `rate-limit`

#### Scenario: Constraints without a decision
- **WHEN** the diff changes `specs/constraints.md` and adds nothing under `specs/decisions/`
- **THEN** the check reports an error and `spec_gate ship` refuses

#### Scenario: Constraints with a decision
- **WHEN** the diff changes `specs/constraints.md` and adds `specs/decisions/0007-cap.md`
- **THEN** the check reports no error with only a `specs/constraints.md` `updated` row, and the ship gate payload lists both files for explicit approval

#### Scenario: Changed durable doc without a row
- **WHEN** the diff changes `specs/glossary.md` and the table has no row for it
- **THEN** the check reports an error naming `specs/glossary.md`

### Requirement: Ship tool
`change_ship` SHALL refuse, pushing and opening nothing, unless all of these hold:
- the change is in `ship`, the tree is clean, and the current branch is the issue's `Branch` line;
- when the issue has a `PR` line, the pull request it names is open, not merged, was opened by the current account, and its body holds `Refs #<change>`;
- the ship gate has an approved result not listed by a newer `stale` comment, and HEAD is reviewed against its `head_sha`;
- HEAD is reviewed (see "Reviewed HEAD");
- no human comment (a human voice as pull-request-feedback "Human voices" defines it: not own, by a `write` or `admin` author) on the change issue was created or edited after the valid ship gate result was written, other than a reply the result recorded, and the issue's gate digest equals the one the ship gate request recorded;
- every file of the change diff is in some unit's `Files` (exact or glob) or under `specs/`;
- when the issue has no `PR` line, no open pull request has the change branch as head, other than one the current account opened whose body holds `Refs #<change>`.

When the freshness condition is the only reason to refuse, `change_ship` SHALL write a `stale` comment listing `ship`, so the next step asks for the ship gate again, and SHALL do nothing else.

Before the refusals above, `change_ship` SHALL first poll pull request feedback for the pull request its `PR` line names (see pull-request-feedback "Feedback poll") and MUST refuse, pushing and promoting nothing, when the poll fails, ingests new feedback, or cannot read the permission of a commenter. When nothing refuses, it SHALL then sync the change's ledger (see ledger-store "Ledger sync"); when the result is not `synced`, it MUST refuse, naming the cause, and push and open nothing. The commit it checked SHALL be the commit it pushes (command-guards "Guarded push", pinned refspec), and it MUST refuse when HEAD, the branch or the ledger tip changed since the checks. A `PR:` line `change_ship` wrote itself, on the no-`PR` path, MUST NOT count as a change of the gate digest. Otherwise it SHALL push the branch through `guardedPush`, then:
- **with a `PR` line**: write the rendered body and status comment (pull-request-surface "Pull request rendering on push"), make the pull request ready with `markReady` when it is a draft, and request a review from each login of the project config `ship.reviewers` other than the current login. It MUST NOT open another pull request. A failed reviewer request SHALL be named in the tool result and MUST NOT fail the ship;
- **without a `PR` line** (a change that reached `ship` before draft pull requests existed): open exactly one pull request, not a draft, from the change branch to the integration branch, with the rendered body, and write `PR: #<n>` in the ownership lines. An open pull request the current account opened with `Refs #<change>` SHALL be adopted instead of opening a second one, and made ready when it is a draft. Reviewers SHALL be requested as above, and the status comment posted.

The pull request body SHALL be the one pull-request-surface "Pull request body" defines, and MUST NOT hold a closing keyword (`close`, `fix` or `resolve` in any form) followed by an issue reference; such a phrase taken from `## What changes` SHALL be rewritten to `Refs #<n>`. After that, `change_ship` SHALL post an own `ship` record with id `ship.<pr>.<pushed head>`, holding the pull request, the pushed head and the confirmation items the ship gate showed. The marker kind `ship` SHALL be registered.

#### Scenario: One pull request
- **WHEN** every refusal condition is false, the issue has no `PR` line and `change_ship` runs
- **THEN** the branch is pushed, exactly one pull request is open for the change branch, it is not a draft, its body says `Refs #<change>`, and the issue's ownership lines hold `PR: #<n>`

#### Scenario: Draft promoted
- **WHEN** every refusal condition is false, the issue has `PR: #41`, pull request 41 is a draft opened by the current account, and `ship.reviewers` is `[alice, bob]`
- **THEN** the branch is pushed, pull request 41 is ready for review, alice and bob are requested as reviewers, no other pull request exists for the change branch, and a `ship` record for #41 is posted

#### Scenario: Retry after a partial promotion
- **WHEN** a previous `change_ship` marked pull request 41 ready and failed before the `ship` record
- **THEN** a second `change_ship` calls no failing `markReady`, opens no pull request, and posts the `ship` record

#### Scenario: Self review not requested
- **WHEN** `ship.reviewers` is `[naicoi]` and the current login is `naicoi`
- **THEN** no review is requested and the ship succeeds

#### Scenario: Foreign pull request on the PR line
- **WHEN** the issue has `PR: #41` and pull request 41 was opened by another account
- **THEN** `change_ship` refuses, naming #41, and nothing is pushed

#### Scenario: Commit after the reviewed SHA
- **WHEN** the review gate's `head_sha` is `c3` and a non-merge commit `d4` is HEAD
- **THEN** `change_ship` refuses, naming `d4` and `c3`, and nothing is pushed

#### Scenario: File outside every unit
- **WHEN** the change diff modifies `src/extra.ts`, which no unit's `Files` lists and which is not under `specs/`
- **THEN** `change_ship` refuses, naming `src/extra.ts`

#### Scenario: Another pull request open
- **WHEN** the issue has no `PR` line and someone else opened a pull request from the change branch
- **THEN** `change_ship` refuses, naming that pull request

#### Scenario: Retry after a partial ship
- **WHEN** a previous `change_ship` opened pull request 41 and failed before writing `PR: #41`
- **THEN** a second `change_ship` adopts pull request 41, writes `PR: #41`, and opens no other pull request

#### Scenario: Human comment after the ship gate
- **WHEN** after the ship gate result was written a human commented on the change issue
- **THEN** `change_ship` refuses as stale, writes a `stale` comment listing `ship`, and the next step asks to request the ship gate again

#### Scenario: Forge approval then ship
- **WHEN** a writer approved the ship gate with 👍 and a reply on the pull request, and nothing else changed
- **THEN** `change_ship` does not count the reply as new input and promotes the pull request

#### Scenario: Closing keyword in the Proposal
- **WHEN** the first paragraph of `## What changes` says "Closes #12"
- **THEN** the pull request body says "Refs #12" and holds no closing keyword

#### Scenario: Clean merge after the ship gate
- **WHEN** the ship gate was approved at `c3` and a clean merge of `origin/main` is HEAD
- **THEN** `change_ship` does not refuse for the ship gate or for review, and opens the pull request

#### Scenario: Ledger not pushed
- **WHEN** every other refusal condition is false and `origin` rejects or cannot be reached for the ledger push
- **THEN** `change_ship` refuses, naming the ledger sync, and pushes no branch and opens no pull request

#### Scenario: Feedback after the last build push
- **WHEN** the ship gate is approved, `PR: #41` names a draft, and after the last poll a writer commented on pull request 41
- **THEN** `change_ship` ingests the comment as a feedback round, refuses, and pull request 41 stays a draft

#### Scenario: Retry after PR line written
- **WHEN** a previous `change_ship` on the no-`PR` path wrote `PR: #41` and failed before the `ship` record
- **THEN** a second `change_ship` does not refuse as stale for that line and posts the `ship` record

#### Scenario: HEAD moved during the checks
- **WHEN** a commit lands on the change branch after `change_ship` checked HEAD and before the push
- **THEN** `change_ship` refuses, naming both commits, and pushes nothing

#### Scenario: Ship gate not approved
- **WHEN** the ship gate has no valid approved result
- **THEN** `change_ship` refuses, naming the ship gate

### Requirement: Push tool
`change_push` SHALL first poll pull request feedback (see pull-request-feedback) and refuse when the poll fails or ingests new feedback in `ship`. It SHALL push the commit it checked (pinned refspec) and refuse when HEAD, the branch or the ledger tip changed since the checks. It SHALL refuse, pushing nothing, unless the change is in `build`, `review` or `ship`, the tree is clean, the current branch is the issue's `Branch` line, the ledger sync result is `synced` (see ledger-store "Ledger sync"), and no commit message from the pushed head (or from `Base` when nothing is pushed) to HEAD holds a closing reference. The approved plan gate that moved the change into `build` SHALL be the permission to push the change branch; nothing SHALL be pushed in an earlier phase. It SHALL then act by the state of the pull request:

- **No `PR` line**: only in `build`, otherwise it refuses and names `change_ship`. It SHALL refuse when an open pull request from the change branch exists that the current account did not open or whose body lacks `Refs #<change>`, naming it. It SHALL push through `guardedPush`, open a draft pull request from the change branch to the integration branch with the rendered body (or adopt the open own one with `Refs #<change>`), write `PR: #<n>`, and post the status comment. Each step SHALL be skipped when already done, so a retry resumes.
- **A draft pull request**, open and not merged: HEAD MUST descend from the pushed head. It SHALL push through `guardedPush` and render the body and status comment. The reviewed HEAD, `Files` and `durable-docs` conditions MUST NOT apply, in any phase, because `change_ship` checks them before the draft becomes ready; no `ship` record SHALL be posted.
- **A ready pull request**, open and not merged: only in `ship`. The pushed head MUST exist, HEAD MUST be reviewed and descend from the pushed head, every file of the change diff MUST be in some unit's `Files` or under `specs/`, and the `durable-docs` check MUST report no error. When the commits from the pushed head to HEAD change a file under `specs/`, or the `durable-docs` check now has a confirmation item the latest `ship` record does not list, `change_push` SHALL also require a valid approved ship gate result whose `head_sha` is HEAD, and refuse naming the ship gate otherwise. It SHALL then push through `guardedPush`, render the body and status comment, and post an own `ship` record with the new pushed head and the confirmation items shown.

A merged or closed pull request SHALL be refused. When HEAD equals the pushed head, `change_push` SHALL push nothing, still write a body or status comment that failed before, and report that there is nothing to push.

#### Scenario: Draft opened at build
- **WHEN** the change is in `build` with no `PR` line, the tree is clean and the ledger syncs
- **THEN** `change_push` pushes the branch, a draft pull request from the change branch is open, the issue holds `PR: #<n>`, the pull request has one status comment, and no `ship` record is posted

#### Scenario: Milestone push on a draft
- **WHEN** the change is in `build`, `PR: #41` names a draft, and U1 was finished after the last push
- **THEN** `change_push` pushes HEAD, pull request 41's body shows U1 ticked, and its status comment shows U1 `done`

#### Scenario: No PR line after build
- **WHEN** the change is in `review` with no `PR` line
- **THEN** `change_push` refuses and nothing is pushed

#### Scenario: Ledger not synced at build
- **WHEN** the change is in `build` with no `PR` line and `origin` cannot be reached for the ledger push
- **THEN** `change_push` refuses, naming the ledger sync, and no pull request is opened

#### Scenario: Foreign pull request at build
- **WHEN** the change is in `build` with no `PR` line and another account opened a pull request from the change branch
- **THEN** `change_push` refuses, naming that pull request, and nothing is pushed

#### Scenario: Unreviewed commits refused
- **WHEN** the pull request is ready, a fix commit `e5` follows the reviewed SHA and no review gate passed at `e5`
- **THEN** `change_push` refuses, naming `e5`, and nothing is pushed

#### Scenario: Reviewed fix pushed
- **WHEN** the pull request is ready, the review gate passed again at `e5` and HEAD is `e5`
- **THEN** `change_push` pushes `e5` to the open pull request's branch

#### Scenario: Feedback arrived
- **WHEN** the change is in `ship`, a human left a new review comment on the pull request and `change_push` runs
- **THEN** the comment is ingested as a feedback round, `change_push` refuses, and nothing is pushed

#### Scenario: Fix touches constraints
- **WHEN** the pull request is ready, the reviewed fix commits change `specs/constraints.md` and add a decision file, and no ship gate was approved at HEAD
- **THEN** `change_push` refuses, naming the ship gate, and the next step asks for the ship gate

#### Scenario: Remote moved
- **WHEN** the pushed head is not an ancestor of HEAD
- **THEN** `change_push` refuses and names the divergence

### Requirement: Ship tools in child sessions
`docs_table`, `change_ship`, `change_push` and `change_close` MUST refuse in a child session.

#### Scenario: Child ships
- **WHEN** a child session calls `change_ship`
- **THEN** the tool refuses and nothing is pushed

### Requirement: Ship next steps
In the `ship` phase, after the checks rule and before the gate, the next step SHALL be, in order:
1. HEAD is not reviewed: new commits need review, with `advance: review`;
2. no `PR` line, or the pull request is a draft: the ship gate steps; an approved ship gate says to run `change_ship`;
3. HEAD equals the pushed head, no `ship` record names that pushed head, and the ship gate has a valid approved result against which HEAD is reviewed: run `change_ship` again; without such a result, the ship gate steps;
4. HEAD equals the pushed head: wait for a human to merge the pull request on the forge;
5. `change_push` would require the ship gate (see "Push tool") and it has no valid approved result at HEAD: the ship gate steps;
6. otherwise: run `change_push`.
A merged or closed pull request is handled earlier, by change-close "Pull request outcome".

#### Scenario: Draft waits for the ship gate
- **WHEN** the change is in `ship` with `PR: #41`, pull request 41 is a draft, and the ship gate is approved
- **THEN** the next sentence says to run `change_ship`

#### Scenario: Ship record missing after promotion
- **WHEN** the change is in `ship`, pull request 41 is ready, HEAD equals the pushed head, no `ship` record names it, and the ship gate is approved at HEAD
- **THEN** the next sentence says to run `change_ship` again

#### Scenario: Waiting for merge
- **WHEN** the change is in `ship` with `PR: #41` open and ready, HEAD equal to the pushed head, and a `ship` record naming it
- **THEN** the next sentence says to wait for a human to merge #41 on the forge

#### Scenario: Unreviewed commits go back to review
- **WHEN** the change is in `ship` with `PR: #41` open and a new commit after the reviewed SHA
- **THEN** the next sentence says the new commits need review and reports `review` as the phase to advance to

#### Scenario: Fix needs the ship gate again
- **WHEN** the change is in `ship` with `PR: #41` open and ready, the review gate passed at HEAD, the fix commits changed `specs/constraints.md`, and the only approved ship gate is at an older HEAD
- **THEN** the next sentence says the change is ready for the `ship` gate, not to run `change_push`

#### Scenario: Reviewed fix ready to push
- **WHEN** the change is in `ship` with `PR: #41` open and ready, and the review gate passed at HEAD, which is ahead of the pushed head
- **THEN** the next sentence says to run `change_push`
