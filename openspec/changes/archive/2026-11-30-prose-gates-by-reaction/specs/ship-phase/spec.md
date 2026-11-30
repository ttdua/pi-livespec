## MODIFIED Requirements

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

The pull request body SHALL be the one pull-request-surface "Pull request body" defines, and MUST NOT hold a closing keyword (`close`, `fix` or `resolve` in any form) followed by an issue reference; such a phrase taken from the Proposal SHALL be rewritten to `Refs #<n>`. After that, `change_ship` SHALL post an own `ship` record with id `ship.<pr>.<pushed head>`, holding the pull request, the pushed head and the confirmation items the ship gate showed. The marker kind `ship` SHALL be registered.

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
- **WHEN** the Proposal's first paragraph says "Closes #12"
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
