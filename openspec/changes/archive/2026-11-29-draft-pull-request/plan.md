# Draft pull request from build Implementation Plan

> Executed via `/opsx-apply`, which chooses the executor.
> Spec reference: this change's `specs/` and `design.md` (decisions D1–D13); intent in `brainstorm.md`.

**Goal:** Open a draft pull request at the start of `build`, keep its body (unit checklist) and one status comment current at each milestone push, ingest its feedback as unit findings during build, and let `change_ship` promote the draft instead of opening a pull request.

**Architecture:** One pure renderer (`src/ship/pr-surface.ts`) turns `ChangeState` into the body and the status comment. Only `change_push` and `change_ship` push and write them, so the evidence tools stay ledger-only and offline-capable. The forge gains draft, ready, reviewer and close operations behind the shared `Forge` contract, and the feedback poll gains a build mode that writes `finding-summary` ledger entries instead of review rounds.

**Tech Stack:** TypeScript (Bun, `bunx vitest`, `bunx tsc --noEmit`), `gh api` / `gh api graphql`, Gitea REST, git plumbing through `src/engine/git.ts`.

## Global Constraints

- Pushes only through `guardedPush` (`src/guard/push.ts`); ledger sync before every branch push.
- No new ledger kind (the six kinds of ledger-store stay); no YAML in the pull request body or status comment.
- Body writes are versioned (`updatePullRequest(n, p, expect)`) with one retry after re-read.
- Repository text in English; tests offline (fake `gh`, loopback fake Gitea).
- Apply `~/.agents/skills/coding-standards/SKILL.md`: one responsibility per file/function; no god functions in `change-push.ts` / `change-ship.ts` — split mode handlers into `src/ship/` modules.
- Verify per task: `bunx vitest run <task tests>`; at the end `bunx tsc --noEmit` and `bunx vitest run`.
- Every commit of this change itself may use normal messages (the trailer rule applies to livespec-managed changes, not to this repo's superspec flow).

## Review Focus

1. A `- [ ]` or `<!-- livespec:` line inside a unit title or Proposal → must not add a task or a marker to the body (Task 4 tests "Task item in the Proposal", "Forged marker in a unit title").
2. `change_push` retried after a crash between create-draft and `PR:` write → must adopt, never open a second pull request (Task 5 test "Retry after partial draft open": create succeeds, `writePrLine` throws, rerun adopts).
3. Integration merge (`change_sync`) inside a unit's range → no trailer refusal (Task 3 test "Integration commits not checked").
4. A human comment on the draft between polls → the build round ingests it once; ship poll never re-ingests it (Task 6 test "Build item not ingested again at ship").
5. GitHub draft rejected (422) → `WIP: ` fallback; `markReady` strips it; title update keeps it (Task 1 test "Draft not supported").
6. A build-phase poll that ingests feedback → must not block the fix push (Task 5 test "Build feedback does not refuse push").
7. Existing fixtures committing unit work without trailers → update helpers, never weaken the refusal (Task 3 Step 7).
8. A `change_sync` merge at HEAD → `unitTip` stays HEAD; only a recorded lane merge changes the tip (Task 3 test "Integration commits not checked").

---

## Contracts

| Name | new / modified | Shape | public |
|---|---|---|---|
| `PullRequest.draft` | modified | `draft: boolean` on `PullRequest` (`src/forge/types.ts`) | yes |
| `Forge.createPullRequest` | modified | `createPullRequest(p: { head: string; base: string; title: string; body: string; draft?: boolean }): Promise<PullRequest>` | yes |
| `Forge.markReady` | new | `markReady(n: number): Promise<PullRequest>`; no-op on a ready pull request; returns the pull request as read after the write, and a title write is versioned (final review I6: `promote` confirms ready on that return before reviewers and the ship record) | yes |
| `guardedPush` refspec | modified | `src/guard/push.ts`: `guardedPush(exec, root, remote, refspec)` accepts `HEAD:refs/heads/<branch>` or `<sha>:refs/heads/<branch>` with `<sha>` a full 40- or 64-hex commit id, and throws `GitError` without running git for any other source (final review I2: the commit a tool checked is the commit it pushes; `change_push` and `change_ship` pass the checked SHA) | yes |
| `linkedPullRequest` | modified | moved to `src/ship/linked-pull-request.ts`: `linkedPullRequest(forge, state, { login, base, need: "open" \| "draft" \| "ready" }): Promise<{ pr } \| { refused }>` — head = `Branch`, base = integration branch, own, `Refs #n`, state (final review C1); used by `change_push`, `change_ship` and `change_close` | no |
| `ShipPoll` / `runPoll` | modified | moved to `src/ship/poll-gate.ts`; `change_ship` polls first (final review C2) | no |
| `ChangeState.unpushedUnknown` | new | `unpushedUnknown?: string`: set when a done unit has a receipt and the pushed head is unknown or an ancestry check failed; holds `build` (final review I5) | no |
| `Forge.requestReviewers` | new | `requestReviewers(n: number, logins: string[]): Promise<void>`; empty list is a no-op | yes |
| `Forge.closePullRequest` | new | `closePullRequest(n: number): Promise<void>`; no-op when closed | yes |
| `WIP_PREFIX` / `isWipTitle` / `stripWip` | new | `src/forge/wip.ts`: `WIP_PREFIX = "WIP: "`; `isWipTitle(t: string): boolean` (`/^(wip:|\[wip\])\s*/i`); `stripWip(t: string): string` | no |
| `writeSurface` / `parseSurface` | new | `src/forge/markers.ts`: `writeSurface(name: string, markdown: string): string` (throws on a nested `<!-- livespec:` line); `parseSurface(body: string): string \| null` (the name) | yes |
| Surface marker format | new | first line `<!-- livespec:surface:<name> -->`, `<name>` `[a-z0-9-]+`, markdown only | yes |
| `StartData.trailers` | modified | `trailers?: true` in `unit-start` data | no |
| `ReceiptData.commits` | modified | `commits?: string[]` (full SHAs, oldest first) | no |
| Commit trailer | new | `Livespec-Unit: U<n>` in the last message paragraph; regex `/^Livespec-Unit:[ \t]*(U\d+)[ \t]*$/m` | yes |
| `unitCommits` | new | `src/evidence/unit-commits.ts`: `unitCommits(git: Git, pre: string, tip: string): Promise<{ sha: string; unit?: string }[]>` (first-parent, no merges, oldest first) | no |
| `unitTip` | new | `src/evidence/unit-commits.ts`: `unitTip(state: ChangeState, unit: string): string` — `state.subagents.mergedLaneHeads?.[unit]` when the unit's lane was merged, else `state.git.head`; never derived from a merge's parent count | no |
| `Git.unitRangeCommits` | new | `unitRangeCommits(range: string): Promise<{ sha: string; message: string }[]>` in `src/engine/git.ts` (`git log --first-parent --no-merges --reverse --format=%H%x00%B%x1e <range>`); the existing `firstParentCommits(commit, o)` is unchanged | no |
| `milestones` | new | `src/ship/milestones.ts`: `milestones(state: ChangeState): Milestone[]` (newest first, at most 15) | no |
| `openOrAdoptPullRequest` | new | `src/ship/open-pull-request.ts`: `openOrAdoptPullRequest(o: { forge: Pick<Forge, "listPullRequests" \| "createPullRequest">; login: string; change: number; head: string; base: string; title: string; body: string; draft: boolean }): Promise<{ pr: PullRequest; adopted: boolean } \| { refused: string } \| { failed: string }>` — uses `pullRequestChoice`; shared by `change_push` and `change_ship` | no |
| `settleLedger` | modified | moved from `src/tools/change-ship.ts` to `src/ship/ledger-settle.ts`, same signature `settleLedger(w: WriteContext, n: number): Promise<string \| undefined>` | no |
| `openDraftMode` / `pushDraftMode` | new | `src/ship/push-open.ts`: `openDraftMode(w: WriteContext, state: ChangeState, push: PushBranch): Promise<ToolResult<undefined>>` (`PushBranch = (branch: string) => Promise<string | undefined>`, defined in `push-common.ts`; the tool layer owns the guarded push: no `src/ship/` module imports `src/guard/push.ts` or a module that does (command-guards "No tool calls the push path")); `src/ship/push-draft.ts`: `pushDraftMode(w: WriteContext, state: ChangeState, push: PushBranch): Promise<ToolResult<undefined>>` | no |
| `promote` | new | `src/ship/promote.ts`: `promote(forge: Forge, pr: PullRequest, reviewers: string[], login: string): Promise<{ reviewersFailed?: string }>` (`markReady` only when `pr.draft`) | no |
| `buildRound` | new | `src/ship/build-feedback.ts`: `buildRound(t: Target, items: FeedbackItem[], checks: CheckSummary): Promise<FeedbackPollResult>` (routes items, appends `pull-request` summaries, appends recovery summaries) | no |
| `changeLevelFindings` | new | `src/subagents/records.ts`: `changeLevelFindings(marked: MarkedComment[], answered: Set<string>, units?: Pick<Unit, "done" \| "fixes">[]): UnresolvedFinding[]` (Task 7: a done unit whose `fixes` names a finding resolves it) — unresolved blocking findings of `pull-request` summaries with no unit | no |
| `Unit.fixes` | new | `fixes: string[]` on the parsed unit (`src/core/change.ts`), from the field `Fixes: finding:<ref>:<index>[, …]` | yes |
| `scanLedgerCommentWrites` | new | `tests/forge/ledger-kinds-scan.ts`: `scanLedgerCommentWrites(files: { path: string; text: string }[]): string[]` (offending `path:line`) | no |
| `SurfaceInput` | new | `{ issue: number; title: string; proposal: string; units: SurfaceUnit[]; durableDocs?: string; review?: string; checks?: CheckSummary; milestones: Milestone[]; ledgerIssue: number }` | no |
| `SurfaceUnit` | new | `{ id: string; title: string; done: boolean; state: "pending" \| "started" \| "done" \| "blocked"; details: string; commits: string[]; receipt?: string }` | no |
| `Milestone` | new | `{ at: string; text: string }` | no |
| `renderPullRequest` / `renderStatus` / `surfaceInput` | new | `src/ship/pr-surface.ts`: `renderPullRequest(i: SurfaceInput): { title: string; body: string }`; `renderStatus(i: SurfaceInput): string` (via `writeSurface("status", …)`); `surfaceInput(state: ChangeState, checks?: CheckSummary, repoUrl?: string): SurfaceInput` | no |
| `publishSurface` | new | `src/ship/publish-surface.ts`: `publishSurface(forge, pr: number, rendered: { title; body; status }, login: string): Promise<{ body: "written" \| "failed"; status: "written" \| "failed"; message?: string }>` | no |
| `ChangeState.pr.draft` / `ChangeState.unpushedUnits` | modified | `pr.draft: boolean`; `unpushedUnits: string[]` | no |
| `pull-request` finding summary | modified | `finding-summary` data with `role: "pull-request"`, `subject: "pull-request"`, `status: "DONE"`, `completed: true`, `sources_used: []`, `required: []`, `head`, `unit?`, `findings`, `feedback_keys: string[]`; also `round` (per-scope counter), `advisory: false`, `agentSource: "livespec"` (existing summary readers need them); id `finding-summary.<unit|change>.pull-request.<round>.<hash12 of keys>`. A check recovery entry has no findings and `feedback_keys: ["check-passed:<pushedHead>:<name>"]`; only such an entry (not any later `pull-request` entry) resolves a `pull-request` check finding of the same scope (Task 6: build rounds carry only new items) | no |
| Config `ship.reviewers` | new | project config `ship: { reviewers: string[] }`, default `[]`; `ProjectConfig.ship: { reviewers: string[] }` | yes |
| `change_push` behavior | modified | no params; phases `build`/`review`/`ship`; three modes (D5) | yes |
| `change_ship` behavior | modified | no params; promotes the draft (D6) | yes |
| `change_close --abandon` | modified | accepts D/drop with an own open draft; closes it (D13) | yes |
| Fix body status line | modified | first line `Status: tests passed at <sha7> · lane <outcome>` | yes |

---

## Task 1: Forge draft, ready, reviewers and close — implements 1

**Covers:** 1.1, 1.2, 1.3, 1.4
**Difficulty:** Hard
**Blocked by:** none

**Files:**
- Modify: `src/forge/types.ts`, `src/forge/cache.ts`, `src/forge/github.ts`, `src/forge/gitea.ts`, `src/forge/gitea-dto.ts`, `src/forge/index.ts`
- Create: `src/forge/wip.ts`
- Test: `tests/forge/contract.ts`, `tests/forge/fake-gh/*`, `tests/forge/fake-gitea.ts`, `tests/forge/memory-forge.ts`, `tests/forge/github.test.ts`, `tests/forge/gitea.test.ts`, `tests/forge/cache.test.ts`, `tests/forge/wip.test.ts`

**Interfaces:** Produces `PullRequest.draft`, `Forge.createPullRequest` (draft), `Forge.markReady`, `Forge.requestReviewers`, `Forge.closePullRequest`, `isWipTitle`, `stripWip`, `WIP_PREFIX`.

- [ ] **Step 1:** Write contract tests in `tests/forge/contract.ts`: "Draft round trip" (`createPullRequest({…, draft: true})` → `draft: true`; `markReady` → `draft: false`), "Ready is idempotent", "Close round trip" (closed, `merged: false`, second call no-op), "requestReviewers records logins" (world inspection), and in `tests/forge/cache.test.ts` "Read-only refuses ready" for all three writes (`ForgeError` code `readonly`).
- [ ] **Step 2:** Write `tests/forge/wip.test.ts`: `isWipTitle("WIP: x")`, `isWipTitle("[wip] x")` true, `isWipTitle("Wipe")` false, `stripWip("WIP:  Rate limit") === "Rate limit"`.
- [ ] **Step 3:** Run `bunx vitest run tests/forge` → FAIL (missing members).
- [ ] **Step 4:** Implement the types and `src/forge/wip.ts`; `CachedForge` wraps the three new writes with `writeAttempt`; `memory-forge.ts` supports them.
- [ ] **Step 5:** GitHub: `JsonPull` gains `draft`, `node_id`; `toPull` sets `draft = raw.draft === true || isWipTitle(title)`. Create posts `draft`; on `ForgeError` http 422 whose message mentions draft, retry once without `draft` and with `WIP_PREFIX + title`. `markReady`: read; if `draft` from REST, `gh api graphql -f query='mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{isDraft}}}' -F id=<node_id>`; if WIP title, PATCH title `stripWip`. `updatePullRequest` re-adds `WIP_PREFIX` when the current pull request is a WIP draft and a title is given. `requestReviewers` → `POST /pulls/{n}/requested_reviewers {reviewers}`; `closePullRequest` → PATCH `state: closed` unless closed. Extend `tests/forge/fake-gh` with the `graphql` and `requested_reviewers` routes and a switch that rejects drafts with 422; add "Ready through GraphQL" and "Draft not supported" to `tests/forge/github.test.ts`.
- [ ] **Step 6:** Gitea: create prefixes `WIP_PREFIX` when `draft`; `toPull` draft from `isWipTitle`; `markReady` PATCH title `stripWip`; `updatePullRequest` keeps the prefix on a draft; `requestReviewers`, `closePullRequest` as GitHub. Extend `fake-gitea.ts`; add "Draft as WIP prefix", "Ready removes the prefix", "Title kept as draft" to `tests/forge/gitea.test.ts`.
- [ ] **Step 7:** Run `bunx vitest run tests/forge && bunx tsc --noEmit` → PASS.
- [ ] **Step 8:** Commit `feat(forge-interface): draft, ready, reviewers and close for pull requests`.

---

## Task 2: Surface markers — implements 2

**Covers:** 2.1, 2.2, 2.3
**Difficulty:** Easy
**Blocked by:** none

**Files:**
- Modify: `src/forge/markers.ts`, `src/ship/feedback.ts`, `src/subagents/source-kit.ts`
- Test: `tests/forge/markers.test.ts`, `tests/ship/feedback.test.ts`

**Interfaces:** Produces `writeSurface`, `parseSurface`.

- [ ] **Step 1:** Tests in `tests/forge/markers.test.ts`: "Not a record" (`filterMarked` of an own surface comment → no comment, no warning), "Foreign surface comment ignored" (no warning), "Edit allowed" (`assertOwnMarkedComment` resolves for an own surface comment, rejects a foreign one), "Nested marker refused" (`writeSurface("status", "a\n<!-- livespec:gate:plan -->")` throws), round trip `parseSurface(writeSurface("status","x")) === "status"`, and `parseMarked` of a surface body is `null`.
- [ ] **Step 2:** Test in `tests/ship/feedback.test.ts` "Own status comment": `collectFeedback` with an own surface comment yields no item.
- [ ] **Step 3:** Run them → FAIL.
- [ ] **Step 4:** Implement: `SURFACE_LINE = /^<!-- livespec:surface:([a-z0-9-]+) -->$/`; `parseMarked` already returns null (kind `surface` not followed by a yaml block) — make it explicit by rejecting kind `surface`; `assertOwnMarkedComment` accepts `parseSurface(body) !== null`; `isOwn` in `feedback.ts` and `own` in `source-kit.ts` `humanComments` treat own surface comments as own.
- [ ] **Step 5:** Run `bunx vitest run tests/forge/markers.test.ts tests/ship/feedback.test.ts tests/subagents` → PASS.
- [ ] **Step 6:** Commit `feat(forge-markers): surface markers for tool-owned markdown comments`.

---

## Task 3: Unit trailer and receipt commits — implements 3

**Covers:** 3.1, 3.2, 3.3, 3.4, 3.5
**Difficulty:** Hard
**Blocked by:** none

**Files:**
- Create: `src/evidence/unit-commits.ts`
- Modify: `src/evidence/records.ts`, `src/engine/git.ts`, `src/tools/unit-start.ts`, `src/tools/unit-finish.ts`, `src/evidence/refusals.ts`, `src/subagents/render.ts`
- Test: `tests/evidence/unit-commits.test.ts`, `tests/evidence/records.test.ts`, `tests/tools/unit-finish.test.ts`, `tests/tools/unit-start.test.ts`, `tests/subagents/packet.test.ts`, shared commit helpers under `tests/tools/helpers.ts`, `tests/helpers/`, `tests/e2e/` and any other test that commits unit work

**Interfaces:** Consumes `Git`, `state.subagents.mergedLaneHeads`. Produces `StartData.trailers`, `ReceiptData.commits`, `Git.unitRangeCommits`, `unitCommits`, `unitTip`.

- [ ] **Step 1:** `tests/evidence/unit-commits.test.ts` on a temp repo: linear commits with trailers → `[{sha, unit:"U2"}…]` oldest first; a merge of a side branch with two untrailered commits → only first-parent non-merge commits returned; trailer in a non-final paragraph ignored.
- [ ] **Step 2:** `tests/evidence/records.test.ts`: a `unit-start` without `trailers` and a receipt without `commits` still parse; with them they round-trip; `isStartData` rejects `trailers: false`/non-boolean and `isReceiptData` rejects a non-string-array `commits`.
- [ ] **Step 3:** `tests/tools/unit-finish.test.ts`: "Missing trailer" (refuses naming the short SHA and `Livespec-Unit: U2`, Verify not run, `unit_attempts.U2` unchanged), "Trailer of another unit", "Unit started before the upgrade" (no refusal, receipt lists commits), "Merge commits exempt", "Integration commits not checked", "Lane unit measured on its lane", "Commits recorded"; `tests/tools/unit-start.test.ts`: new entries carry `trailers: true`. Pending unit: test-only commit without trailer refuses.
- [ ] **Step 4:** `tests/subagents/packet.test.ts` "Packet names the trailer": unit packet task holds `Livespec-Unit: U2`; the stable prefix test still passes.
- [ ] **Step 5:** Run → FAIL.
- [ ] **Step 6:** Implement `Git.unitRangeCommits`, `unitCommits` (trailer regex from Contracts, last paragraph only), `unitTip`, `trailers: true` in `unit_start`; in `unit_finish`, after the existing early refusals and before `Verify`, compute `tip = unitTip(state, unit)`, `commits = unitCommits(git, pre, tip)`, refuse via a new `trailerRefusal(unit, commits, required)` in `src/evidence/refusals.ts` (message per spec; no `progress` record); add `commits` to the receipt. Render the trailer line in the task section of `render.ts` after `Files`.
- [ ] **Step 7:** Update the shared test commit helpers so unit work commits carry `Livespec-Unit: U<n>` (search `grep -rln "unit_finish\|runUnitFinish" tests`), then run the whole suite `bunx vitest run` and fix every fixture that now refuses for a missing trailer; never weaken the refusal to make a fixture pass.
- [ ] **Step 8:** Run `bunx vitest run && bunx tsc --noEmit` → PASS.
- [ ] **Step 9:** Commit `feat(unit-evidence): Livespec-Unit trailer check and receipt commits`.

---

## Task 4: Pull request surface renderer — implements 4

**Covers:** 4.1, 4.2, 4.3, 4.4
**Difficulty:** Normal
**Blocked by:** Task 2, Task 3

**Files:**
- Create: `src/ship/pr-surface.ts`, `src/ship/surface-escape.ts` (marker, `</details>`, task-item and closing-keyword neutralizing), `src/ship/milestones.ts`, `src/ship/publish-surface.ts`
- Modify: `src/ship/pr-body.ts` (keep `neutralizeClosing`, `closingReferences`; `pullRequestBody` delegates to `renderPullRequest`)
- Test: `tests/ship/pr-surface.test.ts`, `tests/ship/milestones.test.ts`, `tests/ship/publish-surface.test.ts`, `tests/ship/pr-body.test.ts`

**Interfaces:** Consumes `writeSurface`, `parseSurface`, `ReceiptData.commits`. Produces `SurfaceInput`, `SurfaceUnit`, `Milestone`, `surfaceInput`, `renderPullRequest`, `renderStatus`, `publishSurface`, and `milestones(state: ChangeState): Milestone[]` (newest first, max 15).

- [ ] **Step 1:** `tests/ship/pr-surface.test.ts`: "Task count on the list" (exact lines `- [x] **U1** …`, `- [ ] **U2** …`), "Unit details folded", "No closing keyword", "Forged marker in a unit title", "Task item in the Proposal" (line indented, not `^- \[ \]`), `</details>` in a title neutralized, ends with `Refs #<n>` then the generated-by line, no ```` ```yaml ````; status: "Finished unit row" (commits linked, `ledger:<issue>/<ref>`, check state), "No YAML".
- [ ] **Step 2:** `tests/ship/milestones.test.ts`: one milestone per source of D2; "Milestone cap" 20 → 15 newest first.
- [ ] **Step 3:** `tests/ship/publish-surface.test.ts` with `memory-forge`: creates status when missing; "Edited in place" (second call edits, still one); two existing → oldest edited; "Body write conflicts twice" → `body: "failed"`, no throw.
- [ ] **Step 4:** Run → FAIL.
- [ ] **Step 5:** Implement. `surfaceInput` takes the check summary and repo web URL from its caller (Task 5 passes `forge.getChecks(pushedHead)` and the issue URL's repo prefix); commit links are `<repoUrl>/commit/<sha>` and plain short SHAs when no URL is known. Escaping, in `surface-escape.ts`: prefix lines matching `^<!-- livespec:` or `^\s*- \[[ xX]\]` with two spaces; replace `</details>` with `&lt;/details>`; run `neutralizeClosing` on all issue text. `publishSurface` uses `updatePullRequest` with the read version, one re-read retry, then `listComments(pr)` to find `parseSurface(body) === "status" && author === login`.
- [ ] **Step 6:** Run `bunx vitest run tests/ship` → PASS (existing `pr-body.test.ts` updated to the new checklist format).
- [ ] **Step 7:** Commit `feat(pull-request-surface): render the pull request body and status comment`.

---

## Task 5: change_push from build and change_ship promotion — implements 5

**Covers:** 5.1, 5.2, 5.3, 5.4, 5.5, 5.6
**Difficulty:** Very Hard
**Blocked by:** Task 1, Task 4

**Files:**
- Modify: `src/config.ts`, `src/tools/change-push.ts`, `src/tools/change-ship.ts`, `src/ship/ship-refusals.ts`, `src/ship/ship-steps.ts`, `src/ship/pull-request.ts`, `src/engine/state-types.ts`, `src/engine/next-step.ts` (gate sentence for a draft)
- Create: `src/ship/open-pull-request.ts`, `src/ship/ledger-settle.ts`, `src/ship/push-open.ts` (no-`PR` mode), `src/ship/push-draft.ts` (draft mode), `src/ship/promote.ts` (ready + reviewers)
- Test: `tests/config.test.ts`, `tests/tools/change-push.test.ts`, `tests/tools/change-ship.test.ts`, `tests/ship/ship-steps.test.ts`, `tests/ship/ship-refusals.test.ts`, `tests/ship/pull-request.test.ts`, `tests/engine/next-step.test.ts`

**Interfaces:** Consumes Task 1 forge members, `publishSurface`, `surfaceInput`, `renderPullRequest`, `renderStatus`. Produces `ProjectConfig.ship.reviewers`, `ChangeState.pr.draft`, `openOrAdoptPullRequest`, `settleLedger` (moved), `openDraftMode`, `pushDraftMode`, `promote` (Contracts).

- [ ] **Step 1:** `tests/config.test.ts`: "Ship reviewers", "Invalid ship reviewers".
- [ ] **Step 2:** `tests/tools/change-push.test.ts`: "Build feedback does not refuse push" (a poll that ingests in `build` still pushes; in `ship` it refuses), "Draft opened at build", "Milestone push on a draft", "No PR line after build", "Ledger not synced at build", "Foreign pull request at build", "Retry after partial draft open" (Review Focus 2), draft in `ship` pushes without reviewed-HEAD check, closing reference in `Base..HEAD` refused, nothing-to-push re-renders a failed body; existing ready-mode scenarios kept ("Unreviewed commits refused", "Reviewed fix pushed", "Feedback arrived", "Fix touches constraints", "Remote moved").
- [ ] **Step 3:** `tests/tools/change-ship.test.ts`: "Draft promoted" (ready, reviewers alice+bob, one pull request, `ship` record), "Retry after a partial promotion", "Self review not requested", "Foreign pull request on the PR line", existing scenarios kept with the no-`PR` path opening `draft: false`.
- [ ] **Step 4:** `tests/ship/ship-steps.test.ts` + `tests/engine/next-step.test.ts`: "Draft waits for the ship gate", "Ship record missing after promotion", "Waiting for merge" (with record), gate sentence "approved ship gate with a draft → change_ship"; `tests/ship/pull-request.test.ts` reads `draft`.
- [ ] **Step 5:** Run → FAIL.
- [ ] **Step 6:** Config `readShip` in `src/config.ts` mirroring `readLedger` → Step 1 tests green.
- [ ] **Step 7:** `pr.draft` in `readPullRequest` and `state-types.ts` → `tests/ship/pull-request.test.ts` green.
- [ ] **Step 8:** Move `settleLedger` to `src/ship/ledger-settle.ts`; extract `openOrAdoptPullRequest` from `change-ship.ts` (`openPullRequest` + `pullRequestChoice`) with the `draft` flag; existing `change-ship` tests stay green.
- [ ] **Step 9:** `openDraftMode` (refusals of spec "Push tool" no-`PR` mode → settle → push → open/adopt draft → `writePrLine` → `publishSurface` with `forge.getChecks(head)`), `pushDraftMode` (descends check → settle → push → `publishSurface`); `change_push` dispatches by mode; `pollRefusal` refuses on `ingested > 0` only in `ship` → Step 2 tests green.
- [ ] **Step 10:** `promote` and the `change_ship` changes (`shipLocalRefusal` own-PR check via `pullRequestChoice`, render, `promote`, status, `ship` record; no-`PR` path `draft: false`) → Step 3 tests green.
- [ ] **Step 11:** Ship next steps rules 2–4 in `ship-steps.ts` and the gate sentence for a draft in `next-step.ts` → Step 4 tests green.
- [ ] **Step 12:** Run `bunx vitest run tests/tools/change-push.test.ts tests/tools/change-ship.test.ts tests/ship tests/engine/next-step.test.ts tests/config.test.ts && bunx tsc --noEmit` → PASS.
- [ ] **Step 13:** Commit `feat(ship-phase): draft pull request from build, change_ship promotes it`.

---

## Task 6: Build feedback rounds — implements 6

**Covers:** 6.1, 6.2, 6.3, 6.4, 6.5
**Difficulty:** Hard
**Blocked by:** Task 2, Task 3, Task 5 (Task 2 added: both edit `src/ship/feedback.ts`)

**Files:**
- Create: `src/ship/build-feedback.ts` (routing + entries)
- Modify: `src/ship/feedback-poll.ts`, `src/ship/feedback.ts` (`collectFeedback` also returns the check summary), `src/subagents/records.ts`, `src/subagents/freshness.ts`, `src/subagents/source-kit.ts`, `src/review/route.ts` (export `unitOwning`)
- Test: `tests/ship/feedback-poll.test.ts`, `tests/ship/feedback.test.ts`, `tests/ship/build-feedback.test.ts`, `tests/subagents/records.test.ts`, `tests/subagents/freshness.test.ts`, `tests/tools/unit-finish.test.ts`

**Interfaces:** Consumes `unitCommits` (newest trailered commit at the pushed head), `pull-request` finding summary, question raising from `src/review/effects.ts`. Produces `buildRound` and `changeLevelFindings` (Contracts; the latter used by Task 7).

- [ ] **Step 1:** `tests/ship/build-feedback.test.ts`: "Failing check blocks its unit", "Check passes later", "Conversation comment in build" (question raised once), "Review comment on a done unit" (no unit).
- [ ] **Step 2:** `tests/ship/feedback-poll.test.ts`: "Not in ship" (tests `plan`), "Not polled in review", "Polled in build" (no `review-run`, no `stale`, phase unchanged, `review_rounds` unchanged), "Build item not ingested again at ship"; existing ship scenarios unchanged.
- [ ] **Step 3:** `tests/subagents/records.test.ts`: "Not a unit review" (`completedReviewAt` ignores `pull-request`), "Located comment fixed and re-reviewed", unit-less entry resolves only unit-less findings, "Unit-less check finding holds build"/"Rebutted unit-less finding"/"Answered comment" through `changeLevelFindings`.
- [ ] **Step 4:** `tests/subagents/freshness.test.ts`: "Pull request comment already ingested", "Pull request comment not yet polled", "Status comment edited".
- [ ] **Step 5:** Run → FAIL.
- [ ] **Step 6:** `pollTarget` phases `build`/`ship`; in `build` call `buildRound` (append via the ledger `appendRecord` path used by `subagent_record`), then `afterLedgerWrite`; `ingestedKeys` unions `review-run.feedbackKeys` and `finding-summary.feedback_keys`. Check routing: `unitCommits(git, state.change.header.base, pushedHead)`, last entry with a `unit` that is pending.
- [ ] **Step 7:** Check recovery in `buildRound`: from the same `getChecks(pushedHead)` result `collectFeedback` reads (return it alongside the items), for every `check:<name>` finding of an unresolved `pull-request` summary whose check now has state `success`, append a `pull-request` summary for the same unit (or none) with no finding at that location → "Check passes later" green.
- [ ] **Step 8:** `records.ts`: do not touch `isDerived` (`completedReviewAt` already filters `role === "reviewer"`; `tickBlocking` and `fixedByLaterReview` keep reading `pull-request` summaries). Scope resolution so a unit-less `pull-request` summary resolves only unit-less ones; `fixedByLaterReview` also accepts a later completed unit review of the same unit at a HEAD descending from the finding's `head` for `pull-request` located findings; add `changeLevelFindings`.
- [ ] **Step 9:** Freshness: `humanComments` filters comments whose `comment:<id>@<updatedAt>` key is in the ingested set.
- [ ] **Step 10:** Run `bunx vitest run tests/ship tests/subagents tests/tools/unit-finish.test.ts` → PASS.
- [ ] **Step 11:** Commit `feat(pull-request-feedback): poll the draft during build into unit findings`.

---

## Task 7: Build next steps and change state — implements 7

**Covers:** 7.1, 7.2, 7.3, 7.4
**Difficulty:** Hard
**Blocked by:** Task 5, Task 6

**Files:**
- Modify: `src/engine/snapshot.ts`, `src/engine/state-types.ts`, `src/engine/next-step.ts`, `src/core/change.ts`, `src/core/validate-units.ts` (if field validation lives there), `src/tools/unit-amend.ts`, `src/subagents/sources-records.ts`, `src/subagents/records.ts`
- Test: `tests/engine/snapshot.test.ts`, `tests/engine/next-step.test.ts`, `tests/engine/advance.test.ts`, `tests/core/change.test.ts`, `tests/tools/unit-amend.test.ts`, `tests/subagents/sources.test.ts`, `tests/subagents/records.test.ts`

**Interfaces:** Consumes `ChangeState.pr.draft`, `changeLevelFindings`. Produces `ChangeState.unpushedUnits`.

- [ ] **Step 1:** `tests/engine/snapshot.test.ts` "Draft and unpushed units".
- [ ] **Step 2:** `tests/engine/next-step.test.ts`: "Draft before the first unit", "Push after a finished unit", "Read-only forge skips the draft step", "Next unit" (with a draft), "Unpushed units hold build", change-level finding step (names the check, `unit_amend --add`, `finding_rebut`, no advance); `tests/engine/advance.test.ts` "Build complete" with the new preconditions.
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Implement `unpushedUnits` (`git.isAncestor(post.sha, pushedHead)`, only when a pushed head exists; failures leave the unit out with a warning), rule 17 before the next-unit rule, the change-level step in rule 18 (via `changeLevelFindings`), renumber the rule comments. The draft gate sentence is Task 5's.
- [ ] **Step 5:** `Fixes` (design D14): tests first — `tests/core/change.test.ts` parses `Fixes: finding:fs~ab12cd34:0, finding:fs~ab12cd34:1` into `fixes`, and serialize round-trips; `tests/tools/unit-amend.test.ts` "Add a unit that fixes a finding" and "Fixes names an unknown finding"; `tests/subagents/sources.test.ts` "Fixed finding in the packet"; `tests/subagents/records.test.ts` "Fixed by an added unit" (done unit with `Fixes` resolves the change-level finding; pending one does not) and "New entry does not resolve a failing check"; next-step names `spec_question` when the finding's question is unsent. Then implement: field in the `FIELD` regex and unit model; `unit_amend` refusal for a reference that is not an unresolved change-level finding (via `changeLevelFindings`); a `finding:<ref>:<index>` packet source in the implementer manifest; `changeLevelFindings` drops findings named by a done unit's `fixes`.
- [ ] **Step 6:** Run `bunx vitest run tests/engine tests/core tests/tools/unit-amend.test.ts tests/subagents` and then the full suite → PASS.
- [ ] **Step 7:** Commit `feat(flow-engine): build steps open and push the draft pull request`.

---

## Task 8: Abandon with a draft — implements 8

**Covers:** 8.1, 8.2, 8.3
**Difficulty:** Normal
**Blocked by:** Task 1, Task 5, Task 7 (Task 7 added: both edit `tests/engine/next-step.test.ts`)

**Files:**
- Modify: `src/tools/change-close.ts`, `src/ship/close.ts`, `src/deps/follow-up.ts`
- Test: `tests/tools/change-close.test.ts`, `tests/engine/next-step.test.ts` (the discovered-dependencies follow-up block, "Follow-up of B ends with the amendment")

**Interfaces:** Consumes `Forge.closePullRequest`, `PullRequest.draft`.

- [ ] **Step 1:** Tests: "Drop with a draft pull request" (comment once, closed unmerged, summary, issue closed), retry after the close (no second comment), "Ready pull request not closed by abandon", existing "Drop after a discovered dependency" and "Abandon refused without a pull request or drop" kept; follow-up text names the draft close.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement the accept branch and the comment-then-close step before the summary.
- [ ] **Step 4:** Run `bunx vitest run tests/tools/change-close.test.ts tests/engine/next-step.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(change-close): abandon closes the change's own draft`.

---

## Task 9: Small-fix status line — implements 9

**Covers:** 9.1, 9.2
**Difficulty:** Easy
**Blocked by:** none

**Files:**
- Modify: `src/fix/pr-body.ts`
- Test: `tests/fix/pr-body.test.ts`, `tests/tools/fix-ship.test.ts`

- [ ] **Step 1:** Tests: first line `Status: tests passed at <sha7> · lane small`; "Status line refreshed" on a rerun; "No status comment on a fix" (`fix_ship` posts no surface comment); existing round-trip tests unchanged.
- [ ] **Step 2:** Run → FAIL; implement; run `bunx vitest run tests/fix tests/tools/fix-ship.test.ts` → PASS.
- [ ] **Step 3:** Commit `feat(small-fix-lane): status line in the fix pull request body`.

---

## Task 10: #59 follow-up tests — implements 10

**Covers:** 10.1, 10.2
**Difficulty:** Easy
**Blocked by:** none

**Files:**
- Create: `tests/ledger/records.test.ts`, `tests/forge/ledger-kinds-scan.ts`, `tests/forge/ledger-kinds-static.test.ts`

- [ ] **Step 1:** `tests/ledger/records.test.ts` "No ledger": `readOwnRecords` on a repo with no `refs/livespec/<n>` → `records` has no `source: "ledger"` entry and `warnings` is empty. Run → PASS (pins behavior).
- [ ] **Step 2:** `scanLedgerCommentWrites` (Contracts) flags `writeMarked("<kind>"` / `registerKind("<kind>"` for each `LEDGER_KINDS` literal and `createComment(` whose argument calls a function declared `): AppendInput`. `tests/forge/ledger-kinds-static.test.ts`: fixture strings with each offending form → reported `path:line`; a clean fixture → `[]`; all of `src/**/*.ts` → `[]`.
- [ ] **Step 3:** Commit `test(ledger-store): pin no-ledger reads and forbid ledger kinds as comments`.

---

## Task 11: Docs — implements 11

**Covers:** 11.1, 11.2
**Difficulty:** Easy
**Blocked by:** Task 5, Task 6, Task 7, Task 8

**Files:**
- Modify: `README.md`, `README.vi.md`, `docs/architecture.md`

- [ ] **Step 1:** Update the phase table and the ship section (draft at build, milestones, trailer, `ship.reviewers`, ship promotes, abandon closes the draft); keep `README.vi.md` in step; architecture: the pull request surface, its two writers and the build-mode poll.
- [ ] **Step 2:** Run `bunx vitest run tests/docs` → PASS.
- [ ] **Step 3:** Commit `docs: draft pull request from build`.

---

## Final verification

- [ ] `bunx tsc --noEmit` → exit 0
- [ ] `bunx vitest run` → all pass
- [ ] `openspec validate draft-pull-request --strict` → no error

---

## Scenario → test

- forge-interface / Both adapters implement the interface → `tests/forge/contract.ts` (existing suite)
- forge-interface / Version is returned on read → `tests/forge/contract.ts` (existing)
- forge-interface / Draft round trip → `tests/forge/contract.ts` "Draft round trip"
- forge-interface / Ready is idempotent → `tests/forge/contract.ts` "Ready is idempotent"
- forge-interface / Close round trip → `tests/forge/contract.ts` "Close round trip"
- forge-interface / Read-only refuses ready → `tests/forge/cache.test.ts` "Read-only refuses ready"
- github-adapter / Pull request flow → `tests/forge/github.test.ts` (existing)
- github-adapter / Checks summary → `tests/forge/github.test.ts` (existing)
- github-adapter / Ready through GraphQL → `tests/forge/github.test.ts` "Ready through GraphQL"
- github-adapter / Draft not supported → `tests/forge/github.test.ts` "Draft not supported"
- gitea-adapter / Comments → `tests/forge/gitea.test.ts` (existing)
- gitea-adapter / Labels → `tests/forge/gitea.test.ts` (existing)
- gitea-adapter / Checks from statuses → `tests/forge/gitea.test.ts` (existing)
- gitea-adapter / Draft as WIP prefix → `tests/forge/gitea.test.ts` "Draft as WIP prefix"
- gitea-adapter / Ready removes the prefix → `tests/forge/gitea.test.ts` "Ready removes the prefix"
- gitea-adapter / Title kept as draft → `tests/forge/gitea.test.ts` "Title kept as draft"
- forge-markers / Written comment shape → `tests/forge/markers.test.ts` (existing)
- forge-markers / Round trip → `tests/forge/markers.test.ts` (existing)
- forge-markers / Not a record → `tests/forge/markers.test.ts` "Not a record"
- forge-markers / Foreign surface comment ignored → `tests/forge/markers.test.ts` "Foreign surface comment ignored"
- forge-markers / Edit allowed → `tests/forge/markers.test.ts` "Edit allowed"
- forge-markers / Nested marker refused → `tests/forge/markers.test.ts` "Nested marker refused"
- pull-request-surface / Task count on the list → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Unit details folded → `tests/ship/pr-surface.test.ts`
- pull-request-surface / No closing keyword → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Task item in the Proposal → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Forged marker in a unit title → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Finished unit row → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Edited in place → `tests/ship/publish-surface.test.ts`
- pull-request-surface / Milestone cap → `tests/ship/milestones.test.ts`
- pull-request-surface / No YAML → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Body write conflicts twice → `tests/ship/publish-surface.test.ts` and `tests/tools/change-push.test.ts` (nothing to push re-renders)
- pull-request-surface / No status comment on a fix → `tests/tools/fix-ship.test.ts`
- ship-phase / One pull request → `tests/tools/change-ship.test.ts`
- ship-phase / Draft promoted → `tests/tools/change-ship.test.ts`
- ship-phase / Retry after a partial promotion → `tests/tools/change-ship.test.ts`
- ship-phase / Self review not requested → `tests/tools/change-ship.test.ts`
- ship-phase / Foreign pull request on the PR line → `tests/tools/change-ship.test.ts`
- ship-phase / Commit after the reviewed SHA → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / File outside every unit → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / Another pull request open → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / Retry after a partial ship → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / Human comment after the ship gate → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / Forge approval then ship → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / Closing keyword in the Proposal → `tests/tools/change-ship.test.ts` (existing) and `tests/ship/pr-surface.test.ts`
- ship-phase / Clean merge after the ship gate → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / Ledger not pushed → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / Ship gate not approved → `tests/tools/change-ship.test.ts` (existing)
- ship-phase / Draft opened at build → `tests/tools/change-push.test.ts`
- ship-phase / Milestone push on a draft → `tests/tools/change-push.test.ts`
- ship-phase / No PR line after build → `tests/tools/change-push.test.ts`
- ship-phase / Ledger not synced at build → `tests/tools/change-push.test.ts`
- ship-phase / Foreign pull request at build → `tests/tools/change-push.test.ts`
- ship-phase / Unreviewed commits refused → `tests/tools/change-push.test.ts` (existing)
- ship-phase / Reviewed fix pushed → `tests/tools/change-push.test.ts` (existing)
- ship-phase / Feedback arrived → `tests/tools/change-push.test.ts` (existing)
- ship-phase / Fix touches constraints → `tests/tools/change-push.test.ts` (existing)
- ship-phase / Remote moved → `tests/tools/change-push.test.ts` (existing)
- ship-phase / Draft waits for the ship gate → `tests/ship/ship-steps.test.ts`
- ship-phase / Ship record missing after promotion → `tests/ship/ship-steps.test.ts`
- ship-phase / Waiting for merge → `tests/ship/ship-steps.test.ts` (existing, updated)
- ship-phase / Unreviewed commits go back to review → `tests/ship/ship-steps.test.ts` (existing)
- ship-phase / Fix needs the ship gate again → `tests/ship/ship-steps.test.ts` (existing)
- ship-phase / Reviewed fix ready to push → `tests/ship/ship-steps.test.ts` (existing)
- pull-request-feedback / Not in ship → `tests/ship/feedback-poll.test.ts`
- pull-request-feedback / Not polled in review → `tests/ship/feedback-poll.test.ts`
- pull-request-feedback / Polled in build → `tests/ship/feedback-poll.test.ts`
- pull-request-feedback / Poll fails at session start → `tests/ship/feedback-poll.test.ts` (existing)
- pull-request-feedback / Shared account → `tests/ship/feedback.test.ts` (existing)
- pull-request-feedback / Own finding comment → `tests/ship/feedback.test.ts` (existing)
- pull-request-feedback / Own status comment → `tests/ship/feedback.test.ts`
- pull-request-feedback / Reader comment → `tests/ship/feedback.test.ts` (existing)
- pull-request-feedback / Back to review → `tests/ship/feedback-poll.test.ts` (existing)
- pull-request-feedback / Counts toward the cap → `tests/ship/feedback-poll.test.ts` (existing)
- pull-request-feedback / Same pull request → `tests/tools/change-push.test.ts` (existing)
- pull-request-feedback / Build item not ingested again at ship → `tests/ship/feedback-poll.test.ts`
- pull-request-feedback / Failing check blocks its unit → `tests/ship/build-feedback.test.ts` + `tests/tools/unit-finish.test.ts`
- pull-request-feedback / Check passes later → `tests/ship/build-feedback.test.ts`
- pull-request-feedback / Conversation comment in build → `tests/ship/build-feedback.test.ts`
- pull-request-feedback / Review comment on a done unit → `tests/ship/build-feedback.test.ts`
- pull-request-feedback / Not a unit review → `tests/subagents/records.test.ts`
- review-findings / Unit-less check finding holds build → `tests/subagents/records.test.ts` + `tests/engine/next-step.test.ts`
- review-findings / Rebutted unit-less finding → `tests/subagents/records.test.ts`
- review-findings / Located comment fixed and re-reviewed → `tests/subagents/records.test.ts`
- review-findings / Answered comment → `tests/subagents/records.test.ts`
- review-findings / Fixed by an added unit → `tests/subagents/records.test.ts` (Task 7)
- review-findings / New entry does not resolve a failing check → `tests/subagents/records.test.ts` (Task 6/7)
- unit-planning / existing Unit amendments scenarios → `tests/tools/unit-amend.test.ts` (existing)
- unit-planning / Add a unit that fixes a finding → `tests/tools/unit-amend.test.ts` (Task 7)
- unit-planning / Fixes names an unknown finding → `tests/tools/unit-amend.test.ts` (Task 7)
- subagent-packets / Fixed finding in the packet → `tests/subagents/sources.test.ts` (Task 7)
- unit-evidence / Output tail → `tests/tools/unit-finish.test.ts` (existing)
- unit-evidence / Token redacted → `tests/tools/unit-finish.test.ts` (existing)
- unit-evidence / Commits recorded → `tests/tools/unit-finish.test.ts`
- unit-evidence / Missing trailer → `tests/tools/unit-finish.test.ts`
- unit-evidence / Trailer of another unit → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit started before the upgrade → `tests/tools/unit-finish.test.ts`
- unit-evidence / Merge commits exempt → `tests/tools/unit-finish.test.ts`
- unit-evidence / Integration commits not checked → `tests/tools/unit-finish.test.ts` + `tests/evidence/unit-commits.test.ts`
- unit-evidence / Lane unit measured on its lane → `tests/tools/unit-finish.test.ts`
- unit-evidence / Packet names the trailer → `tests/subagents/packet.test.ts`
- flow-engine / State from fixture issue, Stale state, Ambiguous phase, Pending request and lock from comments, Started unit from comments, Done unit is never started, Pull request state, Unreadable pull request → `tests/engine/snapshot.test.ts` (existing)
- flow-engine / Draft and unpushed units → `tests/engine/snapshot.test.ts`
- flow-engine / all existing "Next step precedence" scenarios (No unit ready … Waivable check at an escalating self gate) → `tests/engine/next-step.test.ts` (existing)
- flow-engine / Next unit → `tests/engine/next-step.test.ts` (updated)
- flow-engine / Draft before the first unit → `tests/engine/next-step.test.ts`
- flow-engine / Push after a finished unit → `tests/engine/next-step.test.ts`
- flow-engine / Read-only forge skips the draft step → `tests/engine/next-step.test.ts`
- flow-engine / Forward move, Skip refused, Partial failure, Merged pull request moves to close, Close without merge refused → `tests/engine/advance.test.ts` (existing)
- flow-engine / Build complete → `tests/engine/advance.test.ts` (updated)
- flow-engine / Unpushed units hold build → `tests/engine/next-step.test.ts`
- small-fix-lane / Body round trip, Declared none in the block, No closing keyword → `tests/fix/pr-body.test.ts` (existing)
- small-fix-lane / Status line refreshed → `tests/tools/fix-ship.test.ts`
- init-and-doctor / existing Config files scenarios → `tests/config.test.ts` (existing)
- init-and-doctor / Ship reviewers → `tests/config.test.ts`
- init-and-doctor / Invalid ship reviewers → `tests/config.test.ts`
- change-close / Pull request closed unmerged, Abandoned change has nothing left to do, Abandon, Drop after a discovered dependency, Abandon refused without a pull request or drop → `tests/tools/change-close.test.ts` (existing)
- change-close / Drop with a draft pull request → `tests/tools/change-close.test.ts`
- change-close / Ready pull request not closed by abandon → `tests/tools/change-close.test.ts`
- discovered-dependencies / Follow-up of B ends with the amendment → existing deps follow-up test; draft-close wording → `tests/engine/next-step.test.ts` (Task 8)
- subagent-packets / Stable prefix, Prohibitions present, Optional source marked → `tests/subagents/packet.test.ts` (existing)
- subagent-packets / New human comment, New answer recorded by the plugin, Own receipt posted → `tests/subagents/freshness.test.ts` (existing)
- subagent-packets / Pull request comment already ingested, Pull request comment not yet polled, Status comment edited → `tests/subagents/freshness.test.ts`
- ledger-store / Offline append, Pending entries pushed later → `tests/ledger/sync.test.ts` (existing); `change_push` sync → `tests/tools/change-push.test.ts` "Ledger not synced at build"
