# 0009: The forge shows what a person reads, the ledger stores what tools read back

Status: Accepted (2026-12-05)

Refines [0002](0002-issue-is-source-of-truth.md) and [0008](0008-machine-ledger.md): the forge is the human surface, the ledger is the machine state store. The change issue body keeps what and why plus a tool-rendered status note; unit contracts, unit done state and question records leave the body.

## Context

ADR 0002 makes the issue both the human surface and the state store, and ADR 0008 moved six machine record kinds to the ledger. The body still held `## Units` and `## Questions`, which tools parsed and ticked. A person could not read phase, progress and next action in the body (#58, #62). Open changes in the old format had no way to continue, because their comments and units were ignored (no dual read).

## Decision

**Two surfaces.** The forge shows what a person reads, decides or follows: the body what and why, the status note, the `## Changelog`, gates, questions, and the close summary. The ledger stores what tools read back: unit contracts, unit done state, question records, decisions, dispatch, findings, receipts, counters and gate records.

**Body.** Ownership lines (`Initiative`, `Base`, `Branch`, `Depends`, `Capabilities`, `Product impact`, `PR`), then a status note region delimited by `<!-- livespec:status -->` and `<!-- /livespec:status -->`, then `## Why`, `## What changes`, `## Out of scope`, `## Affected specs`, `## Design`, `## Changelog`, `## Durable docs`. Tools rewrite only the status region and append to the Changelog; a human edit elsewhere survives. The gate digest excludes the status region and the Changelog.

**Units and questions.** Ledger kinds `unit-plan` (`units/<U>.yaml`, the latest entry wins), `unit-done` (`units/<U>.yaml`, `done: false` for an untick) and `question-open` (`questions.jsonl`, the latest entry of an id wins). An answer stays an own `question` comment, because it records a human decision.

**Amendment.** A body edit, one `## Changelog` line and a `unit-plan` entry with `amends` naming the approved request.

**Comments.** Human-facing comments (gate, question, blocked, close summary, status) come from fixed templates in `src/forge/templates.ts`. Agent text fills only named prose slots, through `quoteAgentText`. Without alert support, `> [!NOTE]` falls back to `> **Note:**` (`supportsAlerts`: GitHub always, Gitea from 1.22.0).

**Legacy body.** A body with `## Units` or `## Questions` is read but refused by every writing tool, which names `/livespec migrate-comments <#issue>`. The migration is idempotent: ledger entries first (skipped when a `from` already holds the comment id), body rewrite last. Old comments are left untouched. It refuses while a gate or amendment request is pending and for a closed or read-only change; a comment or question that cannot become an entry is reported as skipped, the other entries are appended and the body is not rewritten until none is skipped.

## Consequences

- **Breaking for changes in flight.** Run `/livespec migrate-comments <#issue>` on each open change in the old format before continuing it. Closed changes need nothing.
- No dual read: after migration, units and questions are read from the ledger only.
- Accepted limits: two clones can still race the question number (the race is narrowed, not closed); a status write that conflicts twice is reported and not rolled back, and the next status write repairs the note.
- Rollback: an older version ignores `refs/livespec/*` and the new body sections; finish a migrated change on the new version.
