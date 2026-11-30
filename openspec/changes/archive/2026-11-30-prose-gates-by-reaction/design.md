## Context

Today a human gate is answered through the approver chain. In session, a dialog completes it at once. On the forge, an own `request` comment with a YAML block is posted, and a `/livespec …` command comment answers it. `matchCommands` matches the command, `completeAnswer` posts an own `answer` comment, runs the effects and posts the own `gate` result comment (`src/interaction/complete*.ts`). `deriveLocks` (`src/engine/locks.ts`) reads gate results, the plan lock and the cascade baseline from own `gate` comments. Since #59, machine records of six kinds live in the ledger `refs/livespec/<issue>`, merged with own comments by `mergeRecords`. Since #60, a draft pull request exists from `build`.

The brainstorm fixes what the human sees and does. This design fixes where the records live, how the answer is read, and how the existing completion engine is reused.

## Goals / Non-Goals

**Goals:**
- Reuse the completion engine (record the answer, run the effects, write the result) and its crash-safety for prose gates, changing only where the records are written.
- Keep every pure part separately testable: rendering, settling and parsing the gate comment, and reading an answer from reactions and replies.
- Keep the forge as the authority for every human gate result.

**Non-Goals:**
- Changing `question`, `stuck`, `decide` and `amend` requests, `stale` comments or `amendment` comments.
- Migrating old `gate` comments (#62).

## Decisions

### D1. Records: three ledger kinds in `gates.jsonl`
New ledger kinds: `gate-request`, `gate-answer` and `gate-result`, all in `gates.jsonl`, with record id `<target>.<request id>` (the request id for a self gate is `self-<base36 ms>`, as today).
- `gate-request`: the full `RequestRecord` (as the `request` comment's YAML held it), plus `surface` (`issue` or `pull`, and the number) and `comment` (the gate comment id).
- `gate-answer`: the same data as today's `answer` comment (`AnswerData`), plus for a forge answer the `replies` it read (`{ id, author, items }`) and `reactors`.
- `gate-result`: the same data as today's `gate` comment (`GateCommentInput`), plus `comment` for a human gate.

*Why three entries and not one:* completion is crash-safe because the answer is recorded before any effect, and the result is written after them. One entry would lose that order or need entry edits, and the ledger is append-only. *Alternative:* keep `answer` and `gate` as own forge comments. Rejected, because they are the YAML noise LS-12 removes.

`requests.ts` maps these entries onto the existing `RequestsState` (pending, applying, completed), so the poll, `finishApplying` and the next step keep one lifecycle model.

### D2. Authority: a human result needs its settled gate comment
A `gate-result` entry written for a human gate (it names a gate comment) counts only when the own gate comment named by its `comment` field exists and its title state matches the outcome: ✅ for approved, ✏️ for changes requested, ⚪ for superseded or dismissed. Completion writes the entry first and then edits the title. A result whose title is not settled reads as *applying*, and the next run only settles the title. This mirrors `isBacked` for human `decision` entries (`src/decide/answered.ts`). A self `gate-result` (`by: livespec`, no gate comment) needs no backing, like other tool records. A tool-made supersede also has `by: livespec`, but names its gate comment, so it needs the ⚪ settlement. A gate comment that is gone or no longer own makes the result superseded (phase-gates "Unrecoverable gate comment").

### D3. The gate comment is a marker-only surface
The marker is `<!-- livespec:gate:<target>.<head7> -->` with no YAML block. `parseMarked` returns null for any `gate` marker whose id has the prose shape, even if agent text smuggled a fence in, so it is never a record; agent lines that open a fence or look like titles, settlement lines or item ids are prefixed. A new parser `parseGateComment(body)` returns the target, `head7`, the title state and the numbered item ids. Old `gate` comments with YAML still parse as records, for the fallback. Pure modules:
- `src/interaction/gate-text.ts`: `renderGateComment(request, links)` and `settleGateComment(body, settlement)`. Settling edits the title line and inserts or replaces one `Answered` line right under it; every other line stays byte-equal.
- `src/interaction/gate-answer.ts`: `readGateAnswer(input)` returns the answer or nothing, from the gate comment, the surface's comments, the reactions and the permissions.

Numbering: `C<n>` for the briefing's `watch` points, in order. `F<n>` for the findings table rows, in order: failing waivable checks, then behavior conclusions, then the subagent findings the gate payload lists. The full payload goes into a collapsed `<details>` block.

### D4. Where a gate is posted
`gateSurface(state, target)`:
- `review` and `ship` go on the pull request when the `PR` line names an open pull request;
- every other gate goes on the change issue.

Comments are written through `createComment(n)` on both forges, because a pull request conversation is an issue thread. The change-state read also lists the comments of every pull request named by a `gate-request` (D7), through the comments cache, so the backing check and the poll can see its gate comment.

### D5. Sending: the forge always, the dialog in parallel
For a gate subject, `dispatchRequest` only routes to a separate `dispatchGate` (`src/tools/gate-flow.ts`), which:
1. refuses when the forge is not writable;
2. posts the gate comment, then appends `gate-request`;
3. opens the in-session dialog when the chain lists `in-session` and the session has UI.

The dialog and the `select` fallback gain an entry "Answer on the forge" (result `pending`; `Esc` on a gate gives the same). Picking it closes the dialog, and the tool reads the forge answer of this gate at once: an answer completes the gate, no answer leaves it pending. Any other in-session answer completes the gate as today, then settles its comment. The chain no longer decides whether a gate is posted; it decides only whether the dialog opens. *Alternative:* poll the forge while the dialog is open. Rejected, because it is continuous polling, which the issue excludes.

Posting the comment before the `gate-request` entry means a crash can leave a gate comment with no request. The next `spec_gate` for that subject then finds a 🚦 own gate comment with no `gate-request` entry, settles it as ⚪ and posts a new one.

### D6. Polling prose gates
`pollApprovals` gains a step before `matchCommands`. For each pending `gate-request`:
1. **Proactive supersede:** when the gated phase is no longer current, or, for a gate bound to HEAD and the body (not proposer gates), when HEAD differs from its `head_sha` or the gate digest changed, record a superseded `gate-answer`, write the `gate-result` and settle the comment ⚪ with the reason. No reaction is read.
2. Otherwise, read the reactions of the gate comment (`listReactions`, uncached) and the comments after it on the surface, read each author's permission once per poll, and call `readGateAnswer` with `quietMs` from `interaction.gateQuietMinutes` (0 for the "Answer on the forge" read). A 👍 younger than `quietMs` is ignored for that read, and the card says when the gate will settle. *Why:* two sessions can poll between the human's 👍 and their reply; without the quiet period the notes are lost.
3. On an answer, call `completeAnswer`: it validates once as today (waive rule, HEAD, digest, refusals, dirty tree), records `gate-answer`, runs the effects, writes `gate-result` and settles the comment.

The completion engine picks a record writer once per request: the ledger writer for a request whose `stored` kind is `gate-request`, the comment writer otherwise. It does not branch inside every apply function. `matchCommands` drops prose gates from its targets. A command that has no other target gets the warning "answer with 👍 or 👎 on the gate comment".

Late replies are computed at state read, not in the poll: the poll skips once nothing is pending. From the comments already read for the surface, a comment with no marker that follows a settled gate comment, was created after its result's `at`, and comes before the next gate on the same surface, gets the card warning "comment after the gate settled, not applied" with its link. No permission is read for a warning.

### D7. One read seam: gate entries projected as the legacy records
About ten modules read gate records straight from `state.marked`: `kind === "gate"`, `"request"` or `"answer"`. Among them are ship freshness, `deps-facts`, the spec cascade, `phase-entries`, `records.gatesShownKeys`, `sources-records.planGateNotes`, `unit-amend.historyUnitIds`, `behavior-record` and `locks`. Migrating each one would spread the backing rule across the codebase. Instead, `readOwnRecords` (`src/ledger/records.ts`) projects the gate ledger entries into the merged list once, through one pure function `projectGateRecords(entries, gateComments)`:
- `gate-request` → a record with `kind: "request"`, the same `id` and the request record as `data`, like a legacy `request` comment;
- `gate-answer` → `kind: "answer"`, data `AnswerData`;
- `gate-result` → `kind: "gate"`, data in the legacy `gate` shape, but only when it is a self result or its gate comment is settled to the matching state. An unsettled one is left out, so its request reads as applying. One whose comment is gone or no longer own becomes a superseded `gate` record and adds the card warning of phase-gates "Unrecoverable gate comment".

The projection is a per-entry mapping applied inside `mergeRecords` in place of `ledgerAsRecord`, so each projected record takes its entry's slot in the causal order (ledger-store "Ledger records in the change state"), and an unbacked result is dropped at its slot. Every projected record keeps `source: "ledger"`, its entry `ref`, and a new field `stored` that holds the ledger kind, so writers and the completion engine can tell prose gates from legacy ones. Existing readers, `deriveLocks` and `readRequests` keep working on the legacy kinds without change. `hasForgeAnswer` stays limited to forge `answer` comments, since it serves only `decide:` requests.

`gateComments` (own prose gate comments with id, surface, title state, target and `head7`) is read from the issue's comments and from the comments of every pull request that any `gate-request` names as its surface, whether that gate is open or settled, because a settled result needs its comment to count. A surface whose comments could not be read is *unknown*: its human results give no `gate` record and a stale warning, never a superseded one. The `CommentsCache` is keyed by the issue or pull request number and its `updatedAt`. `readOwnRecords` takes an optional `surfaceComments(n)` reader (the snapshot passes the cache, the poll a fresh read), and returns the login it used and the `gateComments`, so callers do not read them again. Every write on a gate surface (post, settlement) invalidates that number's cache entry, and the poll's fresh read invalidates every gate surface it reads.

### D8. Reading rule for other specs
Requirements whose scenarios used gate commands or the old layout are modified here (phase-gates "Gate tool" and "Gate review payload", request-briefing "Briefing placement and author", approver-adapters "Adapter configuration", "Dialog exits without Review" and "Interaction contract", ship-phase "Ship tool"). The rest only use the name.
Several specs (review-phase, unit-planning, questions-and-stuck, change-initiatives, discovered-dependencies) name "the `gate` comment". Rewriting all of them now would duplicate this change. phase-gates states once that the name means the gate result record. #62 rewrites the wording as it migrates the forge records.

### D9. Guard
Two holes exist today:
- `isTeaWrite` blocks `tea comment` and `tea c` but not `tea comments …`, the plural form that `tea` also accepts;
- `tea api` is not covered at all.

Both are added: `tea comments` in any form except `list`/`ls`, and `tea api` with a method other than GET or with any of `-f`, `-F` or `-d`. Reactions through `gh api` (fields or a method) and through `curl`/`wget` to a forge endpoint are already blocked; tests pin them down for the reaction endpoints.

### D9b. Own prose gate comments are own
`isOwnMarked` (`src/forge/markers.ts`) also returns true for a body that `parseGateComment` accepts and that the current login wrote. Ship freshness (`humanVoices`), pull request feedback (`collectFeedback`) and unit freshness (`source-kit.humanComments`) therefore never treat livespec's own gate comment, or its settlement edit, as a human voice.

### D9c. Ship freshness
For a prose ship gate, the freshness baseline is the `gate-result` entry's `at`, not the gate comment's `createdAt`. The comments compared are those of the surface that holds the gate plus those of the change issue. The request digest comes from the projected `request` record (D7). The replies the result recorded and the own gate comment are excluded.

### D10. Pull request feedback
The feedback poll runs after the approval poll. It skips the conversation comments that a `gate-answer` recorded as replies, and the conversation comments posted after a gate comment that is still pending. Reviews and review comments stay feedback.

## Risks / Trade-offs

- [A CI bot with write access comments on a pull request during a ship gate] → Logins ending in `[bot]` are no replies.
- [Someone with push access appends a self `gate-result` to the ledger and skips a human gate] → The same people can already push code. Self gates were already trusted tool records. Human results need the settled own comment (D2).
- [A reply is posted but no reaction follows, so the gate waits] → The card says the gate has replies and waits for 👍 or 👎, with links.
- [Reaction reads cost one API call per pending gate per poll] → At most one open gate per surface, and reads happen only when requests are open.
- [A title edit races a human editing the same comment on the web (shared account)] → `updateComment` re-reads first and edits only the title and `Answered` lines. Last write wins, as for every comment.
- [A gate comment with no `gate-request` after a crash] → It is settled ⚪ when the subject is requested again (D5).
- [Commands typed on new gates are ignored] → The card warning names the new way.

## Migration Plan

- No data migration. Pending YAML gate requests posted before this version still complete through commands: their answer is an own `answer` comment and their result an own `gate` comment, as phase-gates "Gate comment" states. New gates use the ledger.
- Locks and baselines on legacy `gate` comments are read as before (D7).
- Rollback: an older version ignores the new ledger kinds, so gates approved with this version read as missing and must be requested again. That is acceptable for a pre-1.0 plugin. The release notes say so.

## Open Questions

None.
