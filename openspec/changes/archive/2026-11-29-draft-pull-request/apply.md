# Apply Receipt

> Generated at the end of the apply phase to mark code-implementation
> complete and provide verify with the state it needs.
> Overwritten on each apply iteration; iteration counter grows.

**Change**: `draft-pull-request`
**Iteration**: `1`
**Applied at**: `2026-11-29 20:45`
**Executor**: `subagent-driven-development` (superspec.implementer writer, superspec.task-reviewer read-only; sequential in one worktree)

---

## Workspace

- **Worktree path**: `/Users/naicoi/Projects/oss/pi-livespec.draft-pull-request`
- **Worktree branch**: `draft-pull-request`
- **Feature branch**: `issue-60`
- **Base branch**: `main`

---

## Commits

- **Range**: `c293b24..3de48d8` (plus this receipt commit)
- **Count**: `52`

---

## Tasks

- **Completed**: `40 of 40` checkboxes in tasks.md flipped to `- [x]`
- **Remaining**: none

---

## Contract deviations

- `openDraftMode` / `pushDraftMode` / `pushReadyMode`: gain a `push: PushBranch` parameter; only the tool layer imports the guarded push path (command-guards "No tool calls the push path"); the guard allowlist is unchanged.
- `writePrLine`: optional `tool` name parameter, instead of rewriting its message.
- `pull-request` finding summary: also carries `round`, `advisory: false`, `agentSource: "livespec"` and an id hashed from its feedback keys (existing summary readers require them); recovery entries carry `feedback_keys: ["check-passed:<pushedHead>:<name>"]` (design D14).
- `collectFeedback`: returns `{ items, checks }`.
- `FindingSummaryData.packet/requested/effective`: optional, since a `pull-request` entry holds no packet hash, thinking or model.
- `changeLevelFindings`: optional third parameter `units` (done units' `Fixes` resolve findings).
- `Unit.fixes` (public): new `Fixes: finding:<ref>:<index>` unit field, decided by the user during apply (design D14); the unit digest includes it only when present, so existing locks stay valid.
- `guardedPush` refspec (public): accepts `HEAD:` or a full 40/64-hex SHA as source, `refs/heads/<branch>` as destination only (design D15, command-guards "Pinned commit refspec"), decided by the user with the final-review fix wave.
- `Forge.markReady` (public): returns the pull request read after the write; the Gitea title write is versioned (design D15).
- `linkedPullRequest`: moved to `src/ship/linked-pull-request.ts` with a `need` option; `ShipPoll`/`runPoll` moved to `src/ship/poll-gate.ts`.
- `ChangeState.unpushedUnknown`: new, with `unpushedUnits` (flow-engine rule 17, design D15).
- `gateDigest(body, { ignorePr })`: drops only the tool-written header `PR:` line for the ship freshness check (design D15).
- `publishSurface`: signature kept; adds `publishBody` / `publishStatus` for resumable ship publishing.
- `SurfaceUnit.commits`: holds display forms (commit links or short SHAs), not full SHAs.

---

## Lanes

| Task | Lane branch | Lane range | Review | Merge commit |
|---|---|---|---|---|
| Task 1 | sequential | `c293b24..5953254` | approved after 1 fix round | n/a |
| Task 2 | sequential | `c481c34..33235fb` | approved after 2 fix rounds | n/a |
| Task 3 | sequential | `b1d945e..96d0bc6` | approved | n/a |
| Task 4 | sequential | `b9589c7..f6bb59f` | approved after 2 fix rounds | n/a |
| Task 5 | sequential | `9b3679d..80a2b6f` | approved after 1 fix round | n/a |
| Task 6 | sequential | `5327ee4..a91ee1d` | approved with conditions (resolved by D14 and Task 7) | n/a |
| Task 7 | sequential | `4c4c0be..8aa9c09` | approved | n/a |
| Task 8 | sequential | `6ef4d8b..be52864` | approved after 1 fix round | n/a |
| Task 9 | sequential | `326504e..7494825` | approved | n/a |
| Task 10 | sequential | `7494825..7f5b594` | approved after 2 fix rounds | n/a |
| Task 11 | sequential | `6fcc3ec..a37be4e` | approved after 1 fix round | n/a |
| Final fix wave | sequential | `0bc9280..3de48d8` | whole-branch review "No" → fix wave → scoped re-review approved except residual C1 → residual fixed | n/a |

Final whole-branch review: base `c293b24`, head `c884f16`, verdict No (3 Critical, 7 Important); user chose to fix all in this change; specs and design D15 updated in `0bc9280`; fix wave `0bc9280..87f6a78`; residual C1 (poll lacked the linked-PR check) fixed in `3de48d8`. Last controller run: `bunx tsc --noEmit` clean, `bunx vitest run` 281 files / 4737 tests passed, `openspec validate draft-pull-request --strict` 0 errors.

---

## Next step

Run `/opsx-verify`.
