# Apply Receipt

> Generated at the end of the apply phase to mark code-implementation
> complete and provide verify with the state it needs.
> Overwritten on each apply iteration; iteration counter grows.

**Change**: `livespec-issue-body-what-why`
**Iteration**: `1`
**Applied at**: `2026-12-05 14:40`
**Executor**: `subagent-driven-development` (agents `superspec.implementer` and `superspec.task-reviewer`; parallel writer lanes in child worktrees)

---

## Workspace

- **Worktree path**: `/Users/naicoi/Projects/oss/pi-livespec.livespec-issue-body-what-why`
- **Worktree branch**: `livespec-issue-body-what-why`
- **Feature branch**: `issue-62`
- **Base branch**: `main`

---

## Commits

- **Range**: `12b6e01..d734271` (the receipt itself is committed after this range)
- **Count**: `52` (6 merge commits)

---

## Tasks

- **Completed**: `23 of 23` checkboxes in tasks.md flipped to `- [x]`
- **Remaining**: `none`

Final checks at `d734271`: `bun run test` 297 files / 5106 tests pass, `bunx tsc --noEmit` clean, `openspec validate livespec-issue-body-what-why` valid.

Open item for the user (not a task): final whole-branch review finding **I1** is not fixed. The `question` and `status` comment templates have no call site, and the gate and blocked comments pass agent text through their existing neutralizers instead of `quoteAgentText`, so forge-markers "Fixed comment templates" is only partly met. Options: route those comments through prose slots, or narrow the spec to the current state with a reason.

---

## Contract deviations

- `unit-plan` / `unit-done` data: carry `unit` (= entry id) because `fileFor` routes by it; ledger-store "Entry data" and plan Contracts amended (decision recorded).
- `Unit`: added `source: "body" | "ledger"` (validate ledger units against their own `block`) and `block` on body units; line-index fields removed in Task 5.
- `readChange`: optional third parameter `records` (answers live in own `question` comments); legacy body merges per id with the ledger.
- `LEGACY_BODY_GATE`: introduced false in Task 4, set true in Task 5, constant removed in the final fix round.
- `renderAlert` lives in `src/forge/alerts.ts`; `Change.statusRegion` added (Task 2).
- `Ledger.appendMigrated` / `MigratedAppendInput`: only the migration can set `from` and `at`; `append` strips them (Task 7 and final round).
- `MigrateResult.skipped`: skipped comments and answered-in-body questions block the body rewrite.
- `gateDigest` takes `{ v2 }`, `digestUnder` picks rules per request; `digest_version: 2` and the plan gate `units` map are new optional request fields.
- `Session.statusWarning` and `withWarning`: status write failures are reported in the tool result and on the card.
- `tickChange` / `untickChange` flip only the checkbox; the initiative note is a separate write.
- `unit-plan` data may carry `splitInto` (ledger-store spec updated).
- `renderUnit` replaced by `src/core/unit-render.ts` and no longer returns the pending status line.
- Spec text changed during apply: openspec-migration (warning only for unmigrated comments, skipped comments, pending requests), unit-planning scenarios for `plan_units` (ledger first, Base last).

---

## Lanes

| Task | Lane branch | Lane range | Review | Merge commit |
|---|---|---|---|---|
| 1 | `livespec-issue-body-what-why--task-1` | `12b6e01..9ccd3cd` | approved after 1 fix round | `bd99a32` |
| 2 | sequential | `1806e87..7bc27a5` | approved | n/a |
| 3 | `livespec-issue-body-what-why--task-3` | `12b6e01..eb5bca8` | approved | `e301a00` |
| 4 | sequential | `b32cbce..534260c` | approved after 1 fix round | n/a |
| 5 | `livespec-issue-body-what-why--task-5` | `9cc73fc..4e4de2f` | 3 part reviews ❌, then 2 fix rounds and a src/tests re-review: approved (`c27c481`) | `f06bdef` |
| 6 | `livespec-issue-body-what-why--task-6` | `9cc73fc..1731479` | approved | `941d4f1` |
| 7 | `livespec-issue-body-what-why--task-7` | `9cc73fc..881dfe5` | approved after 1 fix round | `95d3b74` |
| 8 | sequential | `109cdb7..2858e45` | final review fixes in `d734271` | n/a |

Whole-branch review: spec ❌ / quality changes needed on `a7aa962`; fix round 3 addressed I2, I3 and M1 to M7; I1 is open.

---

## Next step

Decide I1 (route through prose slots, or narrow forge-markers "Fixed comment templates"), then run `/opsx-verify`.
