## Context

`brainstorm.md` holds the intent, goals, the chosen approach (one publisher, pushes at milestones) and the build-phase feedback choice. This file records the technical decisions behind them.

Current code paths:
- `src/tools/change-ship.ts` syncs the ledger, runs the refusals of `src/ship/ship-refusals.ts`, pushes with `guardedPush`, opens or adopts the pull request (`pullRequestChoice`), writes `PR:` (`src/ship/ship-writes.ts`) and posts the `ship` record.
- `src/tools/change-push.ts` polls feedback, then requires `ship`, an open pull request, a reviewed HEAD and the durable-docs rules.
- `src/ship/feedback-poll.ts` runs only in `ship` and posts a `review-run` round, a `stale` comment and a move to `review`.
- `src/ship/pr-body.ts` renders the body at ship (`- [x] U1 — title` list).
- `src/forge/types.ts` has no draft field, no ready or reviewer operation.
- `src/forge/markers.ts` requires a YAML block in every tool comment (forge-markers "Comment marker format").
- Unit commits are not tied to units; receipts hold only pre and post SHAs.

## Goals / Non-Goals

**Goals:** see `brainstorm.md` Goals; technically: one renderer, one writer per surface, no new ledger kind, no new dependency, both adapters through the contract suite.

**Non-Goals:** gates on the pull request (#61), issue body reshape and migration (#62), merge automation.

## Decisions

### D1 Pure renderer, two writers
`src/ship/pr-surface.ts` exports pure functions `renderPullRequest(input)` → `{ title, body }` and `renderStatus(input)` → comment body. The input is built from `ChangeState` (units, receipts, starts, blocked units, findings, own records) plus the check summary of the pushed head. Only `change_push` and `change_ship` call it and write. `unit_start`/`unit_finish` stay ledger-only. Rejected: unit tools or hooks writing to the forge (see `brainstorm.md` alternatives B and C).

### D2 Milestones are derived, no new record kind
Milestones (unit started, unit done, unit blocked, pull request feedback ingested, ready for review) are derived from ledger entries and own records already in the change state, newest first, the last 15. Sources: `unit-start` entries, receipts, the record that blocked a unit, `pull-request` finding summaries and feedback `review-run` records, and `ship` records (ready). "Draft opened" has no record and is not a milestone. No `push` record is added, so ledger-store's six kinds stay unchanged. In `build` and `review` `change_push` posts no `ship` record on the issue (fewer issue comments). The `ship` record stays for pushes in `ship`, where `change_push` uses it for the confirmation items.

### D3 Surface marker without YAML
The status comment starts with `<!-- livespec:surface:status -->` and holds markdown only. A surface marker is not a record: `parseMarked` ignores it, it is never part of the change state, and it is found again only by `author = current login` plus the marker line. forge-markers gains a requirement for it. The feedback poll treats it as own. Rejected: a marked comment with an empty YAML block (still YAML, and a record kind that tools would read).

### D4 Draft state on both forges
`PullRequest.draft: boolean`. `createPullRequest({ …, draft })`, `markReady(n)` and `requestReviewers(n, logins)` are added to `Forge`.
- GitHub: create with REST `draft: true`; `draft` read from the REST field. Ready needs GraphQL `markPullRequestReadyForReview(input: { pullRequestId })` with the REST `node_id`, issued through `gh api graphql`. Reviewers: `POST /pulls/{n}/requested_reviewers`. When GitHub rejects a draft (422, plans without draft support), the adapter opens the pull request with the title prefix `WIP: ` instead, and treats the prefix as draft. `markReady` then removes the prefix.
- Gitea: draft is the title prefix `WIP: `; `draft` is true when the title starts with `WIP:` or `[WIP]` (case-insensitive, the Gitea defaults). `markReady` rewrites the title without the prefix; `updatePullRequest` keeps the prefix on a draft when it gets a new title. Reviewers: `POST /pulls/{n}/requested_reviewers`.
- `closePullRequest(n)` (REST `state: closed` on both) is added for abandon (D13). `CachedForge` refuses the new writes in read-only mode like the others.

### D5 `change_push` by pull request state
Push permission: the issue says approving `define` allows pushing. The spec ties it to the approved plan gate that moves the change into `build`, which is stricter and equivalent in practice: `change_push` refuses before `build`, and `build` requires both the define and the plan approvals.

- **No `PR` line, change in `build`**: open the draft. The refusals are: clean tree, current branch is the `Branch` line, no closing reference in the commit messages since `Base`, and the ledger synced (as `change_ship`, so `origin` never holds a branch whose ledger is missing). A pull request that the current account opened from the branch with `Refs #<change>` is adopted. Any other pull request from the branch is refused. Then: push, create the draft, write `PR: #n`, post the status comment. Each step is idempotent, so a retry resumes.
- **Draft pull request, change in `build` or `review`**: build rules. The refusals are: clean tree, branch, HEAD descends from the pushed head, no closing references in `pushedHead..HEAD`, and the ledger synced. The reviewed HEAD, Files and durable-docs refusals are skipped, because a draft is work in progress. Then push, re-render the body (versioned write, one retry), and edit the status comment (or post it if missing).
- **Ready pull request**: today's ship rules, `ship` phase only.

The feedback poll still runs first in every case.

### D6 `change_ship` promotes
`shipLocalRefusal` drops "the issue already records PR". With a `PR` line, the named pull request must be open, not merged, opened by the current login, and its body must hold `Refs #<change>`; otherwise the tool refuses. After every refusal passes: ledger sync, push, re-render the body, `markReady` (skipped when already ready, so a retry is safe), `requestReviewers` of `ship.reviewers` minus the current login (GitHub rejects self-review requests), edit the status comment, then post the `ship` record. A failed reviewer request is reported in the result and does not fail the ship, because the pull request is already ready. When `markReady` succeeded but the `ship` record failed, the ship next steps name `change_ship` again (HEAD equals the pushed head and no `ship` record names it). With no `PR` line (a change started before this version), the tool opens the pull request ready, as today.

### D7 Build-mode feedback
`pollTarget` accepts `build` and `ship`, and still skips `review`: a review round is running then, and the poll resumes when the change returns to `build` or reaches `ship`. In `build` the poll ingests the same items with the same keys, but:
- it appends one `finding-summary` entry per routed unit, plus one with no unit, with `subject: pull-request`, `completed: true`, `feedback_keys` and the findings;
- routing: a located review comment goes to the unit whose `Files` match its path. A failing check goes to the unit of the newest commit at or before the pushed head that has a `Livespec-Unit` trailer. A conversation comment or review body is `needs-decision` and raises a non-blocking question through the routing question path. A finding whose unit is done, or that has no unit, has no unit;
- no `review-run`, no `stale`, and no move are written, and `review_rounds` does not change.

Blocking: unit findings block `unit_finish` through the existing `tickBlocking`; a `pull-request` summary is never a unit review (`completedReviewAt` ignores it). Findings with no unit, while unresolved, hold the change in `build`. The next step names `unit_amend --add`, `finding_rebut` or the question, and no advance is reported. Resolution: when a check that was ingested as failing reports `success` on a newer pushed head, the poll appends a `pull-request` summary for the same unit with no finding at `check:<name>`, which the existing "Resolution by review" rule treats as resolved. Human comments resolve by rebuttal or by an answered question. `ingestedKeys` reads `feedback_keys` of these summaries as well as of `review-run` records, so ship-mode never re-ingests a build-mode item.

### D8 Trailer and receipt commits
`unit_start` writes `trailers: true` in the `unit-start` entry. `unit_finish` lists the unit's commits with `git log --first-parent --no-merges <pre>..<tip>`, where `<tip>` is HEAD, or for a merged lane unit the lane head that the merge at HEAD brought in as its second parent (the same commit `finish-gate.ts` already resolves for reviews). Commits an integration merge brings in are thus never the unit's. The trailer is read from the last paragraph of each message with `/^Livespec-Unit:[ \t]*(U\d+)[ \t]*$/m`. When `trailers` is true and a commit lacks `Livespec-Unit: U<n>` or carries another unit, `unit_finish` refuses before running `Verify`, names the commits and says how to fix them (`git rebase -i` with reword, or `git commit --amend --trailer`). The refusal does not count as an attempt. The receipt gains `commits` (full SHAs, oldest first) for every unit, with or without trailers. The implementer packet's prohibitions are unchanged; its task text gains the trailer line for the unit.

### D9 Milestone next steps in `build`
After the started and receipted rules and before the next-unit rule, `build` gains two steps:
1. no `PR` line: "Open the draft pull request with change_push.";
2. the PR is a draft and a done unit's latest receipt `post.sha` is not reachable from the pushed head: "Push the finished units with change_push."

The change state gains `pr.draft` and `unpushedUnits`, computed with `git merge-base --is-ancestor <post.sha> <pushed head>` while the state is built. Both steps are skipped while the forge is read-only. A "CI needed" milestone needs no rule: `change_push` on a draft pushes HEAD whenever it is called, so the agent can push work in progress to get CI. Because the step holds `build` while a unit is unpushed, every done unit is pushed before the change advances to `review`.

### D10 Small-fix lane
`fixPullRequestBody` adds `Status: tests passed at <short sha> · lane <outcome>` as its first line, refreshed by every `fix_ship`. There is no status comment.

### D11 Config `ship.reviewers`
A list of logins in the project config. A value that is not a list of strings is reported as a warning and ignored; the default is an empty list.

### D12 #59 follow-ups
The test `tests/ledger/records.test.ts` "No ledger" checks that `readOwnRecords` on a change with no `refs/livespec/<n>` returns no ledger records and no warning. The test `tests/forge/ledger-kinds-static.test.ts` scans `src/**/*.ts` for `writeMarked(` and `registerKind(` calls whose first argument is a ledger kind literal, or a `*Comment(` helper that returns a ledger `AppendInput` and is passed to `createComment`. It fails when it finds one. These are tests only.

### D14 Resolving pull request findings (apply-time ruling, Task 6 review)
Build entries hold only new items, so "a later entry no longer reports it" would silently clear a still-failing check. A `check:<name>` finding resolves only by a recovery entry keyed `check-passed:<head>:<name>`. "Descends from the pushed head" is read as "a later record at another head", because the record readers are pure and have no git; force-push or rebase is an accepted limit. A change-level finding is fixed through an added unit: `unit_amend --add` accepts `Fixes: finding:<ref>:<index>`, the implementer packet carries the finding, and the finding resolves when that unit is done. A poll-raised question that could not be sent stays in `## Questions`; the next step says to send it with `spec_question`.

### D13 Abandon with a draft
After a `new-dependency` D/drop, `change_close --abandon` accepts a change whose `PR` line names an own open draft: it comments the reason on the draft and closes it (`closePullRequest`), each step skipped when done, then closes as today. A ready pull request is never closed by the tool; a human closes it first. Freshness (subagent-packets) ignores the status comment and pull request comments already ingested by a build feedback round, since they reach the unit as findings.

### D15 Final-review hardening (apply-time)
The whole-branch review found boundary bugs; the fixes: one `linkedPullRequest` check (head = `Branch`, base = integration branch, own, `Refs #n`, needed state) before every write to the `PR` line's pull request, re-read before abandon closes it; `change_ship` polls feedback first and refuses on ingest, poll failure or an unreadable commenter permission; every branch push pins the checked SHA (`<sha>:refs/heads/<branch>`, guard accepts only full hex) and re-checks HEAD, branch and ledger tip at the push; the `PR:` line written by `change_ship` itself is excluded from the gate digest comparison; context-aware Markdown neutralizing with GFM-parse assertions; questions reconciled per poll and carrying the comment text; CI provenance through recorded lane merges, recovery only with no same-name failure, re-ingest after recovery; unpushed units `unknown` holds `build`; issue titles stripped of `WIP:`/`[WIP]`; `change_ship` split into check, push and resumable publish steps, `ship` record only after a written body and a ready read, status rendered after the record; abandon reason escaped; D/drop follow-up with a ready PR says to close it first.

## Risks / Trade-offs

- [The pull request lags the ledger between milestones] → the next step names `change_push` after every tick; the full state is always in the ledger.
- [Human edits to the pull request body are overwritten] → the body ends with a line saying it is generated, and that changes go to the issue or the units.
- [GitHub draft unsupported on some plans] → the `WIP: ` prefix fallback (D4), so both forges behave the same.
- [Self-review requests fail on a shared account] → the current login is dropped from the reviewers (D6).
- [Unit-less pull request findings stall `build`] → the next step names the three ways out; `finding_rebut` already exists.
- [Trailer refusals for agents used to plain commits] → the implementer packet and the refusal message name the exact trailer; units started before the upgrade are exempt.
- [More forge calls per push (body plus status plus checks)] → only at milestones; each is one call.

## Migration Plan

No data migration. Every change in `build` gets a draft: one already in `build` at upgrade time is asked for `change_push` by the next step and gets its draft then (decided over skipping older changes, because the draft is the point of the change and costs nothing). Units started before the upgrade carry no trailer requirement. A change already past `build` with no `PR` line keeps today's path: `change_ship` opens a ready pull request. To roll back, the draft stays a draft and the older `change_ship` refuses because of the `PR` line; finishing such a change needs this version.

## Open Questions

None.
