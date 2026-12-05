## Context

`parseChange` builds one `Change` with `header`, `questions`, `units`, `durableDocs` and `lines` from the issue body, and about 30 files read `change.units` or `change.questions`. Tools also mutate the body text (plan-units writes `## Units`, `unit-amend` edits unit lines, `tickUnit` flips status lines). The ledger (ADR 0008) already stores `receipt` and `unit-start` per unit under `units/<U>.yaml`, and entries carry `from` for the migration. The draft PR (#60) renders the checklist from "the issue". The answer guard reads unit files, answered questions and approved amendments only through `src/subagents/answer-basis.ts`.

## Goals / Non-Goals

**Goals:**
- Body is what and why plus a tool-rendered status note; no state is parsed back from prose except ownership lines and the spec/doc sections.
- Unit contracts, unit done state and question state live in the ledger.
- Open old-format changes migrate with no lost state.
- Keep the `Change` consumer API stable so the churn stays in the readers.

**Non-Goals:**
- Changing gate mechanics, the PR body layout beyond its data source, or deleting old comments.
- Dual reading of old comments after migration (ADR 0008: no dual read).

## Decisions

**D1. Keep the `Change` shape, change its source.** `parseChange(body)` keeps parsing `header`, `durableDocs` and body sections; for a new-format body its `units` and `questions` are empty, and for a legacy body they hold the body blocks (used by the migration and the legacy fallback of `readChange`). A new `readChange(body, ledgerEntries)` returns the same `Change` with `units` and `questions` from ledger entries (a legacy body with no entries falls back to its own blocks, so an unmigrated change can still be read and migrated; tools that write refuse on it). Consumers keep `change.units`/`change.questions`. Alternative: split into two types: clearer, but about 30 call sites change for no behavior gain. `Unit` keeps `raw` and the parsed fields (rebuilt from `block`); its body line indexes (`statusLine`, `statusText`, `startLine`, `endLine`) are removed only after the last body writer is gone, so the build stays green task by task. After the readers move, no code outside `readChange`, the migration and `parseChange` itself reads units or questions from a body (a grep gate in the plan).

**D2. Three new ledger kinds.**
- `unit-plan` (id `<U>`, file `units/<U>.yaml`): `{ unit (= id), title, difficulty?, tags?, block, dropped?, amends? }`. `block` holds the unit's body lines after the heading and before the status line (every field line, `Difficulty`, `Tags`, `Fixes` and `Kind` included; `block` wins over the repeated `difficulty`/`tags`) exactly as the body format wrote them, so `readChange` rebuilds `Unit` with the existing field parser, `unitDigest` and the `units-format` validator stay unchanged, and digests of plans locked before the migration still match. A re-plan or amendment appends a new `unit-plan`; the latest wins, earlier entries stay as history. `amends` names the approved request of an amendment; an entry that changes the digest of a locked unit without `amends` leaves the unit frozen.
- `unit-done` (id `<U>`, file `units/<U>.yaml`): written by `unit_finish`; an `untick` is a `unit-done` entry with `done: false`. Latest wins.
- `question-open` (id `Q<n>`, new file `questions.jsonl`): `{ class, text }`; the latest entry of an id wins, so "answer later" in session appends a `question-open` with `class: non-blocking` and the same text. A question counts as answered when an own `question` result comment names it; that comment stays a marked comment because it records a human decision (ADR 0008 trust). Editing the class on the web is no longer read.
`amendment` stays a marked-comment kind in `forge-markers` today. It stays a comment because it records a human decision; the body edit plus one Changelog line are the human-readable form, and the details (before/after contract) are a `unit-plan` entry with `amends: <request>`. Alternative: make `amendment` a ledger kind; rejected to keep human results on the forge.

**D3. Status note region.** The body starts with the ownership lines (`Initiative`, `Base`, `Branch`, `Depends`, `Capabilities`, `Product impact`, `PR`); the status note region follows them and comes before the first `##` section. It is delimited by `<!-- livespec:status -->` and `<!-- /livespec:status -->` and holds an alert (`> [!NOTE]`) with phase, `units done/total`, the PR link and the next human action. Tools rewrite only that region and the Changelog through the version-checked body write, retrying once on conflict after a re-read and then reporting the conflict; a failed status write never undoes a ledger append, and the next status write repairs the note. The note is refreshed on every phase change, unit finish, amendment, park and resume, PR open and close. Everything else is preserved byte for byte. The phase gate digest of the body excludes the status region and the Changelog. Rendering is a pure function of the snapshot. Alert fallback: a per-adapter capability `supportsAlerts` (GitHub always; Gitea from 1.22.0, the first release that renders alerts; an unreadable version counts as unsupported). Without it the note is `> **Note:** …`.

**D4. New body sections.** `## Why`, `## What changes`, `## Out of scope`, `## Affected specs`, `## Design`, `## Changelog`, `## Durable docs`; ownership lines stay above the sections. `## Affected specs` lists capabilities as today's `Capabilities` line renders them plus a spec diff link (`<repo>/compare/<Base>...<Branch>` once a `Branch` line exists, else the capability names only); `spec_write` and the status refresh render it. The `Capabilities` line stays the machine source; the section is rendered from it. `## Changelog` lines are `- <date> — <one line>`; tools append and never rewrite earlier lines. `## Proposal` is read only by the migration. Phase output ids stay `issue#Proposal` (now the `## What changes` section) and `issue#Units` (present when the ledger holds the units), so the flow pack and `flow-engine` need no change.

**D4b. Legacy body.** A body with `## Units` or `## Questions` is legacy: `readChange` reads it, every writing tool refuses and names the migration, and the next step of a legacy change is `/livespec migrate-comments` ahead of the phase steps.

**D5. One reader seam for units and questions.** `src/engine/snapshot.ts` reads the ledger once and builds `Change` via `readChange`. `answer-basis.ts` takes `unitFiles` and `answeredQuestions` from that `Change` (no body read), and `approvedAmends` stays from marked comments. `src/ship/pr-surface.ts` renders from `Change`. #86's single read outside the seam disappears with `parseChange(body).units` usages.

**D6. Fixed comment templates and escaping.** `src/forge/templates.ts` holds one template per human comment kind (gate, question, blocked, close summary, status). The other marked comments (`stale`, `incomplete`, `stuck`, `ship`, records) are data comments and stay as they are. A template has named slots; prose slots take agent text through one `quoteAgentText` function (block quote), which first applies the existing neutralizers (`neutralizeClosing` in `src/ship/surface-escape.ts` and the request-briefing text rules) so there is one escaping path. No tool concatenates agent text into a comment outside a slot.

**D7. Migration `/livespec migrate-comments <#issue>`.**
1. Fetch the ledger (guarded push module), read the issue, its comments and the ledger.
2. For each own marked comment of kind `decision`, `dispatch`, `finding-summary`, `receipt`, `unit-start`, `counter`: skip when a ledger entry with `from` equal to its comment id exists; else append the entry with `from` and `after` = the latest own forge comment before it in comment order (reference matching by `from` already exists).
3. Parse `## Units` and `## Questions` from the old body into `unit-plan` (with `block` copied from the body lines), `unit-done` and `question-open` entries, skipping an id the ledger already holds (body-derived entries carry no `from`); answered questions get an entry too, so numbering never reuses an id; the answer itself stays the own `question` comment.
4. Rewrite the body: `## Proposal` becomes `## What changes`, `## Why` gets `—` when absent, `## Units` and `## Questions` are removed, the status note and `## Changelog` (one line "migrated to ledger") are added. The forge keeps the old body in the issue edit history; the Changelog line records the sha256 of the old body.
5. Ledger writes come first, the body rewrite last, so a failure re-runs safely. The `unit-plan` and `question-open` entries of step 3 are appended with `refuseIf` (kind and id already present), so two runs racing append each entry once. Body-derived entries have no `after`, so by the ledger-store rule they sit after the last own comment created before their `at`; the migration appends them before the body rewrite and after the comment entries. It refuses for a closed change, a read-only forge, an unreachable ledger fetch, or a pending gate or amendment request, because the body rewrite changes the gate digest. The digest excludes the status region and the Changelog, so only the section rewrite would supersede a pending gate. A parked change migrates like any open one; a PR line is read only to fill the status note and an unreadable PR leaves that line out.
Old comments are left untouched and keep being ignored; a comment whose id some entry holds in `from` raises no warning, and an own ledger-kind comment that could not be migrated is reported in the result and keeps the warning.

**D8. Close summary and initiatives.** `change_close` renders the `close-summary` template (shipped, PR link, specs updated, follow-ups; follow-ups are an agent prose slot). Initiative bodies render a status note (changes done/total, ready entries) over the `## Changes` list, and `initiative_propose` writes through the same body renderer.

**D9. ADR 0009.** One new ADR: the forge shows what a human reads, decides or follows; the ledger stores what tools read back. It refines 0002 and 0008, and `docs/decisions/README.md` and `docs/architecture.md` are updated.

## Risks / Trade-offs

- [Units unreadable on the forge between plan approval and the draft PR] → the plan gate prose shows the unit table from the ledger; the status note says "plan approved, PR opens at build".
- [A tool edits the body concurrently with a human] → status region and Changelog append are edited by compare on the re-read body; a human edit outside the region survives, and a conflict refuses and retries.
- [Large churn in readers] → D1 keeps `Change`'s consumer API; the compiler finds every use of removed `Unit` body fields.
- [Migration partial failure] → ledger first, idempotent by `from`, body last.
- [Gitea version detection wrong] → fall back to `> **Note:**`, which renders as a plain quote everywhere.
- [Latest-wins `unit-plan` hides history] → entries are append-only; `ledger.retain` keeps them.

## Migration Plan

1. Ship the ledger kinds and `readChange` behind the new body format; a body without `## Units` and `## Questions` reads units from the ledger.
2. Run `/livespec migrate-comments <#issue>` on each open old-format change before continuing it; closed changes need nothing.
3. Rollback: an older version ignores `refs/livespec/*` and the new body sections; a migrated change should be finished on the new version.

## Open Questions

None blocking. Status region refresh points (every phase change and unit finish) are set in the plan.
