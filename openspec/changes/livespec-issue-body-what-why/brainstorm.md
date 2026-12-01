## Design Summary

Issue #62 (LS-12d, part 4 of LS-12 #58) finishes the human-surface work. After #59 (ledger), #60 (draft pull request) and #61 (prose gates), the change issue body is still a state store: it holds `## Units` and `## Questions`, and tools parse and tick it. This change makes the body a what-and-why document and moves the remaining machine state out.

**Why now.** The three dependencies are merged. A person still cannot tell the phase, progress and next human action from the issue in 30 seconds, and open changes in the old format cannot continue on the new version (ADR 0008 says "wait for the migration (#62)").

**Goals**
- The issue body reads as: status note (phase, units done, draft PR link), Why, What changes, Out of scope, Affected specs (with a spec diff link), Design, Changelog.
- Units leave the body. Their contract lives in the ledger from plan approval; the draft PR renders the checklist.
- `amendment` becomes a body edit plus a one-line Changelog entry; its details go to the ledger.
- Close summary is short: what shipped, PR link, specs updated, follow-ups.
- Initiative tracking issues follow the same style.
- Alerts (`> [!NOTE]`) fall back to `> **Note:**` on Gitea versions without support.
- Tool-rendered comments use fixed templates; an LLM fills only prose fields, and agent text is escaped or quoted, never inlined raw.
- A migration tool moves an open change's marked comments into the ledger and rewrites its body, leaving old comments untouched, with no lost state.
- A new ADR refines 0002: the forge is the human surface, the ledger is the machine state store.

**Non-goals**
- No new gate mechanics (done in #61) and no change to the draft PR body beyond reading units from the ledger.
- No deletion of old comments.
- No change to `Base`, `Branch`, `Initiative`, `Depends`, `Capabilities` and `PR` ownership lines beyond where they are rendered.

**Anti-goals.** A body that still needs a markdown parser to recover state; a migration that rewrites references or loses a question, answer or receipt.

**Existing requirements this change alters** (judged from the living specs)
- `change-issue-format`: "Change issue body parsing", "Questions parsing", "Unit parsing", "Unit digest", "Tick and untick units" assume `## Questions` and `## Units` in the body. They are replaced by the new body shape and by the ledger unit contract. "Initiative body parsing" and "Tick and untick changes" are restyled.
- `change-initiatives`: "Split rule" counts units from `## Units`; "Initiative propose tool" and its gate write the initiative body.
- `change-close`: the `close-summary` content and the abandon summary.
- `forge-markers`: alert fallback, fixed comment templates, escaping of agent text.
- `openspec-migration`: gains the comment-to-ledger migration next to the spec-file move.
- `ledger-store` and `pull-request-surface` are read-only references: the PR body already renders units from "the issue" and must now read them from the ledger.

## Alternatives Considered

### Alternative A: Ledger is the only unit store
- **Approach**: the plan gate writes each unit's contract (Covers, Files, Done means, Scenarios, Verify, Depends, digest) as ledger entries; the PR body renders the checklist from the ledger; the issue body keeps one progress line.
- **Pros**: matches ADR 0008; no markdown parsing of state; the digest lock works on structured data; one reader seam for the subagent answer guard (`answer-basis.ts`).
- **Cons**: units are not readable on the forge until the PR opens at build; the plan gate must render the unit table as prose for the reviewer.
- **Why not chosen**: this is the chosen approach.

### Alternative B: Plan in the gate comment, ledger only caches
- **Approach**: the plan gate comment holds the unit table; tools read it back.
- **Pros**: reviewers see exactly what they approve.
- **Cons**: tools parse prose as state again, the opposite of #58's goal; the cached copy can drift from the comment.
- **Why not chosen**: keeps comments as a state store.

### Alternative C: Fold `## Units` in a `<details>` block in the body
- **Approach**: keep the format, collapse it.
- **Pros**: smallest diff; no migration of units.
- **Cons**: the body remains a state store and tick/untick keep rewriting it; fails "units leave the issue body" and the 30-second scan.
- **Why not chosen**: does not meet the scope.

## Agreed Approach

Alternative A, agreed with the user. The ledger holds the unit contract from plan approval on. The plan gate shows a prose unit table rendered from the ledger. The draft PR (#60) renders the checklist and per-unit details from the ledger instead of the issue. The issue body keeps a status note whose progress line is rendered by tools. Questions stay as ❓ comments plus ledger answers, not in the body.

## Key Decisions

- `## Questions` leaves the body together with `## Units`; questions are comments and answers are ledger/forge records.
- `amendment` = body edit + one Changelog line + ledger entry with the details.
- The migration is a command (`/livespec migrate-comments <#issue>`), idempotent by `from`, copies old marked comments of the six ledger kinds into the ledger with `from` and an `after` anchor (latest own forge comment before it), converts the body, and never edits or deletes old comments. References are not rewritten (#59 matches by `ref` or `from`).
- Old-format changes keep working only through the migration; there is no dual read.
- A new ADR 0009 refines 0002 and 0008 and states the human-surface / machine-store split.

## Open Questions

- Whether the body status note is edited in place by every phase change or only at gates (design decides; default: edited in place by tools).
- Exact Changelog line format (design decides).
