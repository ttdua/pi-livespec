# Verification Report

**Change**: `livespec-issue-body-what-why`
**Verified at**: `2026-12-05 19:10`
**Iteration**: `1`
**Verifier**: parent session, with an independent `superspec.verifier` run for checks 3 to 5 (read-only); fresh test run by the parent.

---

## 1. Structural Validation (`openspec validate <change>`)

- [x] The command passes for this change

**Result**:

```text
openspec validate livespec-issue-body-what-why -> exit 0, "Change 'livespec-issue-body-what-why' is valid"
(4 WARNING lines: requirement text longer than 500 characters in change-issue-format "Legacy body refusal", forge-markers "Fixed comment templates" and "Agent text is quoted", openspec-migration "Migrate change comments to the ledger")
```

---

## 2. Task Completion (`tasks.md`)

- [x] Every box is ticked

`grep -c '^- \[x\]'` = 23, `grep -c '^- \[ \]'` = 0; `openspec instructions apply` progress 23 of 23.

| Open task | Reason | Blocks archive? |
|---|---|---|
| none | — | — |

---

## 3. Requirement Evidence

- [x] ADDED / MODIFIED: implementation evidence (file / line)
- [x] REMOVED: evidence the baseline behavior is gone
- [x] RENAMED: none in this change

59 requirements across 23 capabilities, all `Pass` (collected by the verifier; long requirements were traced from their main clauses and sampled tests, not every sub-clause).

| Capability | Requirement (operation) | Status | Evidence |
|---|---|---|---|
| change-issue-format | Status note, Forge alerts and fallback, Change changelog, Affected specs section, Legacy body refusal (ADDED) | Pass | `src/core/status-note.ts:20,42,59,80-90`; `src/forge/alerts.ts:8`; `src/core/legacy-body.ts:24,30,36`; `src/engine/next-step.ts:223` |
| change-issue-format | Unit contract and digest (ADDED) | Pass | `src/core/unit-parse.ts:99`; `tests/core/digest.test.ts:42` |
| change-issue-format | Questions parsing, Unit parsing, Unit digest, Tick and untick units (REMOVED) | Pass | `grep tickUnit\|untickUnit\|parseQuestions\|questionLines src` empty; `src/core/unit-blocks.ts` deleted; legacy parse only in `change.ts:119`, `unit-parse.ts:24` for migration; `tests/core/parse-change-gate.test.ts` enforces the boundary |
| change-issue-format | Body parsing, Initiative body parsing, Tick and untick changes (MODIFIED) | Pass | `src/core/change.ts:138`; `src/core/tick.ts:30,33` |
| ledger-store | Ledger ref and layout, Ledger entries (MODIFIED) | Pass | `src/core/record-kinds.ts:3`; `src/ledger/records.ts:138-161`; `src/ledger/index.ts:17,81` |
| forge-markers | Fixed comment templates (ADDED, narrowed at 9450be6) | Pass | `src/forge/templates.ts:8-40`; `src/ship/close.ts:119,185`; `src/interaction/gate-text.ts:202`; `src/interaction/forge-text.ts:182` |
| forge-markers | Agent text is quoted (ADDED) | Pass | `src/forge/templates.ts:30` |
| forge-markers | Core kinds and registration, Only own marked comments count (MODIFIED) | Pass | `src/forge/markers.ts:90,101,191,214` |
| forge-interface | Alert support (ADDED) | Pass | `src/forge/github.ts:249`, `gitea.ts:91`, `cache.ts:109`, `redact.ts:19`; `tests/forge/alerts.test.ts:35,41` |
| flow-pack | Output ids on the new body (ADDED) | Pass | `src/engine/snapshot.ts:59-70`; `tests/engine/snapshot.test.ts:591,599` |
| flow-engine | Change state, Next step precedence (MODIFIED) | Pass | `src/engine/snapshot.ts:192-193`; `src/engine/next-step.ts:223,384`; `tests/engine/next-step.test.ts:151,169` |
| unit-planning | Plan units tool, Digest lock, Unit amendments, Re-planning, Unit classification check (MODIFIED) | Pass | `src/tools/plan-units-steps.ts:76,184`; `src/ledger/unit-entries.ts:27-116`; `src/engine/locks.ts:183-195,311,331`; `src/interaction/complete-amend.ts:85` |
| unit-evidence | Unit finish tool (MODIFIED) | Pass | `src/tools/unit-finish.ts:47-62` |
| questions-and-stuck | Question tool, Question answers, Spec-diff requirement cascade (MODIFIED) | Pass | `src/tools/spec-question.ts:10,103-117`; `src/interaction/spec-cascade.ts:119,138` |
| finding-routing, discovered-dependencies, decision-seam, approver-adapters | Route effects, Resume tool, Human override, In-session adapter, Forge command comments (MODIFIED) | Pass | `src/review/effects.ts:62`; `src/tools/change-resume.ts:153`; `src/ledger/unit-entries.ts:116` |
| change-close | Close tool, Closed without merge (MODIFIED) | Pass | `src/ship/close.ts:115-130,185` |
| change-initiatives | Initiative status note (ADDED) and 6 MODIFIED | Pass | `src/core/initiative-note.ts`; `src/initiatives/status-note.ts:15-40`; `src/tools/change-split.ts:192,240` |
| change-tools, small-fix-lane | Change new tool, Spec write tool and validation, Move a fix into a change (MODIFIED) | Pass | `src/core/change-body.ts:11-36`; `src/tools/change-new.ts:30,62-67`; `src/tools/spec-write-rules.ts:9-30,79` |
| openspec-migration | Migrate change comments to the ledger (ADDED) | Pass | `src/commands/migrate-comments.ts:23-43,181`; `src/commands/migrate-comments-body.ts:59` |
| phase-gates, pull-request-surface, subagent-packets, ship-phase, context-injection | Gate comment, Pull request body, Context manifest, Ship tool, State refresh (MODIFIED) | Pass | `src/engine/locks.ts:311-332`; `src/ship/pr-surface.ts:73-105`; `src/subagents/answer-basis.ts:14-29`; `src/hooks/session.ts:39,261` |

---

## 4. Scenario Coverage

- [x] Every scenario maps to a test (329 table rows for 331 scenarios; the two missing rows have tests, see warnings)
- [x] The project test command was run fresh in this step

**Test command**: `bun run test` (vitest run), cwd `/Users/naicoi/Projects/oss/pi-livespec.livespec-issue-body-what-why`
**Result**: exit 0, 297 test files passed, 5106 tests passed, 0 failed (duration 1051 s). `bunx tsc --noEmit` exit 0. Verifier ran 9 single test files, all exit 0: alerts 7, status-note 14, legacy-body 3, digest 6, migrate-comments 35, change-close 35, ledger/entry 14, e2e/migrate-comments 2, parse-change-gate 2.

| Scenario | Test |
|---|---|
| All 331 scenarios | `## Scenario → test` table in `plan.md` (329 rows, every mapped file exists) |
| Unmigratable comment keeps the body | `tests/commands/migrate-comments.test.ts:227-245` (not in the table) |
| Next step unchanged | `tests/e2e/migrate-comments.test.ts:50` (not in the table) |
| Unit plan latest wins, Class change by latest entry, Only dropped units | `tests/ledger/records.test.ts:115`, `tests/ledger/question-ids.test.ts:43`, `tests/engine/snapshot.test.ts:599` (the table maps them to other files) |

---

## 5. Design and Contract Coherence (warning only)

- [x] Decisions in design.md match the code (D1 to D8; D6 against the narrowed forge-markers text)
- [x] Contracts in plan.md, with the Contract deviations in apply.md, match the code

All 18 compared entries match (readChange with `records`, unitFromBlock, latestUnitPlans/unitDoneState/latestQuestions, Unit.source/block, refreshStatus/statusFacts, runMigrateComments + `skipped`, appendMigrated, supportsAlerts, renderTemplate/quoteAgentText, unitTable, isLegacyBody/legacyBodyRefusal, gateDigest/digestUnder, withWarning/statusWarning, unit-render). Not verified: none.

**Drift warnings** (non-blocking):

- `src/forge/markers.ts:21` comment says `from` is "declared only, not yet used"; it is used now. Update the comment.
- The `question` and `status` templates (`src/forge/templates.ts:8`) have no caller. The narrowed forge-markers text allows it; the code is dead until a later change moves those comments.

---

## 6. Clean Tree and Commit Range

- [x] Working tree is clean (`git status --porcelain` empty before this receipt)

**Commit range**: `12b6e01..9450be6` (apply receipt at eff473c, spec narrowing at 9450be6; implementation range in apply.md is `12b6e01..d734271`)

---

## Issues

**CRITICAL**: none.

**WARNING**
1. `plan.md` scenario table lacks "Unmigratable comment keeps the body" and "Next step unchanged": add two rows (tests exist).
2. Three table rows map to a file that does not hold the scenario (Unit plan latest wins and Class change by latest entry → `tests/ledger/entry.test.ts`; Only dropped units → `tests/engine/pack-load.test.ts`): remap to the files in section 4.
3. 128 table rows map to a test file where the scenario name is paraphrased, not literal: accept, or rename tests if a name-based traceability check is wanted.
4. `src/forge/markers.ts:21` stale comment (see section 5).
5. `design.md` D6 and `apply.md` do not state explicitly that "Fixed comment templates" was narrowed at 9450be6 (apply.md lists spec changes without it): add one line to each.

**SUGGESTION**
- Add a focused test for the Changelog line of an amendment in `src/interaction/complete-amend.ts:85` (the implementation and an indirect test exist).
- Remove the unused `question` and `status` templates, or add callers later.

---

## Overall Decision

- [ ] PASS: proceed with `/opsx-continue` to finalize
- [x] PASS_WITH_WARNINGS: proceed, noting: all six checks pass with fresh tests green (5106) and no CRITICAL issue; the warnings are traceability and comment hygiene, listed above.
- [ ] FAIL: fix the cause, then re-apply (iteration N+1)

**Next step**:

Run `/opsx-continue` with the worktree as working directory to create the finalize artifact (code review gate, then merge into `issue-62`), then `/opsx-archive`. Fix warnings 1, 2, 4 and 5 before finalize if you want a clean trace.
