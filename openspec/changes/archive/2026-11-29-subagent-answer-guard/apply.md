# Apply Receipt

> Generated at the end of the apply phase to mark code-implementation
> complete and provide verify with the state it needs.
> Overwritten on each apply iteration; iteration counter grows.

**Change**: `subagent-answer-guard`
**Iteration**: `1`
**Applied at**: `2026-11-28 16:04 UTC`
**Executor**: `subagent-driven-development` (implementer: `superspec.implementer`; task reviewer and final whole-branch review: `superspec.task-reviewer`)

---

## Workspace

- **Worktree path**: `/Users/naicoi/Projects/oss/pi-livespec.subagent-answer-guard`
- **Worktree branch**: `subagent-answer-guard`
- **Feature branch**: `subagent_answer`
- **Base branch**: `main`

---

## Commits

- **Range**: `7b2d5c7..HEAD` (code through `dd1ad85`; this receipt and the plan Contracts note are the last commit)
- **Count**: `17` (16 before this receipt)

---

## Tasks

- **Completed**: `11 of 11` checkboxes in tasks.md flipped to `- [x]`
- **Remaining**: none

---

## Contract deviations

- `AnswerVerdict`: exported name for the `checkAnswer` return union; internal.
- `checkAnswer` sentence split: `.` splits only before whitespace or end, so `src/b.ts` stays one token; internal.
- Path-shaped tokens (design D3): detection first, `/` or `name.ext` with an alphanumeric extension of 1-5 chars, minus closed exclusion lists (URLs, numbers, `e.g`/`i.e`, slash alternations such as `and/or`, `asp.net`/`vb.net`), and `Files` globs match through `matchGlob`; internal; reason: the literal D3 wording refused ordinary answers and missed globs.
- `amendRequestSubjects`: shared amendment subject lookup moved to `src/interaction/requests.ts`, used by `amendSubject` and `basisFacts`; internal.
- `stuckAfter`, `latestQuestionIndex`, `questionRoute`, `DEFAULT_CHILD_QUESTIONS`, `childQuestionBudget`: new internal helpers (single budget default; one routing text for card, dispatch and `spec_review`).
- `ChangeState.subagents.pending.stuckSent`, `DispatchOutcome` question `topic`/`overBudget`: internal; `overBudget` set in the tool layer, not in `finish`.
- Public contracts (`subagent_answer { id, answer, basis? }`, `subagent_abort { id, reason }`, `loops.child_questions`): unchanged from plan.md.

All entries are recorded in plan.md "Contracts" (internal additions table).

---

## Lanes

| Task | Lane branch | Lane range | Review | Merge commit |
|---|---|---|---|---|
| `1` | `sequential` | `7b2d5c7..adefc5e` | approved (3 minor) | n/a |
| `2` | `sequential` | `3955344..6ee9ce4` | approved after 3 fix rounds | n/a |
| `3` | `sequential` | `70a4b94..ec21e2c` | approved (3 minor) | n/a |
| `4` | `sequential` | `eedf213..3623769` | approved (6 minor) | n/a |
| `5` | `sequential` | `4229c24..f2bf634` | approved (4 minor) | n/a |
| final | `sequential` | `5ba1940..dd1ad85` | whole-branch review: changes requested (I1-I4); fix wave approved | n/a |

Sequential because every pair of tasks that could run in parallel shares a file (see the SDD ledger pre-flight).

---

## Validation (parent, fresh)

- `bunx tsc --noEmit`: clean.
- `bunx vitest run`: 4389 of 4401 passed. The 12 failures are 30 s timeouts under full parallel load in `tests/e2e/*`, `tests/evidence/red-on-base.test.ts` and `tests/tools/change-park.test.ts`. Each failing file passes alone (`subagent-build` 6/6, `red-on-base` 13/13). The same six files fail on the base commit `7b2d5c7` when run together (3 timeouts), so this flakiness predates the change.

---

## Next step

Run `/opsx-verify`.
