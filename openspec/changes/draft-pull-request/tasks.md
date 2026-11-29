## 1. Forge draft, ready, reviewers and close

Blocked by: none

- [x] 1.1 Add `draft` to `PullRequest`, `draft?` to `createPullRequest`, and `markReady`, `requestReviewers`, `closePullRequest` to `Forge` (`src/forge/types.ts`); refuse the new writes in read-only mode in `CachedForge` (`src/forge/cache.ts`)
- [x] 1.2 Contract tests in `tests/forge/contract.ts` for "Draft round trip", "Ready is idempotent", "Close round trip" and the read-only refusal, run against both adapters and `memory-forge.ts`
- [x] 1.3 GitHub adapter (`src/forge/github.ts`, fake `tests/forge/fake-gh`): REST `draft`, GraphQL `markPullRequestReadyForReview` via `gh api graphql`, 422 fallback to the `WIP: ` prefix with title kept on update, `requested_reviewers`, `state: closed`
- [x] 1.4 Gitea adapter (`src/forge/gitea.ts`, `gitea-dto.ts`, `tests/forge/fake-gitea.ts`): `WIP:`/`[WIP]` draft detection, prefix on create and kept on title update, `markReady` strips it, `requested_reviewers`, `state: closed`

## 2. Surface markers

Blocked by: none

- [x] 2.1 `writeSurface(name, markdown)` and surface-marker detection in `src/forge/markers.ts`; `parseMarked` and `filterMarked` skip surface comments without warning, whoever wrote them; `assertOwnMarkedComment` accepts own surface comments
- [x] 2.2 `isOwn` in `src/ship/feedback.ts` treats own surface comments as own
- [x] 2.3 Tests in `tests/forge/markers.test.ts` and `tests/ship/feedback.test.ts` for the forge-markers "Surface markers" and pull-request-feedback "Own status comment" scenarios

## 3. Unit trailer and receipt commits

Blocked by: none

- [x] 3.1 `trailers: true` in new `unit-start` entries and optional `commits` in `ReceiptData` (`src/evidence/records.ts`), old records stay valid
- [x] 3.2 Unit commit range helper: first-parent non-merge commits from the pre SHA to HEAD, or to the merged lane head (reuse the lane-head resolution of `src/subagents/finish-gate.ts`), with the `Livespec-Unit` trailer of each
- [x] 3.3 `unit_finish` refuses on a missing or foreign trailer before `Verify`, without counting an attempt, and writes `commits` into the receipt (`src/tools/unit-finish.ts`, `src/evidence/refusals.ts`); pending units check the test-only commit too
- [x] 3.4 Implementer packet task names the trailer (`src/subagents/` packet builder)
- [x] 3.5 Tests for every unit-evidence "Unit commit trailer" and "Receipt" scenario, and subagent-packets "Packet names the trailer"

## 4. Pull request surface renderer

Blocked by: 2, 3

- [x] 4.1 Pure `renderPullRequest` and `renderStatus` in `src/ship/pr-surface.ts`: checklist `- [ ] **U<n>** title`, `<details>` per unit, Durable docs, review result, `Refs #<n>`, generated-by line; neutralize markers, `</details>`, task items and closing keywords from issue text; status table and the 15 newest milestones derived per D2
- [x] 4.2 Replace `src/ship/pr-body.ts` `pullRequestBody` with the renderer (keep `neutralizeClosing`/`closingReferences` exports)
- [x] 4.3 `publishSurface` helper: versioned body write with one retry, find-or-create the status comment by marker and login (oldest wins), result reports failures without throwing
- [x] 4.4 Tests for every pull-request-surface scenario

## 5. change_push from build and change_ship promotion

Blocked by: 1, 4

- [x] 5.1 Config `ship.reviewers` in `src/config.ts` with the init-and-doctor scenarios
- [x] 5.2 `change_push` (`src/tools/change-push.ts`): phases `build`/`review`/`ship`, ledger sync before push, closing-reference check, three modes (no `PR` line → open or adopt draft, write `PR:`, status; draft → push and render; ready → today's ship rules plus render); retry of failed renders when nothing to push
- [x] 5.3 `change_ship` (`src/tools/change-ship.ts`, `src/ship/ship-refusals.ts`): allow an own open `PR` line, render, `markReady`, `requestReviewers` minus the current login, status comment, `ship` record; no-`PR` path opens ready
- [x] 5.4 Pull request state `draft` (`src/ship/pull-request.ts`, `src/engine/state-types.ts`) and ship next steps 2–3 (`src/ship/ship-steps.ts`)
- [x] 5.5 Ledger sync in `change_push` (ledger-store "Sync result and triggers")
- [x] 5.6 Tests for every ship-phase scenario of "Ship tool", "Push tool" and "Ship next steps"

## 6. Build feedback rounds

Blocked by: 3, 5

- [x] 6.1 `pollTarget` accepts `build` (`src/ship/feedback-poll.ts`); build mode routes items (Files match for located comments, newest trailered commit for checks, `needs-decision` → no unit plus a question) and appends `finding-summary` entries with `role`/`subject` `pull-request`, `feedback_keys`; no `review-run`, `stale` or move
- [x] 6.2 Check recovery: a `pull-request` entry with no finding at `check:<name>` when a previously failing check passes on the new pushed head
- [x] 6.3 `ingestedKeys` reads `feedback_keys` of `pull-request` summaries; `completedReviewAt` and unit-review readers ignore them (`src/subagents/records.ts`); resolution by a later unit review at a descendant HEAD for located unit findings
- [x] 6.4 Freshness before finish skips surface comments and ingested pull request comments (`src/subagents/` freshness check)
- [x] 6.5 Tests for pull-request-feedback "Feedback poll", "Feedback round", "Build feedback round", review-findings "Pull request findings during build", subagent-packets "Freshness before finish" scenarios

## 7. Build next steps and change state

Blocked by: 5, 6

- [x] 7.1 `unpushedUnits` in the change state (`src/engine/snapshot.ts`, `state-types.ts`)
- [x] 7.2 Next step rule 17 (open draft, push unpushed units) and rule 18's change-level pull request finding step; renumber the rule comments in `src/engine/next-step.ts`; gate sentence for a draft
- [x] 7.3 `Fixes: finding:<ref>:<index>` unit field: parse it (`src/core/change.ts`), let `unit_amend --add` validate it against unresolved change-level findings (`src/tools/unit-amend.ts`), add the finding as an implementer packet source (`src/subagents/sources-records.ts`), and resolve the finding when that unit is done (`changeLevelFindings`); the change-level next step names `spec_question` for an unsent question
- [x] 7.4 Tests for the flow-engine scenarios (Draft before the first unit, Push after a finished unit, Read-only forge skips the draft step, Unpushed units hold build, Build complete, Draft and unpushed units), unit-planning "Add a unit that fixes a finding"/"Fixes names an unknown finding", subagent-packets "Fixed finding in the packet", review-findings "Fixed by an added unit"/"New entry does not resolve a failing check"

## 8. Abandon with a draft

Blocked by: 1, 5

- [ ] 8.1 `change_close --abandon` accepts D/drop with an own open draft: comment the reason, `closePullRequest`, then close as today; refuse a ready open pull request (`src/tools/change-close.ts`, `src/ship/close.ts`)
- [ ] 8.2 discovered-dependencies follow-up text names the draft close
- [ ] 8.3 Tests for the change-close "Closed without merge" scenarios

## 9. Small-fix status line

Blocked by: none

- [ ] 9.1 `fixPullRequestBody` first line `Status: tests passed at <short sha> · lane <outcome>` (`src/fix/pr-body.ts`)
- [ ] 9.2 Tests for small-fix-lane "Fix pull request body" scenarios and pull-request-surface "No status comment on a fix"

## 10. #59 follow-up tests

Blocked by: none

- [ ] 10.1 `tests/ledger/records.test.ts` "No ledger": `readOwnRecords` with no `refs/livespec/<n>` returns no ledger records and no warning
- [ ] 10.2 `tests/forge/ledger-kinds-static.test.ts`: scan `src/**/*.ts` and fail on `writeMarked`/`registerKind` with a ledger kind literal or a ledger `AppendInput` helper passed to `createComment`

## 11. Docs

Blocked by: 5, 6, 7, 8

- [ ] 11.1 `README.md` and `README.vi.md`: build opens a draft pull request, milestones, trailer, `ship.reviewers`, ship promotes the draft
- [ ] 11.2 `docs/architecture.md`: the pull request surface and its writers
