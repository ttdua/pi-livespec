## Why

Nothing is pushed and no pull request exists until `change_ship`, after the ship gate. While a change is built, a code reviewer or progress follower has no surface that shows which units are done, which commits belong to them, or whether CI passes; they must read machine records. LS-12 (#58) moves how-and-progress to a draft pull request opened at build, so the pull request list shows "n of m tasks" on GitHub and Gitea and CI runs on every milestone, while the issue keeps what and why.

## What Changes

**Draft pull request at build**
- From: `change_push` runs only in `ship`; the first push and the only pull request come from `change_ship`.
- To: the approved plan gate is the permission to push; the first `change_push` in `build` pushes the branch, opens a draft pull request, writes `PR: #n` on the issue and posts the status comment. Later pushes happen at milestones (a unit done, or CI needed) and re-render the body and status comment. Gitea marks the draft with a `WIP: ` title prefix.
- Reason: progress and CI become visible during build.
- Impact: non-breaking. A change in `build` at upgrade time gets its draft on the next `change_push`; a change already past `build` without a `PR` line ships as before.

**Pull request surface** (new)
- A tool-owned body: summary, unit checklist `- [ ] **U1** title`, unit details in `<details>`, `Refs #<change>` and no closing keyword.
- One status comment, edited in place: unit table (state, commits, verify evidence, CI run) and the last 15 milestones. No YAML anywhere.

**Ship promotes the draft**
- From: `change_ship` refuses when the issue has a `PR` line and opens a ready pull request.
- To: `change_ship` keeps every refusal, then re-renders the body, marks the draft ready and requests the reviewers in `ship.reviewers`. It never opens a second pull request; with no `PR` line it opens one ready, as before.

**Feedback from build onward**
- From: the feedback poll runs only in `ship` and every round moves the change back to `review`.
- To: the poll runs from `build`. In `build`, items become findings in a `finding-summary` entry with subject `pull-request`, routed to units; the change stays in `build`, no `review_rounds` is spent. A failing check blocks the unit it belongs to; it resolves when the check passes on a later pushed head.

**Unit trailer**
- `unit_finish` requires every non-merge commit of a unit to carry `Livespec-Unit: U<n>` (units started by this version) and the receipt records the unit's commits.

**Small-fix lane**
- The fix pull request body gains a status line; there is no status comment.

**#59 follow-ups** (tests only)
- A test for ledger-store "No ledger", and a test that no source writes a ledger kind as a forge comment.

## Capabilities

### New Capabilities
- `pull-request-surface`: the draft pull request body, the status comment and the milestones rendered from the change state.

### Modified Capabilities
- `forge-interface`: `PullRequest.draft`, `createPullRequest` with `draft`, `markReady`, `requestReviewers` and `closePullRequest`.
- `github-adapter`: draft creation over REST, ready through GraphQL, reviewer requests, close.
- `gitea-adapter`: draft as the `WIP: ` title prefix, ready removes it, reviewer requests, close.
- `ship-phase`: `change_ship` promotes the draft; `change_push` from `build`; ship next steps with a draft.
- `pull-request-feedback`: poll from `build`; build-phase rounds stay in `build`; the status comment is own.
- `review-findings`: `pull-request` findings during build, their blocking and resolution.
- `unit-evidence`: trailer cross-check and the receipt's commit list.
- `flow-engine`: pull request draft state; build next steps for opening the draft, pushing milestones and unresolved pull request findings.
- `small-fix-lane`: status line in the fix pull request body.
- `init-and-doctor`: project config key `ship.reviewers`.
- `forge-markers`: a surface marker without YAML for the tool-owned status comment.
- `change-close`: `--abandon` after a D/drop closes the change's own draft pull request.
- `discovered-dependencies`: the D/drop follow-up names the draft close.
- `subagent-packets`: the trailer in the unit task; freshness ignores the status comment and ingested pull request comments.
- `ledger-store`: `change_push` syncs the ledger.
- `command-guards`: `guardedPush` may push a pinned, checked commit id (`<sha>:refs/heads/<branch>`).
- `unit-planning`: an added unit may carry `Fixes: finding:<ref>:<index>` for a change-level pull request finding.

## Impact

- Code: `src/forge/{types,github,gitea,gitea-dto,cache}.ts`, a new `src/ship/pr-surface.ts` renderer, `src/tools/change-push.ts`, `src/tools/change-ship.ts`, `src/ship/{feedback-poll,feedback,ship-refusals,ship-steps,pull-request}.ts`, `src/evidence/{records,refusals}.ts`, `src/tools/unit-finish.ts`, `src/engine/next-step.ts`, `src/fix/pr-body.ts`, `src/config.ts`.
- Tests: the shared forge contract suite and its fakes (`tests/forge/fake-gh`, `fake-gitea.ts`, `memory-forge.ts`), tool tests for push, ship, finish and the poll.
- Behavior side effect: review findings are posted as pull request review comments from `build` on (finding-routing "Pull request review comments" already applies to any open pull request).
- Docs: `README.md`, `README.vi.md` and `docs/architecture.md` (build now opens the pull request).
- No new dependency. GitHub ready-for-review uses `gh api graphql`.
