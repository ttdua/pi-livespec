# Apply Receipt

> Generated at the end of the apply phase to mark code-implementation
> complete and provide verify with the state it needs.
> Overwritten on each apply iteration; iteration counter grows.

**Change**: `prose-gates-by-reaction`
**Iteration**: `1`
**Applied at**: `2026-11-30 19:15`
**Executor**: `subagent-driven-development` (superspec.implementer writer, superspec.task-reviewer read-only; parallel lanes for Tasks 1–7, sequential in the change worktree for Tasks 8–12)

---

## Workspace

- **Worktree path**: `/Users/naicoi/Projects/oss/pi-livespec.prose-gates-by-reaction`
- **Worktree branch**: `prose-gates-by-reaction`
- **Feature branch**: `issue-61`
- **Base branch**: `main`

---

## Commits

- **Range**: `ec13d7a..59b0a87` (plus this receipt commit)
- **Count**: `56`

---

## Tasks

- **Completed**: `57 of 57` checkboxes in tasks.md flipped to `- [x]`
- **Remaining**: none

---

## Contract deviations

All internal; no public contract (Forge interface, config key) changed beyond the plan.

- `GateLinks` gains `quietMinutes`; `diff` is the compare URL prefix, the diff line needs `base`.
- `GateResultData`: defined in `src/interaction/gate-records-types.ts`, plus internal `reason?: string` (superseded reason for `Superseded: <reason>`).
- `projectGateEntry`: takes `unknownSurfaces` per entry and `selfPhases`; projected records carry `stored`, `seq`, `version` (entry version) and `gate`; a settled comment in another state than the result reads as superseded.
- `CommentsCache.listPull` removed again: pull request surfaces are read fresh.
- `postGate(…, links?)`; `DuplicateRequestError(…, kind?)` with kind `"race"`; ledger lock through `AppendInput.refuseIf` on `gate-request` and `gate-answer`.
- `settleGate` returns the settled comment and edits only own pending gate comments; `CompletionCtx` gains `invalidate(n)` and `surfaceOf`; `ResultRecord` gains a `{ gate }` variant; `gateComment()` removed.
- `RecordWriter.answer` → `recordAnswer` returns `{ record, won }`; `Completion.lost`.
- `Dispatched` gains `answered-elsewhere`; `Pending.readForge`; the dialog can return `{ kind: "pending" }`.
- `InteractionConfig.adapter` optional; helpers `supersedeAnswer`, `commandRequests`, `recommendedChoice`, `replyCandidates`, `poll-read.ts`.
- `GateRequestData` decoded at the ledger boundary; one `lateComments` implementation; `GateChatter` classifies by comment position.
- Finding header constants exported by `src/ship/durable-check.ts`, `src/docs/register.ts`, `src/subagents/payload.ts` and imported by `src/interaction/gate-text.ts`.

---

## Lanes

| Task | Lane branch | Lane range | Review | Merge commit |
|---|---|---|---|---|
| Task 1 | `prose-gates-by-reaction--task-1` | `ec13d7a..2c6e5b2` | approved | `0103a22` |
| Task 2 | `prose-gates-by-reaction--task-2` | `ec13d7a..397169c` | approved | `146b88d` |
| Task 3 | `prose-gates-by-reaction--task-3` | `ec13d7a..5fba95c` | approved | `baaea2d` |
| Task 4 | `prose-gates-by-reaction--task-4` | `f7be3b5..2677bb8` | approved after 3 fix rounds | `bf45499` |
| Task 5 | `prose-gates-by-reaction--task-5` | `f7be3b5..f4117aa` | approved after 1 fix round | `03639c5` |
| Task 6 | `prose-gates-by-reaction--task-6` | `f7be3b5..c902db0` | approved after 1 fix round | `5a4e1f5` |
| Task 7 | `prose-gates-by-reaction--task-7` | `1f5a512..e09f4c0` | approved with 1 ruling (empty note; later changed by the human, see below) | `49ab6c5` |
| Task 8 | sequential | `c904da9..6378b62` | approved | n/a |
| Task 9 | sequential | `6378b62..717e7f2` | approved | n/a |
| Task 10 | sequential | `b808975..ff828e8` | approved after 1 fix round | n/a |
| Task 11 | sequential | `5e0f14e..d43ad10` | approved after 1 fix round | n/a |
| Task 12 | sequential | `4b914e3..888b4d7`, E2E `6add025` | approved after 1 fix round | n/a |
| Final fix wave | sequential | `738e867..e0609a5` | re-review: 3 residual Important | n/a |
| Fix round 2 | sequential | `e0609a5..98a4fa4` | re-review clean | n/a |

Final whole-branch review: base `ec13d7a`, head `888b4d7`, verdict No (2 Critical, 8 Important). Human decisions: keep the shared-account model and document the guard as accident prevention, not a security boundary; make first-answer-wins atomic; prose gate empty note in the `select` fallback re-asks, cancel leaves it pending (delta spec `738e867`). Fix wave `738e867..e0609a5`; residuals (cross-session first answer, one gate per surface, settled comment backing) fixed with simple ledger locks in `020e5ed`, `98a4fa4`; concurrent use from two clones documented as the user's responsibility (human's call).

Last controller run: `bunx tsc --noEmit` clean; `bunx vitest run` 288 files / 4962 tests passed (at `98a4fa4`); live Gitea E2E 4/4 passed (`docs/evidence/prose-gates-e2e.md`); `openspec validate prose-gates-by-reaction` valid (long-requirement warnings only).

## Follow-ups

- Living spec wording that only fits legacy request gates (9 places in `ship-phase`, `approver-adapters`, `phase-gates`; most are replaced by this change's MODIFIED blocks at archive) → #62.
- Real agent isolation (separate token or bot account) → new issue, per the human's decision.
- Deferred minors from task reviews (style, small DRY items) are listed in the SDD ledger; none blocks merge per the final review triage.

---

## Next step

Run `/opsx-verify`.
