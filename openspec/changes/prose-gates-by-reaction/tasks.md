## 1. Forge reactions

Blocked by: none

- [x] 1.1 Add `Reaction { content; author; createdAt }` and `listReactions(commentId)` to `Forge` (`src/forge/types.ts`); pass it through uncached in `CachedForge` (`src/forge/cache.ts`) and `RedactingForge` (`src/forge/redact.ts`)
- [x] 1.2 GitHub adapter (`src/forge/github.ts`, fake `tests/forge/fake-gh`): `GET issues/comments/{id}/reactions`, paginated
- [x] 1.3 Gitea adapter (`src/forge/gitea.ts`, `src/forge/gitea-dto.ts`, `tests/forge/fake-gitea.ts`): `GET /repos/{o}/{r}/issues/comments/{id}/reactions`, mapping `content`, `user.login` and `created_at`
- [x] 1.4 `tests/forge/memory-forge.ts` support, `tests/forge/redact.test.ts` `CALLS` row, and contract tests in `tests/forge/contract.ts` for forge-interface "Reactions round trip" and "Reactions not cached", github-adapter and gitea-adapter "Reactions endpoint"

## 2. Guard: tea comments, tea api and reactions

Blocked by: none

- [x] 2.1 `isTeaWrite` in `src/guard/rules.ts`: `tea comments` and aliases block except `list`/`ls`; `tea api` blocks with a non-GET method or `-f`/`-F`/`-d` (and long forms); `decisiveWords` includes `tea api` method values
- [x] 2.2 Tests in `tests/guard/classify.test.ts` for command-guards "Reaction through gh api blocked", "Reaction through tea api blocked", "Reaction through raw HTTP blocked", "Plural tea comments blocked", the existing "Tea write blocked", and `tea api -X "$M"` blocked as obscured

## 3. Gate ledger kinds and gate comment marker

Blocked by: none

- [x] 3.1 Add `gate-request`, `gate-answer`, `gate-result` to `LEDGER_KINDS` (`src/core/record-kinds.ts`) and map them to `gates.jsonl` in `src/ledger/entry.ts`
- [x] 3.2 `parseGateComment(body)` in `src/forge/markers.ts` (target, `head7`, title state, item ids); `parseMarked` returns null for a prose-shaped gate id; `isOwnMarked` and so `assertOwnMarkedComment` accept an own prose gate comment; foreign prose gate comments produce the warning of forge-markers "Foreign gate comment"
- [x] 3.3 Keep `tests/forge/ledger-kinds-static.test.ts` and `ledger-kinds-scan.ts` passing with the new kinds
- [x] 3.4 Tests in `tests/ledger/entry.test.ts`, `tests/ledger/store.test.ts`, `tests/forge/markers.test.ts`, `tests/ship/feedback.test.ts` (own gate comment is not feedback) and `tests/ship/freshness.test.ts` (own gate comment is not a human voice) for ledger-store "Gate records file", forge-markers "Prose marker is no record", "Prose marker with a yaml block", "Legacy gate record", "Foreign gate comment", "Ledger kind refused", "Edit an own gate comment"

## 4. Gate comment text

Blocked by: 3

- [x] 4.1 Pure `renderGateComment(request, links)` in new `src/interaction/gate-text.ts`: marker, 🚦 title (`<Title>` from the target), decision line with the built-in description (`src/interaction/describe-actions.ts`), `F<n>` findings table (failing waivable checks, ship confirmation items, behavior conclusions, payload findings), diff link, briefing under its author heading with `C<n>` watch points, `<details>` payload, answer footer
- [x] 4.2 Gate-only neutralisation `neutraliseGateLine` in `gate-text.ts` on top of `neutralise` (`src/interaction/briefing.ts`, unchanged for other texts): prefix lines starting with `##`, `Answered by`, `Dismissed by`, `Superseded:`, a code fence, or `C<n>`/`F<n>`
- [x] 4.3 Pure `settleGateComment(body, settlement)` and `settlementOf(result, links)`: title rewrite to ✅/✏️/⚪, one settlement line inserted or replaced, every other line byte-equal
- [x] 4.4 Gate recommendation refusal (`changes`, `dismiss`) for `gate:` subjects in `src/tools/spec-gate.ts` (`validateRequiredBriefing` callers and `proposerBriefing`)
- [x] 4.5 Tests in new `tests/interaction/gate-text.test.ts`, `tests/tools/spec-gate.test.ts`, `tests/tools/new-dependency.test.ts` and `tests/tools/initiative-propose.test.ts` for phase-gates "Define gate comment", "No findings table without findings", "Waive recommendation in the decision line", "Named gate title", "Settled title", "Ship confirmation items shown", "Plan payload", "Behavior conclusions listed"; request-briefing "Gate comment labels the briefing", "Fake yaml block neutralised", "Footer of an approve gate", "Footer of a waive gate", "Changes recommended", "Fake marker neutralised", "Fake command neutralised", "Fake title neutralised", "Gate comment structure"

## 5. Reading a forge gate answer

Blocked by: 3

- [x] 5.1 Pure `readGateAnswer({ gate, comments, reactions, permissions, recommended, items, now, quietMs })`: a reaction younger than `quietMs` is ignored; returns the answer, or a waiting reason (`replies-without-reaction`, `thumbs-down-without-reply`, `both-reactions`) for the card; in new `src/interaction/gate-answer.ts`: counted 👍/👎, replies (no marker first line, no `/livespec ` first line, created after the gate, writer, not `[bot]`), outcome table, `choice` from the recommendation, notes in order, `C<n>:`/`F<n>:` item ties, `by`; returns no warnings (parse problems only lower the item ties)
- [x] 5.2 Pure `lateComments({ gate, resultAt, next, comments })`: comments without a marker after a settled gate's result and before the next gate on the surface
- [x] 5.3 Tests in new `tests/interaction/gate-answer.test.ts` for approver-adapters "Approve by reaction", "Approve with notes", "Request changes by reply", "Reply alone stays pending", "Thumbs down without a reply", "Both reactions", "Shared account reply", "Reader reaction ignored", "Other reactions ignored", "Two replies", "Reply after the result", "Own login reaction", "Bot comment is no reply", "Comment that is not meant as an answer", "Item prefix rules", "Quoted gate in a reply", "Waive by 👍", "Reply right after the thumbs down"

## 6. Gate records read through one seam

Blocked by: 3

- [x] 6.1 Pure per-entry `projectGateEntry(entry, gateComments, unknownSurfaces)` returning `{ record?, warning? }` (new `src/ledger/gate-records.ts`); `readOwnRecords` passes a closure to `mergeRecords` that collects the warnings into `OwnRecords.warnings`; applied inside `mergeRecords` (`src/ledger/merge.ts`) in place of `ledgerAsRecord` so each record keeps its entry's slot: `gate-request` → `request` record, `gate-answer` → `answer` record, backed `gate-result` → `gate` record (self results always; human only when the comment is settled to the matching state; a missing or foreign comment → superseded `gate` record plus a warning); each projected record keeps `source: "ledger"` and gains `stored: <ledger kind>`
- [x] 6.2 `readOwnRecords` (`src/ledger/records.ts`) applies the projection, takes an optional `surfaceComments(n)` reader, and returns `login` and `gateComments`; it reads the comments of every pull request any `gate-request` names (open or settled); an unread surface makes its human results unknown (no `gate` record, stale warning), never superseded; callers `src/engine/snapshot.ts` (through `src/engine/comments-cache.ts`, keyed by number and `updatedAt` for pull requests too) and `src/interaction/poll.ts` (fresh) pass the reader; `src/interaction/forge.ts`, `src/evidence/wip.ts`, `src/ship/feedback-poll.ts`, `src/tools/decide-ask.ts` keep the default (issue only): they read only requests, drafts or `decision` records, never a human pull request gate result, and an unknown surface there raises no warning
- [x] 6.3 `ChangeState.gateComments` and late-comment warnings at state read (`src/engine/snapshot.ts`, `src/engine/state-types.ts`, `tests/helpers/change-state.ts`)
- [x] 6.4 Audit every direct reader of `kind === "gate" | "request" | "answer"` (`src/ship/freshness.ts`, `src/engine/deps-facts.ts`, `src/interaction/spec-cascade-plan.ts`, `src/subagents/phase-entries.ts`, `src/subagents/records.ts`, `src/subagents/sources-records.ts`, `src/tools/unit-amend.ts`, `src/docs/behavior-record.ts`, `src/engine/locks.ts`, `src/interaction/requests.ts`); each keeps working through the projection, with one test per site that feeds a ledger-projected record
- [x] 6.5 Tests in new `tests/ledger/gate-records.test.ts`, `tests/ledger/records.test.ts`, `tests/engine/locks.test.ts`, `tests/engine/snapshot.test.ts` and `tests/interaction/requests.test.ts` for ledger-store "Three entries for a forge answer", "Self gate", "Result without its comment"; phase-gates "Unsettled human result does not count", "Legacy gate comment", "Plan gate locks digests", "Gate comment deleted", and the "Gate outcomes" scenarios on projected records

## 7. In-session "Answer on the forge"

Blocked by: 3

- [x] 7.1 In-session adapter (`src/interaction/in-session.ts`, `src/interaction/menu.ts`, `src/interaction/dialog/*`): for a `gate:` request, add the "Answer on the forge" entry after the recommended one, return `pending` for it and for `Esc`/cancel; other requests unchanged
- [x] 7.2 `Approver` contract allows `Pending` from the in-session adapter (`src/interaction/approver.ts`, `src/interaction/chain.ts`)
- [x] 7.3 Tests in `tests/interaction/in-session.test.ts`, `tests/interaction/dialog/*`, `tests/interaction/chain.test.ts` for approver-adapters "Esc on a gate leaves it pending", "Cancelled gate dialog", "Relayed approval refused", "Answer on the forge skips Review", and the existing In-session adapter and Dialog exits scenarios

## 8. Posting a prose gate

Blocked by: 4, 6

- [x] 8.1 `gateSurface(state, target)` (new `src/interaction/gate-surface.ts`): pull request for `review`/`ship` with an open `PR` line, else the change issue
- [x] 8.2 `postGate` in the forge adapter (`src/interaction/forge.ts`): post the gate comment on the surface, then append `gate-request`; settle an orphan 🚦 own gate comment ⚪ first; refuse a second pending prose gate on the same surface; invalidate the surface's comments cache entry (`afterForgeWrite` in `src/tools/guard.ts` takes the surface number too)
- [x] 8.3 Gate refusals (`src/engine/gates.ts`): forge not writable, other prose gate pending on the surface; the pending-request refusal text names the gate comment for prose gates instead of `/livespec dismiss`
- [x] 8.4 Self gates append only `gate-result` (`src/tools/spec-gate.ts` `selfGateComment` → `selfGateEntry`)
- [x] 8.5 Tests in `tests/tools/spec-gate.test.ts`, `tests/interaction/forge.test.ts` and new `tests/interaction/gate-surface.test.ts` for phase-gates "Ship gate on the pull request", "Define gate on the issue", "Second gate refused", "Proposer refused by a pending gate", "Forge read-only", "Pending question does not block a gate", "Self gate"; approver-adapters "Pending gate request", "Duplicate request refused", "Question request unchanged", "Orphan gate comment"

## 9. Completing and settling prose gates

Blocked by: 5, 6, 8

- [x] 9.1 Completion (`src/interaction/complete.ts`, `complete-gate.ts`, `complete-effects.ts`): choose the record writer once per request (ledger for `stored: gate-request`, comments otherwise); for prose gates append `gate-answer` and `gate-result` and push their projected records into `run.marked`, then `settleGate` and invalidate the surface's cache entry; finishing an applying gate whose result exists only settles
- [x] 9.2 `CompletionCtx` gains `gateComments` and `surfaceOf(requestId)` (`src/interaction/complete-effects.ts`, `src/interaction/session-ctx.ts`)
- [x] 9.3 Tests in `tests/interaction/complete.test.ts` for phase-gates "HEAD moved before the answer", "Issue edited before the answer", "Dirty tree when the answer is read", "Settlement retried", "Waive by reaction", "Approve without waiving", "Dismissed", "Legacy request completed the old way"; approver-adapters "Gate answer recorded in the ledger", "Forge answer recorded"; request-briefing "Briefing stored with the request"

## 10. Gate dispatch, poll and commands

Blocked by: 5, 7, 8, 9

- [x] 10.1 `dispatchGate` (new `src/tools/gate-flow.ts`; `src/tools/request-flow.ts` only routes): refuse without a writable forge, `postGate`, then the in-session ask when the chain lists `in-session` and the session has UI; `pending` from the forge pick runs `readGateNow` once; an in-session answer to a gate completed meanwhile is not recorded
- [x] 10.0 Config `interaction.gateQuietMinutes` (`src/config.ts`, default 2, non-negative integer, warning otherwise) with init-and-doctor "Gate quiet period value"; the poll passes it as `quietMs`, the forge pick passes 0; the card shows when a young reaction settles and the waiting reasons of `readGateAnswer`
- [x] 10.2 `pollProseGates` (new `src/interaction/poll-gates.ts`, called from `src/interaction/poll.ts` before `answerPending`): supersede when the phase moved, or on moved HEAD or changed digest (non-proposer), naming unapplied replies; else read reactions, comments of the surface and permissions and complete through `readGateAnswer`
- [x] 10.3 `matchCommands` and `commandAuthors` (`src/interaction/forge-match.ts`, `src/interaction/forge-permissions.ts`): requests with `stored: gate-request` are dropped from the pending list they receive; a command that would only answer a prose gate gets the "answer with 👍 or 👎" warning
- [x] 10.4 Migrate existing tests that answer gates with `/livespec approve` or expect `request`/`answer`/`gate` comments for gates to a shared helper `approveGateByReaction` (`tests/helpers/`): `tests/e2e/gates-flow.test.ts`, `tests/e2e/spec-cascade.test.ts`, `tests/e2e/initiative-flow.test.ts`, `tests/evidence/red-on-base.test.ts`, `tests/tools/new-dependency.test.ts`, `tests/tools/initiative-propose.test.ts`, `tests/tools/change-ship.test.ts`, `tests/tools/unit-amend.test.ts`, `tests/tools/spec-gate.test.ts`, `tests/interaction/poll.test.ts`, `tests/interaction/in-session.test.ts`
- [x] 10.5 Tests in new `tests/tools/gate-flow.test.ts`, `tests/interaction/poll.test.ts` and `tests/interaction/forge.test.ts` for approver-adapters "Pick the forge in the dialog", "Forge picked before answering", "Forge answer first", "In-session answer first", "In-session answer settles the comment", "Default chain and a gate", "Gate without UI", "No adapter available", "Answer picked up at session start", "Ship gate read on the pull request", "Command on a prose gate", "Approve by a writer", "Reply written right after the 👍", "Forge pick skips the quiet period", "Quiet period off", "Every request kind carries a recommendation"; phase-gates "Forge approval completes", "HEAD moved while pending", "Phase moved while pending", "Replies on a superseded gate", "Forge answer completed without rerunning gate-only checks", "Forge answer on a parked change"

## 11. Pull request feedback and ship freshness

Blocked by: 9, 10

- [ ] 11.1 `src/ship/feedback-poll.ts` / `src/ship/feedback.ts`: skip conversation comments recorded as replies in a `gate-answer`, and those after an own pending gate comment on the pull request; reviews and review comments unchanged
- [ ] 11.2 Ship freshness (`src/ship/freshness.ts`, `src/ship/ship-check.ts`): for a prose ship gate, baseline the result's `at`, read the comments of the gate's surface plus the change issue, take the digest from the projected request, exclude recorded replies and the own gate comment
- [ ] 11.3 Tests in `tests/ship/feedback.test.ts` and `tests/ship/freshness.test.ts` for pull-request-feedback "Gate reply is not feedback", "Review comment during a gate"; ship-phase "Forge approval then ship", "Human comment after the ship gate", and a ship gate on the pull request with nothing changed ships

## 12. Docs and end-to-end check

Blocked by: 10, 11

- [ ] 12.1 `docs/architecture.md`: gate surface, gate comment, gate records in the ledger and their projection, reaction answers
- [ ] 12.2 `docs/glossary.md`: gate comment, settlement, reply; `README.md` and `README.vi.md`: gate answers by 👍 or reply-then-👍/👎 in the command table and the troubleshooting row
- [ ] 12.3 List legacy-only gate wording left in living specs and pack docs (`rg -n '/livespec approve|gate\` comment|request\` comment' openspec/specs src`) in the apply receipt as follow-up for #62
- [ ] 12.4 E2E against the local Gitea (`livespec-gate-demo`, `http://localhost:13000`, repo `naicoi/demo-app`): the agent posts a define gate through a pi session; the human reacts 👍 or 👎 (after a reply) in the browser when asked (the guard blocks the agent from reacting); check approve, approve with notes, request changes and supersede; record the comment URLs and `gates.jsonl` in `docs/evidence/prose-gates-e2e.md`, or record what could not be verified and why
