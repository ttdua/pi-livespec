# Issue body as what & why, and migration — Implementation Plan

> Executed via `/opsx-apply`, which chooses the executor.
> Spec reference: this change's `specs/` and `design.md`.

**Goal:** Make the change issue body a what-and-why document, move unit contracts and questions to the ledger, and provide `/livespec migrate-comments` for open old-format changes.

**Architecture:** `Change` keeps its shape; `readChange(body, entries)` builds `units` and `questions` from three new ledger kinds, so consumers change only where they wrote or parsed body lines. A unit's body lines are stored as `block`, so the field parser, `unitDigest` and `units-format` stay unchanged and locked digests survive migration. The body gets a tool-rendered status region, new sections and an append-only Changelog. Comments render from fixed templates with quoted agent text. Migration appends ledger entries first and rewrites the body last, idempotent through `refuseIf`.

**Tech Stack:** TypeScript on bun, vitest (`bun run test`), `yaml`, the existing ledger store (git plumbing).

---

## Contracts

| Name | new / modified | Shape | public |
|---|---|---|---|
| `LedgerKind` | modified | adds `"unit-plan" \| "unit-done" \| "question-open"` (12 kinds) | no |
| `unit-plan` data | new | `{ unit: string; title: string; difficulty?: string; tags?: string[]; block: string[]; dropped?: true; amends?: string; splitInto?: number }`, entry id `<U>` and `unit` equals it, file `units/<U>.yaml`; `block` = body lines after the heading and before the status line, every field line included; no digest stored. Task 5 fix 1 adds `splitInto` to source tombstones so a split can resume after the source body write conflicts | no |
| `unit-done` data | new | `{ unit: string; done: boolean }`, entry id `<U>` and `unit` equals it, file `units/<U>.yaml` | no |
| `question-open` data | new | `{ class: "blocking" \| "non-blocking"; text: string }`, entry id `Q<n>`, file `questions.jsonl`; latest entry per id wins | no |
| `latestUnitPlans(entries)` / `unitDoneState(entries)` / `latestQuestions(entries)` | new | `Map<string, UnitPlanData>` / `Map<string, boolean>` / `Map<string, QuestionOpenData>` in `src/ledger/records.ts` | no |
| `unitFromBlock(id: string, title: string, block: string[]): Unit` | new | `src/core/unit-parse.ts`, wraps the existing field parser moved from `change.ts` | no |
| `readChange(body: string, entries: LedgerEntry[], records?: MarkedComment[]): Change` | new | `src/core/read-change.ts`; same `Change` as `parseChange`; units/questions from entries, legacy fallback when body has blocks and the ledger has none. `records` (own marked records, default none) added in Task 4: "answered" comes from own `question` result comments, which are not ledger entries (D2) | no |
| `Unit` | modified | adds optional `source: "body" \| "ledger"` (Task 4 fix round 1: lets `units-format` read a ledger unit's own `block` and skip the status-line check); keeps `raw` and parsed fields; removes `statusLine`, `statusText`, `startLine`, `endLine` in Task 5 step 5 only. Task 5: `block` (heading plus field lines, no status line) is set for body units too, so the migration and readers take a unit's lines from `block`; `units-format` reports `line` within the block | no |
| status region | new | `<!-- livespec:status -->` … `<!-- /livespec:status -->` after the ownership lines, before the first `##` | yes (issue format) |
| `StatusFacts` | new | `{ phase: string; unitsDone?: number; unitsTotal?: number; pr?: { number: number; url: string }; next: string; closed?: boolean }` | no |
| `refreshStatus(forge: Forge, issue: number, snapshot: ChangeState): Promise<void>` / `statusFacts(snapshot: ChangeState): StatusFacts` | new | `src/core/status-refresh.ts`; builds the facts and writes the note | no |
| `runMigrateComments(issue: number, deps: MigrateDeps): Promise<MigrateResult>` | new | `src/commands/migrate-comments.ts` | no |
| `MigratedAppendInput` / `Ledger.appendMigrated(n, input)` | new (internal deviation, Task 7 fix round 1) | `AppendInput & { from: string; at: string }` in `src/ledger/entry.ts`; `from` is the forge comment id, `at` its creation time as ISO 8601 UTC. Separate from `AppendInput` so only the migration can set `from` and `at` | no |
| `MigrateResult` | modified (Task 7 fix round 1) | adds `skipped: { id: string; reason: string }[]`; the body is not rewritten while it is non-empty | no |
| `unitTable(entries: LedgerEntry[]): string` | new | prose unit table for the plan gate payload, `src/engine/gate-payload.ts`; `ReviewFacts` gains optional `entries` (Task 5) | no |
| ledger unit writers | new (Task 5) | `src/ledger/unit-entries.ts`: `appendUnitPlan`, `appendUnitDone`, `appendNewQuestion`, `appendQuestionClass`, all conditional through `refuseIf`; `src/core/unit-render.ts` replaces `unit-blocks.ts` (`UnitInput`, `renderUnitBlock`, `renderUnit`); `renderUnit` returns the heading and fields only, since done state is stored separately; `planAmend` accepts raw ledger entries to reserve historical ids; `src/core/tick.ts` keeps only `tickChange`/`untickChange` (Task 6's `close.ts` imports them) and flips only the checkbox (the initiative note is recomputed by a separate `refreshInitiativeNote` write); `unitLines(unit)` no longer takes the change; `gateDigest` takes `{ v2 }` and `digestUnder(request, body)` selects the rules by the request's `digest_version`; the plan `GateSnapshot` stores `units` (displayed digests); `Session.statusWarning` reports a failed status write | no |
| `legacyBodyRefusal(tool, body, issue)` / `legacyStateRefusal(tool, state)` | new (Task 5) | `src/core/legacy-body.ts`; `LEGACY_BODY_GATE` is now `true` | no |
| `refreshStatusNote(session, issue)` / `afterStatusChange(session, issue)` | new (Task 5) | `src/core/status-refresh.ts` / `src/tools/guard.ts`: never throw, record a failed note write | no |
| initiative status note | new (Task 5) | `src/core/initiative-note.ts` (pure render, counts rewrite on tick) and `src/initiatives/status-note.ts` (`refreshInitiativeNote`) | no |
| `isLegacyBody(body: string): boolean` | new | true when the body holds `## Units` or `## Questions`; `src/core/legacy-body.ts` | no |
| `renderStatusNote(f: StatusFacts, alerts: boolean): string` / `writeStatusNote(body, note): string` / `appendChangelog(body, date, text): string` / `renderAffectedSpecs(change, repoUrl?): string` | new | `src/core/status-note.ts`, pure; `withAffectedSpecs(body, repoUrl)` is shared by spec_write (Capabilities only), change_start and change_split so unrelated writes preserve the section | no |
| body sections | modified | `## Why`, `## What changes`, `## Out of scope`, `## Affected specs`, `## Design`, `## Changelog`, `## Durable docs`; no `## Questions`/`## Units` | yes (issue format) |
| Changelog line | new | `- <YYYY-MM-DD> — <one line>` | yes |
| `Forge.supportsAlerts(): boolean` | new | GitHub true; Gitea true from 1.22.0, false when unknown | no |
| `renderAlert(kind: "note" \| "warning", text: string, alerts: boolean): string` | new | `src/forge/alerts.ts`; `> [!NOTE]` or `> **Note:**` | no |
| `renderTemplate(name: TemplateName, slots: Record<string, string>): string` / `quoteAgentText(text: string): string` | new | `src/forge/templates.ts`; unknown slot throws; `quoteAgentText` applies `neutralizeClosing` first | no |
| `TemplateName` | new | `"gate" \| "question" \| "blocked" \| "close-summary" \| "initiative-summary" \| "status"` | no |
| `/livespec migrate-comments <#issue>` | new | result `{ appended: Record<string, number>; bodyRewritten: boolean; skipped: { id: string; reason: string }[] }` | yes (CLI) |
| `close-summary` comment | modified | slots: `shipped` (prose), PR link and merge time, specs updated, `followUps` (prose); initiative variant lists changes with PR links | yes (comment) |
| gate digest | modified | body digest excludes the status region and `## Changelog` | no |

---

## Task 1: Ledger kinds and unit/question records — implements 1

**Covers:** 1.1, 1.2, 1.3
**Difficulty:** Normal
**Blocked by:** none
**Files:** create `src/core/unit-parse.ts`; modify `src/core/record-kinds.ts`, `src/ledger/entry.ts`, `src/ledger/records.ts`, `src/core/change.ts` (import `parseUnit` from `unit-parse.ts`), `src/forge/markers.ts`; tests `tests/ledger/entry.test.ts`, `tests/ledger/records.test.ts`, `tests/core/digest.test.ts`, `tests/forge/ledger-kinds-static.test.ts`.

- [ ] **Step 1:** Failing tests: `fileFor("unit-plan", {unit:"U2"})` is `units/U2.yaml`, `fileFor("question-open", …)` is `questions.jsonl`; an entry of a wrong shape is refused; `registerKind("unit-plan")` throws; latest `unit-plan` wins and `dropped` removes the unit; `unit-done` true then false reads not done; a second `question-open` for `Q2` with `class: non-blocking` wins; `unitDigest(unitFromBlock("U3", title, block))` equals `unitDigest` of the same unit parsed from the example body, with and without `Fixes`.
- [ ] **Step 2:** Run `bun run test tests/ledger tests/core/digest.test.ts tests/forge/ledger-kinds-static.test.ts`; expect FAIL.
- [ ] **Step 3:** Add the kinds and data checks; add `latestUnitPlans`, `unitDoneState`, `latestQuestions`; move `parseUnit` to `unit-parse.ts` and export `unitFromBlock` from it.
- [ ] **Step 4:** Run the same command; expect PASS.
- [ ] **Step 5:** Commit `feat(ledger-store): unit-plan, unit-done and question-open kinds`.

---

## Task 2: Body format — implements 2

**Covers:** 2.1, 2.2, 2.3
**Difficulty:** Hard
**Blocked by:** Task 1 (both edit `src/core/change.ts`; Task 1 moves `parseUnit` out first)
**Files:** modify `src/core/change-body.ts`, `src/core/change.ts`, `src/core/sections.ts`, `src/forge/types.ts`, `src/forge/github.ts`, `src/forge/gitea.ts`, `src/forge/version.ts`, `src/forge/cache.ts`, `src/forge/redact.ts`, `tests/forge/memory-forge.ts`, `src/engine/locks.ts` (`gateDigest` excludes the status region and Changelog); create `src/core/status-note.ts`, `src/core/legacy-body.ts`; tests `tests/core/change.test.ts`, `tests/core/legacy-body.test.ts`, `tests/engine/locks.test.ts`, `tests/core/sections.test.ts`, `tests/core/status-note.test.ts`, `tests/forge/alerts.test.ts`, `tests/forge/version.test.ts`.

- [ ] **Step 1:** Failing tests: new `changeBody` has the seven sections and no `## Questions`/`## Units`; a body without markers round-trips byte for byte; `writeStatusNote` changes only the region, inserts it after the ownership lines and before `## Why` when absent, and keeps a human-edited `## Design` byte-identical; `appendChangelog` adds one line and never edits earlier ones; `renderAffectedSpecs` gives the compare link only when `Branch` exists; a legacy body (`## Proposal`, `## Questions`, `## Units`) still parses; `renderAlert("note", t, false)` starts `> **Note:**`; Gitea 1.21.5, 1.22.0 and an unreadable version give false, true, false; the body digest ignores the status region and Changelog.
- [ ] **Step 2:** Run `bun run test tests/core tests/forge/alerts.test.ts tests/forge/version.test.ts`; expect FAIL.
- [ ] **Step 3:** Implement `renderStatusNote`, `writeStatusNote`, `appendChangelog`, `renderAffectedSpecs` (pure) in `status-note.ts`; extend `parseChange`; add `supportsAlerts` to both adapters, the two wrapper forges and the memory forge; exclude region and Changelog in `gateDigest`; add `isLegacyBody`.
- [ ] **Step 4:** Run the same command; expect PASS.
- [ ] **Step 5:** Commit `feat(change-issue-format): what-and-why body, status note, changelog`.

---

## Task 3: Fixed comment templates — implements 3

**Covers:** 3.1, 3.2
**Difficulty:** Normal
**Blocked by:** none
**Files:** create `src/forge/templates.ts`; modify `src/ship/surface-escape.ts` (export shared helpers only), `src/interaction/gate-text.ts`, `src/interaction/forge-text.ts`; tests `tests/forge/templates.test.ts`, `tests/interaction/gate-text.test.ts`, `tests/interaction/forge-text.test.ts`.

- [ ] **Step 1:** Failing tests: `renderTemplate("question", {id, class, text})` equals the fixed template with `text` only inside the slot; an unknown slot throws; `quoteAgentText` on `<!-- livespec:gate:x.abcdef1 -->`, `Fixes #12`, an unclosed fence, an unclosed `<details>`, `- [ ] x`, `/livespec choose A`, `## Heading` and `C1 text` leaves no line starting `<!-- livespec:`, no closing keyword with a reference, and no task item, fence or details element that outlives the quote.
- [ ] **Step 2:** Run `bun run test tests/forge/templates.test.ts tests/interaction`; expect FAIL.
- [ ] **Step 3:** Implement `renderTemplate` and `quoteAgentText`; call `neutralizeClosing` and the briefing text rules inside `quoteAgentText`; render gate and blocked comments through templates without changing their existing text.
- [ ] **Step 4:** Run the same command; expect PASS.
- [ ] **Step 5:** Commit `feat(forge-markers): fixed comment templates and quoted agent text`.

---

## Task 4: Readers — implements 4

**Covers:** 4.1, 4.2, 4.3, 4.4, 4.5
**Difficulty:** Very Hard
**Blocked by:** Task 1, Task 2
**Files:** create `src/core/read-change.ts`, `src/core/status-refresh.ts`, `tests/core/parse-change-gate.test.ts`; modify `src/engine/snapshot.ts`, `src/engine/locks.ts`, `src/engine/next-step.ts`, `src/engine/unpushed.ts`, `src/subagents/answer-basis.ts`, `src/subagents/sources-change.ts`, `src/subagents/sources-forge.ts`, `src/subagents/lanes.ts`, `src/subagents/build-loop.ts`, `src/subagents/finish-gate.ts`, `src/interaction/amend-body.ts`, `src/interaction/complete-amend.ts`, `complete-gate.ts`, `complete-overrides.ts`, `complete-question.ts`, `complete-validate.ts`, `complete-effects.ts`, `src/interaction/spec-cascade.ts`, `spec-cascade-plan.ts`, `src/interaction/dialog/*`, `src/review/effects.ts`, `src/ship/build-feedback.ts`, `src/ship/pr-surface.ts`, `src/content/wip.ts`, `src/evidence/wip.ts`, `src/evidence/refusals.ts`, `src/evidence/red-on-base.ts`, `src/docs/readers.ts`, `src/initiatives/size-limits.ts`, `src/initiatives/sync.ts`; tests `tests/engine/next-step.test.ts`, `tests/engine/locks.test.ts`, `tests/core/read-change.test.ts`, `tests/engine/*`, `tests/subagents/answer-basis.test.ts`, `tests/ship/pr-surface.test.ts`.

- [ ] **Step 1:** Failing tests: `readChange` of a new body plus entries gives units (latest plan, done state) and questions (class from the latest `question-open`, answered when an own `question` comment names the id); a legacy body without entries still reads its own blocks; `basisFacts` reads `unitFiles` and `answeredQuestions` from a body with no `## Units`; the PR body renders `- [x] **U1**`/`- [ ] **U2**` and the `<details>` fields from entries; `sectionPresence` reports `Units` from entries and `issue#Proposal` reads `## What changes`; a `unit-plan` entry that changes a locked unit's digest without `amends` freezes it, and a `dropped` unit leaves the lock; a legacy body yields the next step `/livespec migrate-comments`; `refreshStatus` writes the note from a snapshot; `tests/core/parse-change-gate.test.ts` fails when any `src/**/*.ts` outside `read-change.ts`, `change.ts` and the migration reads `.units` or `.questions` from a `parseChange(` result.
- [ ] **Step 2:** Run `bun run test tests/core tests/engine tests/subagents tests/ship tests/interaction tests/review`; expect FAIL.
- [ ] **Step 3:** Implement `readChange`; call it once in `snapshot.ts` and carry the result in the state; replace every `parseChange(...).units|questions` call listed in Files with the state's change (or a `readChange` of the fetched body and ledger entries where no state exists). Implement the freeze rule and the legacy next-step in `locks.ts` and `next-step.ts`, and `refreshStatus`/`statusFacts`. Keep `Unit` body line fields until Task 5.
- [ ] **Step 4:** Run `bun run test` and `bunx tsc --noEmit`; expect PASS.
- [ ] **Step 5:** Commit `refactor(change-issue-format): read units and questions from the ledger`.

---

## Task 5: Writers — implements 5

**Covers:** 5.1, 5.2, 5.3, 5.4, 5.5, 5.6
**Difficulty:** Very Hard
**Blocked by:** Task 3, Task 4
**Files:** modify `src/tools/plan-units.ts`, `plan-units-steps.ts`, `classify-units.ts`, `unit-amend.ts`, `unit-finish.ts`, `unit-start.ts`, `spec-question.ts`, `spec-write.ts`, `spec-write-rules.ts`, `change-new.ts`, `change-split.ts`, `change-resume.ts`, `change-park.ts`, `initiative-propose.ts`, `src/initiatives/propose.ts`, `complete.ts`, `card.ts`, `drafts.ts`, `src/core/question-lines.ts`, `src/core/validate-units.ts`, `src/engine/gate-payload.ts`, `src/review/effects.ts` (rebuild appends `unit-done` false), `src/deps/new-dependency.ts`, `src/interaction/complete-question.ts`, `complete-amend.ts`, `complete-effects.ts`, `complete-validate.ts`, `amend-body.ts`, `poll.ts`, `poll-read.ts`, `spec-cascade.ts`, `spec-cascade-plan.ts`, `src/tools/spec-gate.ts`, `src/tools/change-start.ts`, `src/tools/change-ship.ts`, `src/engine/locks.ts` (`gateDigest` line fields), `src/decide/*` (override appends `unit-plan`); delete `src/core/tick.ts`, `src/core/unit-blocks.ts`, `tests/core/tick.test.ts`, `tests/core/unit-blocks.test.ts` after the last use; tests under `tests/tools/`, `tests/interaction/`, `tests/initiatives/` (create `tests/initiatives/status-note.test.ts`), `tests/decide/`, `tests/core/question-lines.test.ts`.

- [ ] **Step 1:** Failing tests, one per spec scenario of `unit-planning`, `unit-evidence`, `questions-and-stuck`, `change-tools`, `change-initiatives` and `finding-routing`: `plan_units` appends one `unit-plan` per unit then `Base`, a conflict keeps entries and old `Base`, a rerun appends no entry again; `unit_amend` approved appends the replacement with `amends`, one Changelog line naming the unit and an `amendment` comment; `unit_finish` appends `unit-done`, a crash between receipt and `unit-done` is finished once; a rebuild appends `unit-done` false; `spec_question` appends `question-open` with the next number and refuses on a legacy body; "answer later" appends a non-blocking entry; `change_new` body has no `## Units`; `change_split` appends `unit-plan` to the new change and `dropped` to `#N`; the initiative body starts with a status note whose counts follow ticks; the plan gate payload shows the unit table from entries; a cascade or sync appends `unit-done` false; a human override appends a `unit-plan` entry with the new difficulty.
- [ ] **Step 2:** Run `bun run test tests/tools tests/initiatives tests/core`; expect FAIL.
- [ ] **Step 3:** Rewrite each writer to append ledger entries through the ledger `append` (entry first, body last, `refuseIf` for idempotency), use `appendChangelog` and `writeStatusNote` through the versioned body write, keep every existing refusal, and call the status refresh at phase change, unit finish, amend, park, resume and PR open.
- [ ] **Step 4:** Move the interaction writers (answer, amend, cascade, class commands) and the gate digest line fields. Run `bun run test tests/interaction tests/tools`; expect PASS.
- [ ] **Step 4b:** After the last writer is moved, delete `tick.ts`, `unit-blocks.ts`, their tests and the body line fields of `Unit`; run `bun run test` and `bunx tsc --noEmit`; expect PASS.
- [ ] **Step 5:** Commit `feat(unit-planning): plan, amend, finish and questions write the ledger`.

---

## Task 6: Close summary — implements 6

**Covers:** 6.1
**Difficulty:** Normal
**Blocked by:** Task 2, Task 3
**Files:** modify `src/ship/close.ts`, `src/forge/templates.ts`; tests `tests/tools/change-close.test.ts`, `tests/ship/close.test.ts`.

- [ ] **Step 1:** Failing tests: the `close-summary` holds shipped text, PR link and merge time, specs updated and follow-ups and no unit list or round count; a forged marker line in the shipped text starts no line with `<!-- livespec:` (except the own marker); the abandon summary holds the reason through the same template; the initiative summary lists changes and PR links; the status note reads `closed` before the issue closes; retries post at most one summary.
- [ ] **Step 2:** Run `bun run test tests/tools/change-close.test.ts tests/ship/close.test.ts`; expect FAIL.
- [ ] **Step 3:** Add the `close-summary` and `initiative-summary` templates and use them in both close paths; write the closed note before `closeIssue`.
- [ ] **Step 4:** Run the same command; expect PASS.
- [ ] **Step 5:** Commit `feat(change-close): short close summary`.

---

## Task 7: Migration command — implements 7

**Covers:** 7.1, 7.2
**Difficulty:** Hard
**Blocked by:** Task 1, Task 2, Task 4
**Files:** create `src/commands/migrate-comments.ts`; modify `src/commands/subcommands.ts`, `src/commands/messages.ts`, `src/forge/markers.ts` (skip the ledger-kind warning for migrated comments); tests `tests/commands/migrate-comments.test.ts`, `tests/e2e/migrate-comments.test.ts`, `tests/forge/markers.test.ts`.

- [ ] **Step 1:** Failing tests per spec scenario: counts per kind with `from`, `at` and `after` anchors in comment order; legacy units, ticked units and questions become `unit-plan` (with `block`), `unit-done`, `question-open`; body rewritten (no `## Units`/`## Questions`, `## Why` and `## Out of scope` as `—`, Changelog line with the sha256 of the old body); a rebuttal with `rebuts: "501"` resolves through `from`; a second run appends and writes nothing; a failed body write is resumed; two concurrent runs append each entry once; migrated digests equal locked digests; old comments unchanged and no warning for them; closed change, read-only forge, failed fetch and a pending gate or amendment request refuse; an answered question gets a `question-open` entry.
- [ ] **Step 2:** Run `bun run test tests/commands/migrate-comments.test.ts tests/forge/markers.test.ts`; expect FAIL.
- [ ] **Step 3:** Implement `runMigrateComments(issue, deps)` in the spec's order and register `migrate-comments` next to `migrate-openspec`.
- [ ] **Step 4:** Add the e2e test on a legacy fixture (comments, plan gate, ticked U1, answered Q1): after migration the card's next step and the frozen set equal the pre-migration ones. Run `bun run test`; expect PASS.
- [ ] **Step 5:** Commit `feat(openspec-migration): migrate change comments to the ledger`.

---

## Task 8: Docs and ADR — implements 8

**Covers:** 8.1
**Difficulty:** Easy
**Blocked by:** Task 5, Task 6, Task 7
**Files:** create `docs/decisions/0009-forge-human-surface.md`; modify `docs/decisions/README.md`, `docs/architecture.md`, `README.md`, `README.vi.md`, `CHANGELOG.md`; tests `tests/manifest.test.ts` (existing docs checks).

- [ ] **Step 1:** Write ADR 0009 (Status Accepted, refines 0002 and 0008: forge = what a person reads, decides or follows; ledger = what tools read back; units and questions moved; migration command; breaking note for changes in flight), add its row to the README table, update the architecture surface table and command list, add the CHANGELOG entry.
- [ ] **Step 2:** Run `bun run test`; expect PASS.
- [ ] **Step 3:** Commit `docs: ADR 0009 forge human surface`.

---

## Review Focus

- A human edit inside the status region is overwritten on the next write; an edit outside it survives (Task 2).
- A legacy body with `## Units` and no ledger entries still reads, so a half-migrated change loses nothing (Task 4).
- Two migrations racing append each entry once through `refuseIf` (Task 7).
- A question whose class a human edits on the web is no longer read (Task 5).
- A plan gate approved before migration keeps locked digests (Task 7).
- A status write that conflicts twice reports it and leaves the ledger append in place (Task 2, Task 5).

---

## Scenario → test

One row per `#### Scenario:` of the delta specs. Files marked (new) are created by the task that owns the code.

- approver-adapters / In-session adapter / Approve in the TUI → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Unavailable without UI → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Answer later in session → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Question candidate picked in session → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Own answer instead of a candidate → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Empty required text in the fallback → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Empty note on a prose gate in the fallback → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Dialog in the TUI → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Select chain in RPC mode → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Fallback when the dialog draws nothing → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Same answer on both paths → `tests/interaction/in-session.test.ts`
- approver-adapters / In-session adapter / Cancelled gate dialog → `tests/interaction/in-session.test.ts`
- approver-adapters / Forge command comments / Approve by a writer → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Command on a prose gate → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Command without write access ignored → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Command before the request ignored → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Answer that changes a requirement → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Answer with a class → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Class command applied once → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Class command recorded across sessions → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Class command already matching → `tests/interaction/poll.test.ts`
- approver-adapters / Forge command comments / Class rewrite conflict retried → `tests/interaction/poll.test.ts`
- change-close / Close tool / Close after merge → `tests/tools/change-close.test.ts`
- change-close / Close tool / Close deletes the ledger → `tests/tools/change-close.test.ts`
- change-close / Close tool / Not merged → `tests/tools/change-close.test.ts`
- change-close / Close tool / Last change of an initiative → `tests/tools/change-close.test.ts`
- change-close / Close tool / Retry after a partial close → `tests/tools/change-close.test.ts`
- change-close / Close tool / Retry after the initiative closed → `tests/tools/change-close.test.ts`
- change-close / Close tool / Initiative summary → `tests/tools/change-close.test.ts`
- change-close / Close tool / Short close summary → `tests/tools/change-close.test.ts`
- change-close / Close tool / Agent text is quoted → `tests/tools/change-close.test.ts`
- change-close / Closed without merge / Pull request closed unmerged → `tests/tools/change-close.test.ts`
- change-close / Closed without merge / Abandoned change has nothing left to do → `tests/tools/change-close.test.ts`
- change-close / Closed without merge / Abandon → `tests/tools/change-close.test.ts`
- change-close / Closed without merge / Drop after a discovered dependency → `tests/tools/change-close.test.ts`
- change-close / Closed without merge / Drop with a draft pull request → `tests/tools/change-close.test.ts`
- change-close / Closed without merge / Ready pull request not closed by abandon → `tests/tools/change-close.test.ts`
- change-close / Closed without merge / Abandon refused without a pull request or drop → `tests/tools/change-close.test.ts`
- change-initiatives / Initiative status note / Progress on the initiative → `tests/initiatives/status-note.test.ts`
- change-initiatives / Initiative status note / Tick rewrites the note → `tests/initiatives/status-note.test.ts`
- change-initiatives / Split rule / Too many capabilities suggests an initiative → `tests/initiatives/split-rule.test.ts`
- change-initiatives / Split rule / Within limits → `tests/initiatives/split-rule.test.ts`
- change-initiatives / Initiative gate completion / Approval creates everything at once → `tests/initiatives/propose.test.ts`
- change-initiatives / Initiative gate completion / Initiative name taken → `tests/initiatives/propose.test.ts`
- change-initiatives / Initiative gate completion / Retry after a crash → `tests/initiatives/propose.test.ts`
- change-initiatives / Initiative gate completion / Changes requested → `tests/initiatives/propose.test.ts`
- change-initiatives / Initiative amendment / New change added midway → `tests/initiatives/propose.test.ts`
- change-initiatives / Initiative amendment / Abandoned dependency removed from a started change → `tests/initiatives/propose.test.ts`
- change-initiatives / Initiative amendment / Initiative closes after an abandoned entry is removed → `tests/initiatives/propose.test.ts`
- change-initiatives / Initiative amendment / Amendment cycle refused → `tests/initiatives/propose.test.ts`
- change-initiatives / Initiative amendment / Planned change cannot be re-proposed → `tests/initiatives/propose.test.ts`
- change-initiatives / Change split tool / Split with a dependency on a unit that stays → `tests/tools/change-split.test.ts`
- change-initiatives / Change split tool / Split brings the capability count within limits → `tests/tools/change-split.test.ts`
- change-initiatives / Change split tool / Split during build returns to plan → `tests/tools/change-split.test.ts`
- change-initiatives / Change split tool / Split refused while parked → `tests/tools/change-split.test.ts`
- change-initiatives / Change split tool / Split refused when a remaining unit depends on a moved one → `tests/tools/change-split.test.ts`
- change-initiatives / Change split tool / Started unit cannot move → `tests/tools/change-split.test.ts`
- change-initiatives / Initiative propose tool / Proposal sent → `tests/tools/initiative-propose.test.ts`
- change-initiatives / Initiative propose tool / Cycle refused → `tests/tools/initiative-propose.test.ts`
- change-initiatives / Initiative propose tool / Bare spec_gate refused → `tests/tools/initiative-propose.test.ts`
- change-initiatives / Sync with the integration branch / Sibling merged → `tests/tools/change-sync.test.ts`
- change-initiatives / Sync with the integration branch / Regression receipts → `tests/tools/change-sync.test.ts`
- change-initiatives / Sync with the integration branch / Failing unit after the merge → `tests/tools/change-sync.test.ts`
- change-initiatives / Sync with the integration branch / Regression during review → `tests/tools/change-sync.test.ts`
- change-initiatives / Sync with the integration branch / Conflict → `tests/tools/change-sync.test.ts`
- change-issue-format / Status note / Status note content → `tests/core/status-note.test.ts`
- change-issue-format / Status note / Only the region is rewritten → `tests/core/status-note.test.ts`
- change-issue-format / Status note / Position after ownership lines → `tests/core/status-note.test.ts`
- change-issue-format / Status note / Conflict on a status write → `tests/core/status-note.test.ts`
- change-issue-format / Status note / No region yet → `tests/core/status-note.test.ts`
- change-issue-format / Forge alerts and fallback / Gitea without alerts → `tests/forge/alerts.test.ts`
- change-issue-format / Forge alerts and fallback / Unknown version → `tests/forge/alerts.test.ts`
- change-issue-format / Change changelog / Amendment appends one line → `tests/core/status-note.test.ts`
- change-issue-format / Change changelog / Earlier lines kept → `tests/core/status-note.test.ts`
- change-issue-format / Unit contract and digest / Example unit fields → `tests/core/digest.test.ts`
- change-issue-format / Unit contract and digest / Depends dash → `tests/core/digest.test.ts`
- change-issue-format / Unit contract and digest / Kind refactor → `tests/core/digest.test.ts`
- change-issue-format / Unit contract and digest / Whitespace normalization → `tests/core/digest.test.ts`
- change-issue-format / Unit contract and digest / Kind inside the block → `tests/core/digest.test.ts`
- change-issue-format / Unit contract and digest / Digest stable across storage → `tests/core/digest.test.ts`
- change-issue-format / Unit contract and digest / Difficulty, Tags and done state excluded → `tests/core/digest.test.ts`
- change-issue-format / Unit contract and digest / Contract change alters digest → `tests/core/digest.test.ts`
- change-issue-format / Affected specs section / Link after start → `tests/core/status-note.test.ts`
- change-issue-format / Affected specs section / Before start → `tests/core/status-note.test.ts`
- change-issue-format / Legacy body refusal / Write on a legacy body → `tests/core/legacy-body.test.ts`
- change-issue-format / Legacy body refusal / Legacy body is still readable → `tests/core/legacy-body.test.ts`
- change-issue-format / Legacy body refusal / Next step names the migration → `tests/core/legacy-body.test.ts`
- change-issue-format / Change issue body parsing / Example body round trip → `tests/core/change.test.ts`
- change-issue-format / Change issue body parsing / Optional ownership lines → `tests/core/change.test.ts`
- change-issue-format / Change issue body parsing / Capabilities line → `tests/core/change.test.ts`
- change-issue-format / Change issue body parsing / Unknown section kept → `tests/core/change.test.ts`
- change-issue-format / Initiative body parsing / Example initiative round trip → `tests/core/initiative.test.ts`
- change-issue-format / Initiative body parsing / Change entries → `tests/core/initiative.test.ts`
- change-issue-format / Tick and untick changes / Tick one change line → `tests/core/initiative.test.ts`
- change-issue-format / Tick and untick changes / Missing change → `tests/core/initiative.test.ts`
- change-tools / Change new tool / Create change → `tests/tools/change-new.test.ts`
- change-tools / Change new tool / Duplicate name → `tests/tools/change-new.test.ts`
- change-tools / Change new tool / From a fix → `tests/tools/change-new.test.ts`
- change-tools / Spec write tool / Write proposal → `tests/tools/spec-write.test.ts`
- change-tools / Spec write tool / Create missing section → `tests/tools/spec-write.test.ts`
- change-tools / Spec write tool / Conflict → `tests/tools/spec-write.test.ts`
- change-tools / Spec write validation / Invalid capabilities → `tests/tools/spec-write.test.ts`
- change-tools / Spec write validation / Heading inside content → `tests/tools/spec-write.test.ts`
- change-tools / Spec write validation / Unsupported section → `tests/tools/spec-write.test.ts`
- context-injection / State refresh / Issue edited between prompts → `tests/hooks/context.test.ts`
- context-injection / State refresh / After a write tool → `tests/hooks/context.test.ts`
- decision-seam / Human override of classification / Override recorded → `tests/decide/seam.test.ts`
- decision-seam / Human override of classification / Agent cannot remove a tag → `tests/decide/seam.test.ts`
- discovered-dependencies / Resume tool / Resume with two lanes keeps all work → `tests/tools/change-resume.test.ts`
- discovered-dependencies / Resume tool / Remote wip branches deleted after resume → `tests/tools/change-resume.test.ts`
- discovered-dependencies / Resume tool / Wip branch already gone → `tests/tools/change-resume.test.ts`
- discovered-dependencies / Resume tool / Wip branch moved since the park → `tests/tools/change-resume.test.ts`
- discovered-dependencies / Resume tool / Record entry that is not a wip branch of the change → `tests/tools/change-resume.test.ts`
- discovered-dependencies / Resume tool / Delete fails and rerun completes → `tests/tools/change-resume.test.ts`
- discovered-dependencies / Resume tool / Prerequisite not merged → `tests/tools/change-resume.test.ts`
- discovered-dependencies / Resume tool / Finished unit regresses → `tests/tools/change-resume.test.ts`
- finding-routing / Route effects / Unit unticked → `tests/review/effects.test.ts`
- finding-routing / Route effects / Question raised once → `tests/review/effects.test.ts`
- finding-routing / Route effects / Routing question carries candidates → `tests/review/effects.test.ts`
- finding-routing / Route effects / Out of scope does not block → `tests/review/effects.test.ts`
- flow-engine / Change state from issue and git / State from fixture issue → `tests/engine/next-step.test.ts`
- flow-engine / Change state from issue and git / Stale state → `tests/engine/next-step.test.ts`
- flow-engine / Change state from issue and git / Ambiguous phase → `tests/engine/next-step.test.ts`
- flow-engine / Change state from issue and git / Pending request and lock from comments → `tests/engine/next-step.test.ts`
- flow-engine / Change state from issue and git / Started unit from comments → `tests/engine/next-step.test.ts`
- flow-engine / Change state from issue and git / Done unit is never started → `tests/engine/next-step.test.ts`
- flow-engine / Change state from issue and git / Pull request state → `tests/engine/next-step.test.ts`
- flow-engine / Change state from issue and git / Draft and unpushed units → `tests/engine/next-step.test.ts`
- flow-engine / Change state from issue and git / Unreadable pull request → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / No unit ready → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Last phase → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Blocking question first → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Legacy body first → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Missing output → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Not started → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Next unit → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Draft before the first unit → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Push after a finished unit → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Unknown pushed state holds build → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Read-only forge skips the draft step → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Human gate ready → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Pending gate request → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Stuck report first → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Frozen unit → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Dismissed gate → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Ship approved → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Blocked unit asks for a stuck report → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Started unit before the next unit → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Review round before the gate → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Waived check does not hold the next step → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Review approval at an older HEAD → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Clean merge keeps the approval → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Merge seen before checks → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Merge seen in review → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Parked change waits → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Not started with an unmet dependency → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Park before finishing a started unit → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Sync before the next unit → `tests/engine/next-step.test.ts`
- flow-engine / Next step precedence / Waivable check at an escalating self gate → `tests/engine/next-step.test.ts`
- flow-pack / Output ids on the new body / What changes counts as Proposal → `tests/engine/pack-load.test.ts`
- flow-pack / Output ids on the new body / Units from the ledger → `tests/engine/pack-load.test.ts`
- flow-pack / Output ids on the new body / Only dropped units → `tests/engine/pack-load.test.ts`
- forge-interface / Alert support / Gitea 1.21 → `tests/forge/alerts.test.ts`
- forge-interface / Alert support / Gitea 1.22 → `tests/forge/alerts.test.ts`
- forge-interface / Alert support / Unreadable version → `tests/forge/alerts.test.ts`
- forge-markers / Fixed comment templates / Prose only in slots → `tests/forge/templates.test.ts`
- forge-markers / Fixed comment templates / Unknown slot refused → `tests/forge/templates.test.ts`
- forge-markers / Agent text is quoted / Forged marker → `tests/forge/templates.test.ts`
- forge-markers / Agent text is quoted / Closing keyword → `tests/forge/templates.test.ts`
- forge-markers / Agent text is quoted / Details element → `tests/forge/templates.test.ts`
- forge-markers / Agent text is quoted / Open fence → `tests/forge/templates.test.ts`
- forge-markers / Core kinds and registration / Registered kind → `tests/forge/markers.test.ts`
- forge-markers / Core kinds and registration / Unknown kind → `tests/forge/markers.test.ts`
- forge-markers / Core kinds and registration / Ledger kind refused → `tests/forge/markers.test.ts`
- forge-markers / Only own marked comments count / Foreign marked comment → `tests/forge/markers.test.ts`
- forge-markers / Only own marked comments count / Own marked comment → `tests/forge/markers.test.ts`
- forge-markers / Only own marked comments count / Plain comment → `tests/forge/markers.test.ts`
- forge-markers / Only own marked comments count / Migrated comment → `tests/forge/markers.test.ts`
- forge-markers / Only own marked comments count / Old receipt comment → `tests/forge/markers.test.ts`
- ledger-store / Ledger ref and layout / First record creates the ref → `tests/ledger/store.test.ts`
- ledger-store / Ledger ref and layout / Shared between worktrees → `tests/ledger/store.test.ts`
- ledger-store / Ledger ref and layout / Gate records file → `tests/ledger/store.test.ts`
- ledger-store / Ledger entries / Two records with the same id → `tests/ledger/entry.test.ts`
- ledger-store / Ledger entries / Unknown kind refused → `tests/ledger/entry.test.ts`
- ledger-store / Ledger entries / Reference by migrated comment id → `tests/ledger/entry.test.ts`
- ledger-store / Ledger entries / Entry data → `tests/ledger/entry.test.ts`
- ledger-store / Ledger entries / Class change by latest entry → `tests/ledger/entry.test.ts`
- ledger-store / Ledger entries / Unit plan latest wins → `tests/ledger/entry.test.ts`
- ledger-store / Ledger entries / Unit done and undone → `tests/ledger/entry.test.ts`
- ledger-store / Ledger entries / Question opened → `tests/ledger/entry.test.ts`
- openspec-migration / Migrate change comments to the ledger / Open change migrated with no lost state → `tests/commands/migrate-comments.test.ts`
- openspec-migration / Migrate change comments to the ledger / References still resolve → `tests/commands/migrate-comments.test.ts`
- openspec-migration / Migrate change comments to the ledger / Entries anchored in comment order → `tests/commands/migrate-comments.test.ts`
- openspec-migration / Migrate change comments to the ledger / Rerun is a no-op → `tests/commands/migrate-comments.test.ts`
- openspec-migration / Migrate change comments to the ledger / Failed body write resumes → `tests/commands/migrate-comments.test.ts`
- openspec-migration / Migrate change comments to the ledger / Digests survive → `tests/commands/migrate-comments.test.ts`
- openspec-migration / Migrate change comments to the ledger / Old comments untouched → `tests/commands/migrate-comments.test.ts`
- openspec-migration / Migrate change comments to the ledger / Pending gate refuses → `tests/commands/migrate-comments.test.ts`
- openspec-migration / Migrate change comments to the ledger / Closed change refused → `tests/commands/migrate-comments.test.ts`
- phase-gates / Gate comment / Plan gate locks digests → `tests/interaction/gate-answer.test.ts`
- phase-gates / Gate comment / HEAD moved before the answer → `tests/interaction/gate-answer.test.ts`
- phase-gates / Gate comment / Forge approval completes → `tests/interaction/gate-answer.test.ts`
- phase-gates / Gate comment / Issue edited before the answer → `tests/interaction/gate-answer.test.ts`
- phase-gates / Gate comment / Dirty tree when the answer is read → `tests/interaction/gate-answer.test.ts`
- phase-gates / Gate comment / Unsettled human result does not count → `tests/interaction/gate-answer.test.ts`
- phase-gates / Gate comment / Legacy gate comment → `tests/interaction/gate-answer.test.ts`
- phase-gates / Gate comment / Legacy request completed the old way → `tests/interaction/gate-answer.test.ts`
- pull-request-surface / Pull request body / Task count on the list → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Pull request body / Unit details folded → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Pull request body / No closing keyword → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Pull request body / Unclosed fence in the Proposal → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Pull request body / Indented task item → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Pull request body / Task item in the Proposal → `tests/ship/pr-surface.test.ts`
- pull-request-surface / Pull request body / Forged marker in a unit title → `tests/ship/pr-surface.test.ts`
- questions-and-stuck / Question tool / Blocking by default → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question tool / Non-blocking proposal → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question tool / Question without candidates refused → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question tool / Reask needs candidates → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question tool / Candidate answers sent → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question tool / Too many candidates → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question tool / Candidate label that cannot round-trip → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question answers / Answer written back → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question answers / Answer in build changes nothing else → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Question answers / Human reclassifies → `tests/tools/spec-question.test.ts`
- questions-and-stuck / Spec-diff requirement cascade / Spec edit sends the change back → `tests/interaction/spec-cascade-plan.test.ts`
- questions-and-stuck / Spec-diff requirement cascade / Edit no done unit covers → `tests/interaction/spec-cascade-plan.test.ts`
- questions-and-stuck / Spec-diff requirement cascade / Same edit cascades once → `tests/interaction/spec-cascade-plan.test.ts`
- questions-and-stuck / Spec-diff requirement cascade / Further edit of the same requirement → `tests/interaction/spec-cascade-plan.test.ts`
- questions-and-stuck / Spec-diff requirement cascade / Edit reverted after a cascade → `tests/interaction/spec-cascade-plan.test.ts`
- questions-and-stuck / Spec-diff requirement cascade / Second edit while in define → `tests/interaction/spec-cascade-plan.test.ts`
- questions-and-stuck / Spec-diff requirement cascade / Retried cascade counts once → `tests/interaction/spec-cascade-plan.test.ts`
- ship-phase / Ship tool / One pull request → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Draft promoted → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Retry after a partial promotion → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Self review not requested → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Foreign pull request on the PR line → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Commit after the reviewed SHA → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / File outside every unit → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Another pull request open → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Retry after a partial ship → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Human comment after the ship gate → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Forge approval then ship → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Closing keyword in the Proposal → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Clean merge after the ship gate → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Ledger not pushed → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Feedback after the last build push → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Retry after PR line written → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / HEAD moved during the checks → `tests/tools/change-ship.test.ts`
- ship-phase / Ship tool / Ship gate not approved → `tests/tools/change-ship.test.ts`
- small-fix-lane / Move a fix into a change / Forced fix keeps its commits → `tests/tools/change-new.test.ts`
- small-fix-lane / Move a fix into a change / Open fix pull request → `tests/tools/change-new.test.ts`
- small-fix-lane / Move a fix into a change / Not on a fix branch → `tests/tools/change-new.test.ts`
- small-fix-lane / Move a fix into a change / Nothing to move → `tests/tools/change-new.test.ts`
- subagent-packets / Context manifest / Fixed finding in the packet → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Answered question included → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Spec review sees the diff → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Diff as a file → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Persona file → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Verifier of an in-change finding → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Glossary entries for the unit → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Spine and capability decisions → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Reviewer sees constraints → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Records do not grow the required list → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Grouped records keep their ids → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Behavior conclusions required for change review → `tests/subagents/packet.test.ts`
- subagent-packets / Context manifest / Implementer answers stay required → `tests/subagents/packet.test.ts`
- unit-evidence / Unit finish tool / Green at post → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Not green at post → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Not started → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Open lane refuses finish → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Crash between receipt and tick → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Digest changed since start → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Unresolved blocking finding → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Review required but not run → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Lane review accepted after merge → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Incomplete review does not count → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Receipted unit with a new blocking finding → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Rebuild is not re-ticked → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Not in a per-unit phase → `tests/tools/unit-finish.test.ts`
- unit-evidence / Unit finish tool / Receipted unit outside a per-unit phase → `tests/tools/unit-finish.test.ts`
- unit-planning / Plan units tool / Units written with classification → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Base is an ancestor of HEAD → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Unknown outcome with a moved base → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Unknown outcome with an unchanged base → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Write conflict keeps the base consistent → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Change start still reconciles → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Merge conflict → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Invalid unit → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Locked plan → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Non-blocking question does not block plan_units → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Reclassified question follows its current class → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Applying non-blocking answer blocks plan_units → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Non-question requests block whatever their stored mode → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Request for a missing question blocks → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Classification asks on the forge → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Rerun after a forge answer → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Classification answered in session → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Answer kept across a refused run → `tests/tools/plan-units.test.ts`
- unit-planning / Plan units tool / Tags answer that is not a list of tags → `tests/tools/plan-units.test.ts`
- unit-planning / Digest lock and frozen units / Web edit freezes a unit → `tests/engine/locks.test.ts`
- unit-planning / Digest lock and frozen units / Tick does not freeze → `tests/engine/locks.test.ts`
- unit-planning / Unit amendments / Amendment unfreezes → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Add and drop → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Add a unit that fixes a finding → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Fixes names an unknown finding → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Drop a done unit → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Invalid replacement → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Drop a depended-on unit → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Unit finished while the drop was pending → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Blocking question keeps the amendment gate closed → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Stuck report keeps the amendment gate closed → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Iteration cap keeps the amendment gate closed → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Non-blocking question does not block unit_amend → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Applying answer blocks unit_amend → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Amendment classification asks on the forge → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Amendment rerun after a forge answer → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Dismissed amendment keeps the classification → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Approved amendment applies the answer → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Rule outcome after a human answer is recorded → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Added unit keeps its id across an ask → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Amendment with a briefing → `tests/tools/unit-amend.test.ts`
- unit-planning / Unit amendments / Amendment without a briefing → `tests/tools/unit-amend.test.ts`
- unit-planning / Re-planning after the lock / Second plan gate re-locks → `tests/tools/plan-units.test.ts`
- unit-planning / Re-planning after the lock / Plan gate with a stale unit → `tests/tools/plan-units.test.ts`
- unit-planning / Re-planning after the lock / Stale before the first lock → `tests/tools/plan-units.test.ts`
- unit-planning / Re-planning after the lock / Re-approval after a missing baseline → `tests/tools/plan-units.test.ts`
- unit-planning / Re-planning after the lock / Identical amendment clears a stale unit → `tests/tools/plan-units.test.ts`
- unit-planning / Unit classification check / Tag removed in the body → `tests/decide/difficulty.test.ts`
- unit-planning / Unit classification check / Human answer satisfies the check → `tests/decide/difficulty.test.ts`
