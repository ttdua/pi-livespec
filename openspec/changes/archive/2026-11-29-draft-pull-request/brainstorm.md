## Design Summary

**Intent.** LS-12 (#58) makes the forge readable for people: the issue holds what and why, a draft pull request holds how and progress, and the ledger (#59) holds machine state. This change (#60, part 2 of 4) delivers the draft pull request. Today nothing is pushed and no pull request exists until `change_ship`, after the ship gate; a person following a change during `build` has no surface that shows progress. After this change, the pull request list on GitHub and Gitea shows "n of m tasks" while the change is being built, each finished unit is ticked with a status row that links its commits and verify evidence, and `change_ship` promotes the draft instead of opening a pull request.

**Who reads it.** Code reviewers and progress followers on the pull request; the product owner keeps reading the issue (unchanged here, reshaped in #62).

**Goals**
- A draft pull request from the change branch exists from the start of `build`, and the issue records it as `PR: #n`.
- The pull request body is a unit checklist (`- [ ] **U1** title`), unit details inside `<details>`, a short summary, and `Refs #<change>` with no closing keyword.
- One pinned status comment on the pull request, edited in place: a unit table (state, evidence links to commits and CI runs) and the last ~15 milestones. The full log stays in the ledger.
- Every commit of a unit carries the trailer `Livespec-Unit: U<n>`; receipts cross-check it.
- The branch is pushed at milestones (a unit done, or CI needed), never on every commit.
- `change_push` works from `build` onward; `change_ship` turns the draft into ready for review and requests reviewers. Merge stays human-only.
- Pull request feedback is polled from `build` onward.
- Gitea marks a draft with a `WIP:` title prefix; ready removes it.
- Small-fix lane: the status goes into the pull request body; there is no pinned comment.
- Close the two gaps the #59 regression verify found (see Key Decisions 10).

**Non-goals**
- Gates as prose answered by reaction, and moving review and ship gates onto the pull request (#61).
- Reshaping the issue body, removing units from it, migration of old changes (#62).
- Any automatic merge.

**Anti-goals** (failure even if it technically works)
- A second pull request for the same change.
- A push or forge write on every commit, or a status comment re-posted instead of edited (noise is what LS-12 removes).
- A YAML or machine payload in the pull request body or status comment.
- An evidence tool (`unit_start`, `unit_finish`) that fails or blocks offline because the forge is down.

**Constraints**
- Pushes only through `guardedPush` (ADR 0004); the agent cannot push from bash.
- The ledger must be synced before the branch is pushed, as `change_ship` already requires (ledger-store "Sync result and triggers").
- Fail-closed versioned writes for pull request bodies (forge-interface "Fail-closed body writes").
- GitHub and Gitea must both pass the shared contract suite, offline.

**Existing requirements this change alters** (explicitly re-decided)
- ship-phase "Ship tool": `change_ship` refuses when the issue has a `PR` line. Changes to: it promotes the draft the `PR` line names; it opens a pull request only when there is none (changes started before this version).
- ship-phase "Push tool": `change_push` requires the change to be in `ship`. Changes to: `build` onward, opening the draft on its first run in `build`.
- ship-phase "Ship next steps": step 2 keys on "no `PR` line". Changes to account for a draft.
- pull-request-feedback "Feedback poll": polls only in `ship` ("Not in ship" scenario). Changes to `build` onward.
- pull-request-feedback "Feedback round": always moves the change to `review`. In `build` it no longer moves the change (see Key Decisions 3).
- unit-evidence "Unit finish tool" and "Receipt": gain the trailer cross-check and the receipt's commit list.
- forge-interface "Forge interface": gains draft, ready and reviewer operations.
- small-fix-lane "Fix pull request body": gains a status line.

## Alternatives Considered

### Alternative A: One publisher, pushes at milestones
- **Approach**: A pure renderer builds the pull request body and status comment from the change state and ledger. Only `change_push` and `change_ship` write to the forge. `change_push` opens the draft on its first run in `build` and later pushes and re-renders. `unit_finish` stays ledger-only and its next step names `change_push`.
- **Pros**: one forge writer for the pull request; evidence tools stay offline-capable; pushes happen only at explicit milestones; pure renderer is easy to test.
- **Cons**: between milestones the pull request lags the ledger.
- **Why not chosen**: chosen.

### Alternative B: Unit tools publish
- **Approach**: `unit_start` and `unit_finish` edit the pull request directly, and `unit_finish` pushes.
- **Pros**: the pull request is always current.
- **Cons**: forge and network failures enter the evidence tools; a tick that succeeds while the push fails needs its own recovery; many more forge writes.
- **Why not chosen**: breaks the offline guarantee of the evidence tools and adds noise.

### Alternative C: Reconcile in hooks
- **Approach**: `session_start` or `/livespec next` re-renders and writes the pull request.
- **Pros**: no explicit step for the agent.
- **Cons**: hooks with forge side effects; a push from a hook works against the guard model (ADR 0004); unclear when the pull request is in sync.
- **Why not chosen**: hidden side effects and no clear sync point.

Feedback during `build` (decided separately):
- **Chosen**: ingest as findings routed to units, change stays in `build`.
- Rejected: move back to `review` as today (interrupts a started unit, spends `review_rounds`, there is no review gate yet in `build`).
- Rejected: show only on the card until `review` (contradicts "polls from build onward").

## Agreed Approach

Alternative A, with build-phase feedback ingested as findings that stay in `build`. The human chose both. A single publisher keeps the forge surface consistent and keeps unit evidence offline-capable, which matters more than real-time freshness: followers see progress at each milestone, and milestones are exactly when something worth seeing happened.

## Key Decisions

1. **When the draft opens** (my call): on the first `change_push` in `build` once the plan is locked and no `PR` line exists. The `build` next step names `change_push` before `unit_start U1` when there is no `PR` line. The draft has the units unchecked and an empty status table. The scope's "after the plan is approved" is met because `build` requires the approved plan gate.
2. **Push permission**: approving `define` is what permits the change branch to be pushed at all (issue scope), but the first push happens only at the first `change_push` in `build`; nothing is pushed in `define` or `plan`. Pushes go only through `change_push` and `change_ship`.
3. **Feedback during build** (human chose): the poll runs from `build`. A failing check becomes a `CRITICAL` finding routed to the unit it belongs to and blocks that unit's `unit_finish`; when no unit can be identified, it blocks leaving `build` for `review`. A human comment becomes a `needs-decision` finding and raises a question `Q<n>`. A located review comment routes to the unit whose `Files` list its path. The change stays in `build`; such a round does not count in `review_rounds` and writes no `stale` comment. In `review` and `ship`, today's behavior stays (back to `review`, counts in the cap). `unit_finish` never calls the forge for feedback: it blocks only on findings already ingested by a poll (session start, `/livespec next`, `change_push`), so the offline guarantee holds.
4. **Milestones** (my call): a unit ticked by `unit_finish`, a requested CI run, and ship. After a tick the next step names `change_push`. Each push re-renders the body and edits the status comment. A milestone that does not push (forge down) leaves the next step on `change_push`.
5. **Status comment** (my call): "pinned" means a single own comment on the pull request, found by its marker and edited in place, never re-posted while it exists (GitHub and Gitea have no API to pin a pull request comment). Unit table: unit, state (pending, started, done, blocked), commits, verify evidence (receipt reference and the CI run of the pushed head). Last 15 milestones, newest first. No YAML.
6. **Trailer** (my call): every non-merge commit from a unit's pre SHA to HEAD must carry `Livespec-Unit: U<n>` for that unit; otherwise `unit_finish` refuses, names the commits, and says how to amend them. The refusal is not an attempt. The receipt records the commit list. The check applies only to units whose `unit-start` entry was written by this version (it records that trailers are required); a unit started before the upgrade is not refused for missing trailers, and its receipt records the commits without the cross-check. A failing check with no file location routes to the unit of the newest trailered commit at or before the pushed head.
7. **Ship** (my call): `change_ship` keeps every current refusal, then marks the draft ready, requests the reviewers from project config `ship.reviewers` (none when empty), and re-renders. A change with no `PR` line (started before this version) still gets a pull request opened, now ready directly. An existing pull request not opened by the current account with `Refs #<change>` is still refused.
8. **Forge** (my call): `createPullRequest` gains `draft`; new `markReady(n)` and `requestReviewers(n, logins)`. `PullRequest` gains `draft`. GitHub creates drafts over REST and marks ready through GraphQL `markPullRequestReadyForReview` (REST cannot). Gitea's draft is the `WIP: ` title prefix; ready removes it; requesting reviewers uses its reviewer endpoint.
9. **Small-fix lane** (my call): no status comment; the fix pull request body gains one status line (tested HEAD and test result), refreshed by each `fix_ship`.
10. **#59 leftovers** (human asked to include them): a test for ledger-store "No ledger" (`readOwnRecords` with no `refs/livespec/<n>` gives no ledger records and no warning), and a test that fails when any source writes one of the six ledger kinds as a forge comment. Tests only; no behavior change.

## Open Questions

None blocking. Left to the builder: exact markdown layout of the body and status comment within the decisions above, the status comment's marker name, and how the GraphQL call is issued through `gh`.
