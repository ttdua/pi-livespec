## Why

After the ledger (#59), the draft pull request (#60) and prose gates (#61), the change issue body is still a state store: tools parse and tick `## Units` and `## Questions` in it, so a person cannot read phase, progress and next action in 30 seconds. Open changes in the old format also cannot continue, because earlier versions' comments are ignored with no migration. This finishes LS-12 (#58).

## What Changes

**Change issue body**
- From: ownership lines plus `## Proposal`, `## Design`, `## Questions`, `## Units`, `## Durable docs`, parsed and ticked by tools.
- To: a tool-rendered status note (phase, units done, draft PR link, next human action), then `## Why`, `## What changes`, `## Out of scope`, `## Affected specs` (with a spec diff link), `## Design`, `## Changelog`, `## Durable docs`. No units and no questions in the body.
- Reason: the body is the human what-and-why; machine state belongs to the ledger.
- Impact: breaking for the body format; old bodies are converted by the migration.

**Unit contract and questions**
- From: unit blocks and question lines live in the issue body.
- To: new ledger kinds hold them (`unit-plan`, `unit-done`, `question-open`; an answer is still the own `question` result comment); the draft PR renders the checklist from the ledger; the plan gate shows a prose unit table rendered from the ledger.
- Impact: every reader of `change.units` and `change.questions` is repointed (snapshot, answer guard, PR surface, plan and amend tools).

**Amendment, close summary, initiatives**
- `amendment` = body edit + one `## Changelog` line + a ledger entry with the details.
- The close summary is short: what shipped, PR link, specs updated, follow-ups.
- Initiative issues use the same status note and style; their `## Changes` list stays the human checklist.

**Forge text**
- `> [!NOTE]` alerts fall back to `> **Note:**` on Gitea versions without alert support.
- Tool-rendered comments use fixed templates; an LLM fills only named prose fields, and agent text is escaped or quoted, never inlined raw.

**Migration**
- `/livespec migrate-comments <#issue>` copies an open change's marked comments of the six ledger kinds into its ledger (with `from` and `after`), converts the body, and leaves old comments untouched. It is idempotent.

**ADR**
- ADR 0009 refines 0002 and 0008: the forge is the human surface, the ledger is the machine state store.

## Capabilities

### New Capabilities

### Modified Capabilities
- `change-issue-format`: body shape, parsing and serialization of the new sections and status note; unit and question parsing, digest and tick/untick leave the body.
- `change-initiatives`: split rule counts units from the ledger; initiative body and `## Changes` rendering use the new style.
- `change-close`: short close summary content.
- `openspec-migration`: adds the comment-to-ledger migration command.
- `forge-markers`: alert fallback, fixed comment templates and escaping of agent text.
- `ledger-store`: new kinds `unit-plan`, `unit-done`, `question-open`, and the migration's `from` writes.
- `pull-request-surface`: PR body and status comment read units from the ledger.
- `unit-planning`: plan, amend, re-plan and the classification check use ledger units, not the body.
- `questions-and-stuck`: scope questions are `question-open` ledger entries; the class changes by a later entry.
- `approver-adapters`: question class wording follows the ledger entry.
- `forge-interface`: new `supportsAlerts()` on the adapter.
- `unit-evidence`: `unit_finish` appends `unit-done` instead of ticking a body line.
- `finding-routing`, `discovered-dependencies`: unticking becomes a `unit-done` entry with `done: false`.
- `phase-gates`: gate digest excludes the status region and Changelog; wording follows the new sections.
- `flow-engine`: the legacy-body step, and wording and state source follow the new body and ledger.
- `flow-pack`: output ids read the new body and the ledger.
- `decision-seam`: a human override appends a `unit-plan` entry.
- `context-injection`, `ship-phase`, `small-fix-lane`: wording follows the new body.
- `change-tools`: `change_new` writes the new body template; `spec_write` writes `## Why`, `## What changes` and `## Design`.
- `subagent-packets`: the glossary source reads the units from the ledger, not from a body section.

## Impact

- Code: `src/core/change.ts`, `change-body.ts`, `unit-blocks.ts`, `tick.ts`, `question-lines.ts`; `src/engine/snapshot.ts`; `src/subagents/answer-basis.ts`; `src/ship/pr-surface.ts`, `close.ts`; `src/tools/plan-units*.ts`, `unit-amend.ts`, `unit-finish.ts`, `spec-question.ts`, `change-new.ts`; `src/initiatives/*`; `src/ledger/entry.ts`, `src/core/record-kinds.ts`; a new migration command.
- Docs: `docs/decisions/0009-*.md`, `docs/decisions/README.md`, `docs/architecture.md`, `CHANGELOG.md`.
- No new dependency, no DB schema; ledger `schema` stays 1 with added kinds.
