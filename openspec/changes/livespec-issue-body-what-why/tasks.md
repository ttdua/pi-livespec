## 1. Ledger kinds and unit/question records

Blocked by: none

- [x] 1.1 Add kinds `unit-plan`, `unit-done`, `question-open` to `src/core/record-kinds.ts`, `src/ledger/entry.ts` (`fileFor`: `units/<U>.yaml`, `questions.jsonl`; data shape checks) and the `forge-markers` refusal list.
- [x] 1.2 Add typed readers in `src/ledger/records.ts`: latest `unit-plan` per unit (dropped excluded), latest `unit-done`, latest `question-open` per id.
- [x] 1.3 `unitDigest` stays byte-identical; add `unitFromBlock(id, title, block)` in the new `src/core/unit-parse.ts` (moving `parseUnit` there) so a stored `block` rebuilds `Unit` with the existing field parser.

## 2. Body format: status note, new sections, changelog, alerts

Blocked by: 1

- [x] 2.1 New body template and `changeBody` in `src/core/change-body.ts`; `parseChange` reads the new sections and keeps the legacy ones for migration; unmarked bodies round-trip byte for byte.
- [x] 2.2 Status-note region (`src/core/status-note.ts`): render, write (version-checked, retry once), `## Changelog` append, `## Affected specs` render with the spec diff link; `gateDigest` in `src/engine/locks.ts` excludes the region and the Changelog.
- [x] 2.3 `Forge.supportsAlerts()` for GitHub and Gitea (≥ 1.22.0), delegated by `CachedForge` and `RedactingForge` and implemented by the memory forge, and `renderAlert` with the `> **Note:**` fallback.

## 3. Fixed comment templates and agent-text quoting

Blocked by: none

- [x] 3.1 `src/forge/templates.ts`: templates with named slots (gate, question, blocked, close summary, status comment, initiative summary); unknown slot throws.
- [x] 3.2 `quoteAgentText` on top of `neutralizeClosing` (`src/ship/surface-escape.ts`) and the request-briefing text rules; route the gate and blocked comment renderers (`src/interaction/gate-text.ts`, `src/interaction/forge-text.ts`) through templates.

## 4. Readers: `readChange` from the ledger

Blocked by: 1, 2

- [ ] 4.1 `readChange(body, entries)` in `src/core/read-change.ts` returning the same `Change`; legacy body without entries falls back to its own blocks (writers refuse on it, naming `/livespec migrate-comments`).
- [ ] 4.2 Repoint every reader of `change.units`/`change.questions` and every `parseChange(...).units|questions` call: `src/engine/*`, `src/subagents/*` (including `answer-basis.ts`), `src/interaction/*` (including `complete-*.ts`, `amend-body.ts`, `spec-cascade*.ts`), `src/review/effects.ts`, `src/ship/build-feedback.ts`, `src/ship/pr-surface.ts`, `src/content/wip.ts`, `src/evidence/*`, `src/docs/readers.ts`, `src/initiatives/*`; add a grep test that fails on any other `parseChange(` use that reads `units` or `questions`.
- [ ] 4.3 Draft PR body and status comment render units from `readChange` (`src/ship/pr-surface.ts`).
- [ ] 4.4 Frozen-unit rule on entries: a `unit-plan` entry that changes the digest of a locked unit without `amends` freezes it; a `dropped` unit leaves the lock; the legacy-body refusal helper and the next-step rule for `/livespec migrate-comments` (`src/engine/locks.ts`, `src/engine/next-step.ts`).
- [ ] 4.5 `refreshStatus(forge, issue, snapshot)` builds `StatusFacts` from the snapshot and writes the note, with call sites at phase change (`spec_gate`/advance), unit finish, amend, park, resume and PR open.

## 5. Writers: planning, amendment, finish, questions, split

Blocked by: 3, 4

- [ ] 5.1 `plan_units` appends `unit-plan` entries then writes `Base` (`src/tools/plan-units*.ts`, `classify-units.ts`); the plan gate payload shows the unit table (`src/engine/gate-payload.ts`).
- [ ] 5.2 `unit_amend` appends `unit-plan` (with `amends`, or `dropped`) and one Changelog line (`src/tools/unit-amend.ts`); `unit_finish` appends `unit-done` (`src/tools/unit-finish.ts`); rebuild and resume append `unit-done` with `done: false`; status refresh at phase change, finish, amend, park, resume, PR open and close.
- [ ] 5.3 `spec_question` appends `question-open` and renders through the question template; "answer later" appends a non-blocking entry; `spec_write`, `change_new` and `change_new --from-fix` use the new sections (`src/tools/spec-question.ts`, `spec-write*.ts`, `change-new.ts`, `src/core/question-lines.ts`).
- [ ] 5.4 `change_split`, `initiative_propose`, initiative completion and the initiative card write `unit-plan` entries and the new body style with the initiative status note (`src/tools/change-split.ts`, `src/initiatives/*`).
- [ ] 5.5 Move the remaining body writers to the ledger: `src/interaction/complete-*.ts`, `amend-body.ts`, `poll*.ts` (question class commands), `spec-cascade*.ts`, `src/tools/spec-gate.ts`, `unit-start.ts`, `change-start.ts`, `change-ship.ts`, `src/engine/locks.ts` (`gateDigest` line fields); a cascade or sync untick appends `unit-done` with `done: false`.
- [ ] 5.6 Delete the body unit/tick code (`src/core/tick.ts`, `src/core/unit-blocks.ts`, body line fields of `Unit`) and their tests once nothing uses them.

## 6. Close summary

Blocked by: 2, 3

- [ ] 6.1 `change_close` renders the short `close-summary` and the initiative summary from templates and sets the status note to `closed` before closing the issue; the abandon summary uses the same template (`src/ship/close.ts`).

## 7. Migration command

Blocked by: 1, 2, 4

- [ ] 7.1 `src/commands/migrate-comments.ts` per the spec (comments, body blocks, body rewrite last, `refuseIf` idempotency, refusals, counts) and register `/livespec migrate-comments <#issue>` in `src/commands/subcommands.ts`; the ignored-comment warning skips migrated comments.
- [ ] 7.2 End-to-end test on a legacy fixture change proving the next step and locked digests are unchanged after migration.

## 8. Docs and ADR

Blocked by: 5, 6, 7

- [ ] 8.1 `docs/decisions/0009-forge-human-surface.md` (refines 0002 and 0008), `docs/decisions/README.md`, `docs/architecture.md`, `README.md`/`README.vi.md`, `CHANGELOG.md`.
