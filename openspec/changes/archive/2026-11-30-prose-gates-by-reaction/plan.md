# Prose Gates Answered by Reaction Implementation Plan

> Executed via `/opsx-apply`, which chooses the executor.
> Spec reference: this change's `specs/` and `design.md`.

**Goal:** Turn every human gate into one prose comment on the issue or draft pull request that a human answers with 👍, or a reply followed by 👍 or 👎, with all gate records in the ledger.

**Architecture:** Pure modules render, settle and parse the gate comment (`gate-text.ts`) and read an answer from reactions and replies (`gate-answer.ts`). The existing completion engine is kept: for gates it writes `gate-answer` and `gate-result` ledger entries instead of `answer` and `gate` comments, then settles the comment. `requests.ts` and `locks.ts` read the new entries as the same pending, applying and completed lifecycle, with legacy comments as fallback.

**Tech Stack:** TypeScript (Bun for installs, `vitest` tests, `tsc --noEmit`), `gh` CLI and Gitea REST adapters, git ledger refs.

**Verify commands:** `bunx vitest run <file>`; full suite `bunx vitest run`; types `bunx tsc --noEmit`.

## Global Constraints

- Gate marker: `<!-- livespec:gate:<target>.<head7> -->`, first line, no `yaml` block; `<head7>` = first 7 chars of the HEAD the request saw.
- Title lines: `## 🚦 <Title> gate — waiting for you`, `## ✅ <Title> gate — approved`, `## ✏️ <Title> gate — changes requested`, `## ⚪ <Title> gate — superseded`; `<Title>` = target, first letter upper-cased, `-` → space.
- Settlement line, right under the title: `Answered by <by> via <adapter>[ in <reply links>][ · on <item ids>]`, `Dismissed by <by> in session`, or `Superseded: <reason>`.
- Footer lines (verbatim): `**How to answer:** 👍 approves · reply then 👍 approves with notes · reply then 👎 requests changes.` and `A reply alone is not an answer until you react. Start a line with C1:, F1:, … to point at an item.`; with the quiet period on, also `Your reaction counts after <n> minutes, so you can still add a reply.`
- Only `+1` (👍) and `-1` (👎) from `write`/`admin` count, once older than the quiet period; replies alone never settle a gate; a reply is a writer comment after the gate, author not ending in `[bot]`, first line not a livespec/surface marker and not `/livespec `.
- Ledger kinds added: `gate-request`, `gate-answer`, `gate-result`, all in `gates.jsonl`, record id `<target>.<request id>`.
- Gate briefing may recommend only `approve`, `waive` or a named-gate option (`gate:` subjects only).
- Livespec-written text is English. No new dependency.
- Projected gate records keep the legacy kinds (`request`, `answer`, `gate`) so existing readers stay unchanged (design D7); writers decide by `stored`.
- Deviation from tasks.md wording: none; neutralisation is gate-only (`neutraliseGateLine`) so other forge texts are byte-identical.

## Review Focus

1. A gate comment posted on a pull request: every read (backing, poll, late comments, ship freshness) must list the pull request's comments, not only the change issue's. → Task 6 test "pull request gate comment is read for backing"; Task 10 test "ship gate on pull request completes"; Task 11 test "ship gate on PR, nothing changed, ships".
2. A reply quoting the whole gate (marker line inside a `>` quote) must still count, and agent text holding `C1` must not be read as an item. → Task 5 tests "quoted gate in a reply", Task 4 test "agent C1 line neutralised".
3. A crash between posting the gate comment and appending `gate-request`, and between `gate-result` and the settlement edit. → Task 8 test "orphan gate comment settled ⚪"; Task 9 test "settlement retried".
4. The shared-account case: the human's own-login 👍 and reply count, the agent's attempts through `tea api`/`gh api`/`curl` are blocked. → Task 5 test "own login reaction"; Task 2 tests.
5. Legacy pending `request` gate on upgrade completes via `/livespec approve` and writes the old comments, not ledger entries. → Task 9 test "legacy request completed the old way".
6. Own gate comment and its settlement edit seen as a human voice (ship staleness, feedback round, unit freshness). → Task 3 tests "own gate comment is not feedback / not a human voice".

---

## Contracts

| Name | new / modified | Shape | public |
|---|---|---|---|
| `Reaction` (`src/forge/types.ts`) | new | `interface Reaction { content: string; author: string; createdAt: string }` (`content` is the forge's raw value; `+1` for 👍) | yes (Forge interface) |
| `Forge.listReactions` | new | `listReactions(commentId: string): Promise<Reaction[]>` — every page, GET only | yes |
| `LEDGER_KINDS` (`src/core/record-kinds.ts`) | modified | adds `"gate-request" \| "gate-answer" \| "gate-result"` | no |
| `gates.jsonl` (ledger file) | new | JSONL of `gate-request`, `gate-answer`, `gate-result` entries | no (file format) |
| `GateSurface` (`src/interaction/gate-surface.ts`) | new | `type GateSurface = { kind: "issue" \| "pull"; number: number }` | no |
| `GateRequestData` (ledger `gate-request` data) | new | `{ request: RequestRecord; surface: GateSurface; comment: string }`; decoded at the ledger boundary by `decodeGateRequest` / `gateRequests` (`surface.kind` ∈ issue\|pull, `surface.number` an integer; anything else reads as no request) — final fix wave (minor: one decoder) | no |
| `GateAnswerData` (ledger `gate-answer` data) | new | `AnswerData & { replies?: { id: string; author: string; items: string[] }[]; reactors?: string[] }` | no |
| `GateResultData` (ledger `gate-result` data) | new | the `GateCommentInput` fields as written by `gateComment` today (`request?`, `phase`\|`gate`, `outcome`, `choice?`, `notes`, `by`, `at`, `adapter`, `head_sha`, `waivers`, `superseded?`, `locked?`, `agent_skills?`, `findings?`, `requirements?`, `requirement_scope?`) plus `comment?: string`, `replies?: string[]`, `items?: string[]`, plus internal `reason?: string` (superseded reason) | no |
| `GateTitleState` | new | `"pending" \| "approved" \| "changes" \| "superseded"` | no |
| `ParsedGateComment` / `parseGateComment` (`src/forge/markers.ts`) | new | `parseGateComment(body: string): { target: string; head7: string; state: GateTitleState; items: string[] } \| null` | no |
| `renderGateComment` (`src/interaction/gate-text.ts`) | new | `renderGateComment(r: ApprovalRequest, links: { diff?: string; base?: string }): string` | no |
| `GateSettlement` / `settleGateComment` | new | `type GateSettlement = { state: Exclude<GateTitleState,"pending">; line: string }`; `settleGateComment(body: string, s: GateSettlement): string` | no |
| `settlementOf` | new | `settlementOf(result: GateResultData, links: (id: string) => string): GateSettlement` | no |
| `readGateAnswer` (`src/interaction/gate-answer.ts`) | new | `readGateAnswer(i: { gate: Comment; comments: Comment[]; reactions: Reaction[]; permissions: ReadonlyMap<string, Permission>; recommended: string; items: string[]; now: Date; quietMs: number }): { answer: GateForgeAnswer } \| { waiting?: "replies-without-reaction" \| "thumbs-down-without-reply" \| "both-reactions" \| "quiet-period" }` where `GateForgeAnswer = Answered & { replies: { id: string; author: string; items: string[] }[]; reactors: string[] }`; no warnings (tasks 5.1, design D3) | no |
| `lateComments` | new | `lateComments(i: { gate: Comment; resultAt: string; next?: Comment; comments: Comment[] }): Comment[]`; the only implementation: `engine/late-comments` calls it with `resultAt` = the `gate-result` entry's write time and `next` = the next own gate comment by position — final fix wave (I6) | no |
| `GateCommentRef` | new | `{ id: string; surface: GateSurface; state: GateTitleState; target: string; head7: string; createdAt: string; version: Version }` | no |
| `projectGateEntry` (`src/ledger/gate-records.ts`) | new | `projectGateEntry(e: LedgerEntry, gateComments: GateCommentRef[], unknownSurfaces: ReadonlySet<number>, selfPhases?: ReadonlySet<string>): { record?: MarkedComment; warning?: string }` — `gate-request`→`request`, `gate-answer`→`answer`, backed `gate-result`→`gate`; called by `mergeRecords` per entry in place of `ledgerAsRecord` | no | A self result for a phase outside `selfPhases` projects as no record plus a warning; every projected record carries `version` (= `entryVersion` of its entry) and a `gate-request` record carries `gate: { surface, comment }` — final fix wave (C1, I8, I1) |
| `mergeRecords` (`src/ledger/merge.ts`) | modified | `mergeRecords(comments, entries, project?: (e: LedgerEntry) => MarkedComment \| undefined): MarkedComment[]` — slot unchanged, record from `project` (dropped when undefined) | no |
| `MarkedComment.stored` | modified | optional `stored?: "gate-request" \| "gate-answer" \| "gate-result"` on projected records | no |
| `readOwnRecords` options / `OwnRecords` | modified | options add `surfaceComments?: (n: number) => Promise<Comment[]>`; result adds `login?: string; gateComments: GateCommentRef[]` | no |
| `ChangeState.gateComments` | new | `GateCommentRef[]` | no |
| `CompletionCtx` | modified | adds `gateComments: GateCommentRef[]` (required) and `surfaceOf(requestId: string): GateSurface \| undefined` (now resolved from the request's own `gate-request`, final fix wave I1) | no |
| `dispatchGate` (`src/tools/gate-flow.ts`) | new | `dispatchGate(w: WriteContext, state: ChangeState, request: ApprovalRequest, ctx: ApproverCtx): Promise<Dispatched>` | no |
| `pollProseGates` (`src/interaction/poll-gates.ts`) | new | `pollProseGates(t: PollTarget): Promise<string[]>` (card warnings) | no |
| `gateSurface` | new | `gateSurface(state: ChangeState, target: string): GateSurface` | no |
| `Answered.answerComment` | modified | unchanged shape; for prose gates holds the first reply when there is one | no |
| In-session result for gates | modified | `Approver.request` may return `Pending` from the in-session adapter for a `gate:` subject; `Pending.readForge?: true` is set only by the explicit "Answer on the forge" pick (the caller then reads the forge at once); `Esc`/cancel gives `Pending` without it and no forge read. Dialog outcome adds `{ kind: "pending" }` — final fix wave (I2) | no |
| `interaction.gateQuietMinutes` (config) | new | non-negative integer, default 2, project or user config | yes (config key) |
| `postGate` / `AppendInput.refuseIf` (fix round 2) | modified | `postGate` syncs the ledger, then appends `gate-request` with `refuseIf` = another gate-request on the surface has no gate-answer (no 60 s heuristic, no `pendingProseGates` pre-check); `DuplicateRequestError` kind `"race"`; `MarkedComment.seq`, `firstGateAnswer` pick the first answer by `seq`; `Completion.lost`; `surfaceFrom(marked)` | no |
| `RecordWriter.answer` / `recordAnswer` | modified | `answer(run, data): Promise<AnswerData \| undefined>` resolves to the winning answer when another session recorded one first; `recordAnswer` returns `{ record, won }`; `AppendInput.refuseIf?(entries)` runs inside the CAS retry loop and refuses with `LedgerError("refused")` — final fix wave (C2) | no |
| `GateChatter` (`src/ship/gate-chatter.ts`) | modified | `{ replies: ReadonlySet<string>; requested: ReadonlySet<string> }`; classification by position after a pending requested gate comment, `gateChatter(marked, entries, pr)` — final fix wave (I5) | no |
| `tea` guard rule (`src/guard/rules.ts`) | modified | `tea comments` (any action but `list`/`ls`) and `tea api` with non-GET `-X/--method` or `-f/--field/-F/--Field/-d/--data` are forge writes | no |

---

## Task 1: Forge reactions — implements 1

**Covers:** 1.1, 1.2, 1.3, 1.4
**Difficulty:** Normal
**Blocked by:** none

**Files:** Modify `src/forge/types.ts`, `src/forge/cache.ts`, `src/forge/redact.ts`, `src/forge/github.ts`, `src/forge/gitea.ts`, `src/forge/gitea-dto.ts`; tests `tests/forge/fake-gh/*`, `tests/forge/fake-gitea.ts`, `tests/forge/memory-forge.ts`, `tests/forge/contract.ts`, `tests/forge/redact.test.ts`, `tests/forge/github.test.ts`, `tests/forge/gitea.test.ts`

**Interfaces:** Produces `Reaction`, `Forge.listReactions`.

- [ ] **Step 1:** Contract test `reactions round trip`: comment `77` seeded with `+1` by `alice` and `heart` by `bob`; `listReactions("77")` deep-equals `[{content:"+1",author:"alice",createdAt:T1},{content:"heart",author:"bob",createdAt:T2}]` on both adapters and the memory forge.
- [ ] **Step 2:** Contract test `reactions not cached` through `CachedForge` (second call sees a reaction added between calls; allowed in read-only mode). Redact test: `listReactions` row in `CALLS`, error text redacted.
- [ ] **Step 3:** Adapter tests `reactions endpoint`: GitHub fake records GET `repos/o/r/issues/comments/77/reactions` paginated; Gitea fake records GET `/repos/o/r/issues/comments/77/reactions`.
- [ ] **Step 4:** Run `bunx vitest run tests/forge` — FAIL (`listReactions` missing).
- [ ] **Step 5:** Implement in both adapters (Gitea DTO guard `isReactionDto`: `content`, `user.login`, `created_at`; GitHub `created_at`), memory forge, `CachedForge` pass-through, `RedactingForge` wrapper.
- [ ] **Step 6:** `bunx vitest run tests/forge && bunx tsc --noEmit` — PASS. Commit `feat(forge): list comment reactions`.

---

## Task 2: Guard tea comments, tea api and reactions — implements 2

**Covers:** 2.1, 2.2
**Difficulty:** Easy
**Blocked by:** none

**Files:** Modify `src/guard/rules.ts`; test `tests/guard/classify.test.ts`

- [ ] **Step 1:** Blocked: `gh api repos/o/r/issues/comments/77/reactions -f content=+1`; `tea api -X POST /repos/o/r/issues/comments/77/reactions -f content=+1`; `tea api /repos/o/r/issues/1 -d '{}'`; `tea api --method DELETE /x`; `tea api -X "$M" /x` (obscured); `curl -X POST https://git.example.com/api/v1/repos/o/r/issues/comments/77/reactions -d '{"content":"+1"}'` with host `git.example.com`; `tea comments add 6 "looks good"`; `tea comments 6 hi`; `tea comments edit 9 x`. Allowed: `tea api /repos/o/r/issues/comments/77/reactions`; `tea api -X GET /x`; `tea comments list 6`; `tea comments ls 6`; `tea issues list`.
- [ ] **Step 2:** Run the file — the `tea` cases FAIL.
- [ ] **Step 3:** `isTeaWrite`: `comments`/`comment`/`c` block unless the action is `list`/`ls`; `api` blocks when the last `-X`/`--method` is not GET or any of `-f --field -F --Field -d --data` is present; add those valued options to `TEA_VALUED`; `decisiveWords` for `tea api` returns `api` plus the method values.
- [ ] **Step 4:** Run — PASS. Commit `fix(guard): block tea comments and tea api writes`.

---

## Task 3: Gate ledger kinds and gate comment marker — implements 3

**Covers:** 3.1, 3.2, 3.3, 3.4
**Difficulty:** Normal
**Blocked by:** none

**Files:** Modify `src/core/record-kinds.ts`, `src/ledger/entry.ts`, `src/forge/markers.ts`; tests `tests/ledger/entry.test.ts`, `tests/ledger/store.test.ts`, `tests/forge/markers.test.ts`, `tests/forge/ledger-kinds-static.test.ts`, `tests/ship/feedback.test.ts`, `tests/ship/freshness.test.ts`

**Interfaces:** Produces `GateTitleState`, `parseGateComment`; ledger kinds.

- [ ] **Step 1:** `fileFor` of each new kind → `"gates.jsonl"`; store append of a `gate-request` creates `gates.jsonl`; `writeMarked("gate-result", …)` and `registerKind("gate-answer")` throw.
- [ ] **Step 2:** `parseMarked("<!-- livespec:gate:define.a1b2c3d -->\n## 🚦 Define gate — waiting for you")` → null, also with a fenced yaml block below; `parseGateComment` of it → `{ target:"define", head7:"a1b2c3d", state:"pending", items:[] }`; `## ✏️ …` → `changes`; `<!-- livespec:gate:plan.req1 -->` + yaml → record, `parseGateComment` null; items only from rows `| F1 |` and list items `- **C1**`.
- [ ] **Step 3:** `filterMarked` warns for a foreign prose gate comment and returns nothing for an own one; `isOwnMarked` true for an own prose gate comment; `collectFeedback` does not ingest the own pull request gate comment; `humanVoices` excludes it even after a settlement edit.
- [ ] **Step 4:** Run — FAIL. Implement (`PROSE_GATE_ID = /^[a-z0-9-]+\.[0-9a-f]{7}$/`; state from the first `## ` line after the marker). Update the static kinds scan if it lists kinds.
- [ ] **Step 5:** `bunx vitest run tests/ledger tests/forge tests/ship && bunx tsc --noEmit` — PASS. Commit `feat(ledger): gate ledger kinds and prose gate marker`.

---

## Task 4: Gate comment text — implements 4

**Covers:** 4.1, 4.2, 4.3, 4.4, 4.5
**Difficulty:** Hard
**Blocked by:** Task 3

**Files:** Create `src/interaction/gate-text.ts`, `tests/interaction/gate-text.test.ts`; Modify `src/interaction/describe-actions.ts` (export the built-in description lookup if not exported), `src/tools/spec-gate.ts`; tests `tests/tools/spec-gate.test.ts`, `tests/tools/new-dependency.test.ts`, `tests/tools/initiative-propose.test.ts`

**Interfaces:** Consumes `parseGateComment`, `GateTitleState`. Produces `renderGateComment`, `GateSettlement`, `settleGateComment`, `settlementOf`, `titleOf(target: string): string`.

- [ ] **Step 1:** Golden test `define gate comment` (head `a1b2c3d4…`, watch `["Is the scope right?","Does 429 match?"]`, recommended `approve`, one behavior conclusion): marker first; `## 🚦 Define gate — waiting for you`; decision line `👍 will <approve description>`; `| F1 |` row; diff link containing `..a1b2c3d`; heading `Agent recommendation (agent-authored, advisory)` after the table; `- **C1** Is the scope right?`, `- **C2** Does 429 match?`; one `<details>`; footer lines last, including `Your reaction counts after 2 minutes, so you can still add a reply.` (quiet minutes passed in `links`/options), and none of them with quiet 0; no fence line, no `/livespec`.
- [ ] **Step 2:** No findings → no `| F` row; `waive` with failing `size-limits` → decision line names waive and `size-limits`, `F1` = `size-limits`, third footer line; ship payload with two confirmation items → two `F` rows outside `<details>`; plan units inside `<details>`; `titleOf("new-dependency")` → `New dependency`.
- [ ] **Step 3:** Neutralise: rationale lines `## ✅ Define gate — approved`, `Answered by x`, a backtick fence + `yaml`, `C1 fake`, `<!-- livespec:gate:plan -->`, `/livespec approve` → every such line prefixed; exactly one marker; `parseGateComment(...).items` has no `C1` from agent text.
- [ ] **Step 4:** Settle: approved with `Answered by alice via forge in [#6](…) · on C1` → line 2 `## ✅ Define gate — approved`, line 3 that line, rest equal; idempotent; re-settling replaces the old line; `settlementOf` dismissed → `Dismissed by bob in session`, superseded → `Superseded: HEAD moved since the request`.
- [ ] **Step 5:** `spec_gate define` recommending `changes` → refuses naming `recommended`, sends nothing; `new_dependency` and `initiative_propose` recommending `dismiss` → refuse; an `amend:` request recommending `changes` still accepted.
- [ ] **Step 6:** Run — FAIL. Implement (`neutraliseGateLine` applied after `neutralise`, gate rendering only).
- [ ] **Step 7:** `bunx vitest run tests/interaction tests/tools && bunx tsc --noEmit` — PASS. Commit `feat(interaction): render and settle prose gate comments`.

---

## Task 5: Reading a forge gate answer — implements 5

**Covers:** 5.1, 5.2, 5.3
**Difficulty:** Normal
**Blocked by:** Task 3

**Files:** Create `src/interaction/gate-answer.ts`, `tests/interaction/gate-answer.test.ts`

**Interfaces:** Consumes `Reaction`, `Comment`, `Permission`. Produces `readGateAnswer`, `GateForgeAnswer`, `lateComments`.

- [ ] **Step 1:** Table test (gate `g`, items `["C1","C2","F1"]`, recommended `approve` unless noted; results are `{answer}` or `{waiting}`): writer `+1` → `approved`, `by` writer; `+1` + reply → `approved_with_notes`; reply `C1: limit per API key instead` + writer `-1` → `changes_requested`, items `["C1"]`; reply alone → `{waiting:"replies-without-reaction"}`; `-1` alone → `{waiting:"thumbs-down-without-reply"}`; `+1` and `-1` → `{waiting:"both-reactions"}`; plugin-login reply + plugin-login `-1` → `changes_requested`; plugin-login `+1` → `approved`; reader `+1` → `{}`; `hooray` + `eyes` → `{}`; `ci-bot[bot]` reply + writer `+1` → `approved` with no notes; reply `looking at it now` edited to `C1: limit per API key instead` (the edited body is what `comments` holds) + `-1` → `changes_requested` with the edited text; lines `c2: ok`, `F9: what?`, `C1 looks fine` + `+1` → items `["C2"]`, notes all three; reply quoting the marker in `> ` → counts; first line `/livespec approve` or `<!-- livespec:surface:status -->` → not a reply; comment before `g` → ignored; two replies + `+1` → notes in creation order joined by a blank line, items union; recommended `waive` + `+1` → `choice:"waive"`; named option `accept` + `+1` → `choice:"accept"`; `by` = author of the first counted reaction. Quiet period (`quietMs` 120000): `+1` at 10:00, `now` 10:01 → `{waiting:"quiet-period"}`; `now` 10:03 with a reply at 10:01:30 → `approved_with_notes` with that reply; `-1` at 10:00 and reply at 10:01:30, `now` 10:03 → `changes_requested`; `quietMs` 0 → `+1` at 10:00:59 counts. Every other row uses `quietMs` 0.
- [ ] **Step 2:** `lateComments`: result at T; comments at T-1, T+1 and after `next` → only T+1.
- [ ] **Step 3:** Run — FAIL; implement (pure; `adapter:"forge"`, `at = now.toISOString()`, `answerComment` = first reply).
- [ ] **Step 4:** Run — PASS. Commit `feat(interaction): read gate answers from reactions and replies`.

---

## Task 6: Gate records read through one seam — implements 6

**Covers:** 6.1, 6.2, 6.3, 6.4, 6.5
**Difficulty:** Hard
**Blocked by:** Task 3

**Files:** Create `src/ledger/gate-records.ts`, `tests/ledger/gate-records.test.ts`; Modify `src/ledger/merge.ts`, `src/ledger/records.ts`, `src/interaction/poll.ts` (pass a fresh `surfaceComments`), `src/forge/markers.ts` (`MarkedComment.stored`), `src/engine/comments-cache.ts`, `src/engine/snapshot.ts`, `src/engine/state-types.ts`, `tests/helpers/change-state.ts`; tests `tests/ledger/records.test.ts`, `tests/engine/locks.test.ts`, `tests/engine/snapshot.test.ts`, `tests/interaction/requests.test.ts`, plus one test per audited reader (`tests/ship/freshness.test.ts`, `tests/engine/deps-facts.test.ts`, `tests/interaction/spec-cascade-plan.test.ts`, `tests/subagents/*` for `phase-entries`/`records`/`sources-records`, `tests/tools/unit-amend.test.ts`, `tests/docs/behavior-*.test.ts`)

**Interfaces:** Consumes `parseGateComment`, `GateRequestData`, `GateAnswerData`, `GateResultData`. Produces `projectGateEntry`, the `mergeRecords` `project` parameter, `GateCommentRef`, `OwnRecords.login`/`gateComments`, `ChangeState.gateComments`.

- [ ] **Step 1:** `gate-records.test.ts`: request entry → one `request` record (`stored:"gate-request"`, data = request); answer → `answer`; self result → `gate` always; human result with its comment `approved` → `gate`; with comment `pending` → no `gate` record; comment missing → `gate` record with `superseded: true` and warning `gate comment <id> of define is missing`; foreign comment → same; `changes_requested` result needs ✏️, dismissed/superseded need ⚪.
- [ ] **Step 2:** `records.test.ts`: a `gate-request` with surface `{pull,41}` makes `readOwnRecords` list #41's comments through `surfaceComments` and return its gate comment in `gateComments`, both while pending and after it is settled ✅ ("settled PR ship gate stays valid"); a `surfaceComments` failure for #41 gives no `gate` record and a stale warning, not a superseded one ("PR read failure is not superseded"); `login` returned; no pull request read without such a request. `merge.test.ts`: projected records take their entry's slot; `locks.test.ts`: "projected define approval before a later `stale` comment is not reused".
- [ ] **Step 3:** Reader tests, each feeding a projected record: `deriveLocks` reads lock + `requirements` from a projected plan `gate`; `readRequests` pending/applying/completed on projected records; `deps-facts` counts a projected `new-dependency` result and reads drafts from a projected `request`; cascade `latestDefineApproval` sees a projected define approval; `phaseStart`, `gatesShownKeys`, `planGateNotes`, `historyUnitIds`, behavior `disputeRefusal` and freshness `requestDigest` work on projected records.
- [ ] **Step 4:** Snapshot test: `ChangeState.gateComments` filled; late comment after a settled define gate → warning `comment <id> came after the define gate settled and was not applied`.
- [ ] **Step 5:** Run — FAIL; implement. `MarkedComment.stored` is optional and set only by the projection.
- [ ] **Step 6:** `bunx vitest run && bunx tsc --noEmit` — PASS. Commit `feat(ledger): project gate entries as gate records with comment backing`.

---

## Task 7: In-session "Answer on the forge" — implements 7

**Covers:** 7.1, 7.2, 7.3
**Difficulty:** Normal
**Blocked by:** Task 3

**Files:** Modify `src/interaction/in-session.ts`, `src/interaction/menu.ts`, `src/interaction/dialog/{model,state,keys,view,result}.ts`, `src/interaction/approver.ts`, `src/interaction/chain.ts`; tests `tests/interaction/in-session.test.ts`, `tests/interaction/dialog/*`, `tests/interaction/chain.test.ts`

- [ ] **Step 1:** Dialog and `select` path for a `gate:` request list `Answer on the forge — 👍 or 👎 on the gate comment, then come back` right after the recommended entry; picking it returns `{ status:"pending", requestId }` without the Review tab; `Esc` with no editor and a cancelled `select` on a gate → `pending`; on a stuck report → `dismissed` (unchanged); `amend:` requests show no such entry.
- [ ] **Step 2:** `runChain` passes an in-session `pending` through unchanged.
- [ ] **Step 3:** Run — FAIL; implement; run — PASS. Commit `feat(interaction): answer on the forge from the gate dialog`.

---

## Task 8: Posting a prose gate — implements 8

**Covers:** 8.1, 8.2, 8.3, 8.4, 8.5
**Difficulty:** Hard
**Blocked by:** Task 4, Task 6

**Files:** Create `src/interaction/gate-surface.ts`, `tests/interaction/gate-surface.test.ts`; Modify `src/interaction/forge.ts`, `src/engine/gates.ts`, `src/tools/spec-gate.ts`, `src/tools/guard.ts` (`afterForgeWrite` surface number); tests `tests/tools/spec-gate.test.ts`, `tests/interaction/forge.test.ts`

**Interfaces:** Consumes `renderGateComment`, `settleGateComment`, `GateCommentRef`. Produces `gateSurface`, `postGate(forge, ledger, state, request): Promise<{ commentId: string; surface: GateSurface }>`, `selfGateEntry(state, target, now, agentSkills, record?): AppendInput`.

- [ ] **Step 1:** `gateSurface`: `ship`/`review` with open `PR: #41` → `{pull,41}`; closed PR or no `PR` line → issue; `define`, `plan`, `new-dependency` → issue.
- [ ] **Step 2:** `postGate`: posts one comment starting `<!-- livespec:gate:define.<head7> -->` then appends one `gate-request` (surface, comment id), no `request` comment; an own 🚦 gate comment for `define` without a `gate-request` is settled ⚪ `Superseded: no request record` first; a pending prose gate on the same surface → `DuplicateRequestError` naming it.
- [ ] **Step 3:** Refusals: read-only forge → "the gate needs a writable forge"; `new_dependency` while a define gate is pending → refuses naming it; pending non-blocking `question:Q3` → define posts; pending-request text for a prose gate says to answer on the gate comment or dismiss in session.
- [ ] **Step 4:** Self `shape` gate appends one `gate-result` (`by: livespec`, no `comment`) and posts nothing.
- [ ] **Step 5:** Run — FAIL; implement; `bunx vitest run tests/interaction tests/tools && bunx tsc --noEmit` — PASS. Commit `feat(gates): post prose gate comments on their surface`.

---

## Task 9: Completing and settling prose gates — implements 9

**Covers:** 9.1, 9.2, 9.3
**Difficulty:** Hard
**Blocked by:** Task 5, Task 6, Task 8

**Files:** Modify `src/interaction/complete.ts`, `src/interaction/complete-gate.ts`, `src/interaction/complete-effects.ts`, `src/interaction/session-ctx.ts`; test `tests/interaction/complete.test.ts`

**Interfaces:** Consumes `settlementOf`, `settleGateComment`, `CompletionCtx.gateComments`/`surfaceOf`. Produces `settleGate(run, result: GateResultData): Promise<void>`; `RecordWriter = { answer(run, data): Promise<void>; result(run, r: ResultRecord): Promise<void> }` with `ledgerWriter` and `commentWriter`, chosen once by `stored`.

- [ ] **Step 1:** Prose gate answered → ledger `gate-answer` then `gate-result` (id `<target>.<requestId>`), no `answer`/`gate` comment, `run.marked` holds their projected `answer`/`gate` records, then comment settled and the surface cache entry invalidated ("settled PR gate counts on the next read"); settle throws → `finishApplying` later only settles; HEAD moved / issue edited / dirty tree → verdict `superseded`, comment ⚪ `Superseded: <reason>`; waive by 👍 with failing `size-limits` → `waivers:["size-limits"]`; in-session approve without waive → superseded with the waive reason; legacy `request` gate by `/livespec approve` → `answer` + `gate` comments, no ledger entry; plan result carries `locked`, `agent_skills`, `requirements`, `requirement_scope`; dismissed in session → ⚪ `Dismissed by …`; `gate-answer` request holds the briefing.
- [ ] **Step 2:** Run — FAIL; implement; run `bunx vitest run tests/interaction && bunx tsc --noEmit` — PASS. Commit `feat(gates): complete prose gates in the ledger and settle them`.

---

## Task 10: Gate dispatch, poll and commands — implements 10

**Covers:** 10.1, 10.2, 10.3, 10.4, 10.5
**Difficulty:** Very Hard
**Blocked by:** Task 5, Task 7, Task 8, Task 9

**Files:** Modify `src/config.ts`, `tests/config.test.ts`; Create `src/tools/gate-flow.ts`, `src/interaction/poll-gates.ts`, `tests/tools/gate-flow.test.ts`, `tests/helpers/approve-gate.ts`; Modify `src/tools/request-flow.ts`, `src/interaction/poll.ts`, `src/interaction/forge-match.ts`, `src/interaction/forge-permissions.ts`; migrate `tests/interaction/in-session.test.ts`, `tests/e2e/gates-flow.test.ts`, `tests/e2e/spec-cascade.test.ts`, `tests/e2e/initiative-flow.test.ts`, `tests/evidence/red-on-base.test.ts`, `tests/tools/new-dependency.test.ts`, `tests/tools/initiative-propose.test.ts`, `tests/tools/change-ship.test.ts`, `tests/tools/unit-amend.test.ts`, `tests/tools/spec-gate.test.ts`, `tests/interaction/poll.test.ts`, `tests/interaction/forge.test.ts`

**Interfaces:** Consumes everything above. Produces `dispatchGate`, `pollProseGates`, `readGateNow(w, state, requestId): Promise<Completion | undefined>`, test helper `approveGateByReaction(h, target, { reply? })`.

- [ ] **Step 1:** `gate-flow.test.ts`: default chain, writable forge, `hasUI` → comment posted then dialog; `hasUI` false → comment posted, no dialog, "pending on the forge"; forge pick with a writer `+1` present → `approved` adapter `forge`; with nothing → pending; in-session approve → adapter `in-session`, comment ✅; a parallel `gate-result` before the dialog returns → not recorded, "already answered on the forge"; `spec_question` with `[in-session]` and `hasUI` false still refuses naming `interaction.adapter`.
- [ ] **Step 1b:** `config.test.ts`: `interaction.gateQuietMinutes` default 2, `-1` and `"x"` → warning and 2, `0` accepted. `gate-flow.test.ts`: `+1` ten seconds old + forge pick → `approved` at once.
- [ ] **Step 2:** `poll.test.ts`: `+1` at 10:00, poll at 10:01 → pending with card text naming the quiet period, reply at 10:01:30, poll at 10:03 → `approved_with_notes`; quiet period 0 → next poll approves; `+1` while no session ran (older than 2 minutes) → session start completes define, change in `plan`; ship gate on #41 with reply `F2: rename the flag` and a writer `-1` → `changes_requested`; a reply alone → still pending and the card says it waits for 👍 or 👎; HEAD moved then `+1` → superseded without a `listReactions` call (spy), ⚪; phase `ship`→`review` → ship gate superseded; replies on a superseded gate → warning naming them; `listReactions` transport error → recorded, tool answers.
- [ ] **Step 3:** `forge.test.ts`: only a prose define gate pending + `/livespec approve` → no match, warning `answer with 👍 or 👎 on the gate comment`; with a prose gate pending, `commandAuthors` reads no permission for authors of comments posted before it (spy counts calls); legacy `request` gate + `/livespec approve looks good` → `approved_with_notes`.
- [ ] **Step 4:** Add `approveGateByReaction` and migrate the listed tests from `/livespec approve` gate answers and `gate`/`answer` comment assertions to reactions and ledger records; keep their assertions on outcomes and phases.
- [ ] **Step 5:** Run — FAIL; implement (`request-flow` routes `gate:` to `dispatchGate`; `pollChange` runs `pollProseGates` before `answerPending`; `pollTarget` unchanged).
- [ ] **Step 6:** `bunx vitest run && bunx tsc --noEmit` — PASS. Commit `feat(gates): dispatch and poll prose gates`.

---

## Task 11: Pull request feedback and ship freshness — implements 11

**Covers:** 11.1, 11.2, 11.3
**Difficulty:** Normal
**Blocked by:** Task 9, Task 10

**Files:** Modify `src/ship/feedback-poll.ts`, `src/ship/feedback.ts`, `src/ship/freshness.ts`, `src/ship/ship-check.ts`; tests `tests/ship/feedback.test.ts`, `tests/ship/freshness.test.ts`, `tests/tools/change-ship.test.ts`

- [ ] **Step 1:** Feedback: pending ship gate on #41 + writer conversation comment `F1: please rename` → not ingested; same comment recorded as a reply after settlement → not ingested; review comment on `src/a.ts` during the gate → ingested.
- [ ] **Step 2:** Freshness: prose ship gate on #41 approved by `+1`, nothing else → `change_ship` ships; recorded reply `c9` → not stale; another human comment on the issue after the result's `at` → stale and a `stale` comment; digest read from the projected `request`.
- [ ] **Step 3:** Run — FAIL; implement; run `bunx vitest run tests/ship tests/tools/change-ship.test.ts` — PASS. Commit `fix(ship): gate replies are no feedback and keep the ship gate fresh`.

---

## Task 12: Docs and end-to-end check — implements 12

**Covers:** 12.1, 12.2, 12.3, 12.4
**Difficulty:** Normal
**Blocked by:** Task 10, Task 11

**Files:** Modify `docs/architecture.md`, `docs/glossary.md`, `README.md`, `README.vi.md`; Create `docs/evidence/prose-gates-e2e.md`

- [ ] **Step 1:** `docs/architecture.md` "Gates and decisions" and the record table: gate comment on its surface, 👍/reply answers, `gates.jsonl` and the projection, supersede, parallel in-session channel.
- [ ] **Step 2:** Glossary entries "gate comment", "settlement", "reply (gate)"; README command table: replace the gate rows of `/livespec approve|changes|choose` with "👍, or a reply then 👍/👎, on the gate comment" (keep them for questions, stuck reports, rule asks, amendments); troubleshooting row "My 👍 did nothing" (not a writer, the gate was superseded, or it came after the gate settled).
- [ ] **Step 3:** Run the `rg` of tasks 12.3 and list the legacy-only places in the apply receipt.
- [ ] **Step 4:** E2E on the local Gitea `livespec-gate-demo` (`docker start livespec-gate-demo` if stopped): in a scratch clone of `naicoi/demo-app` with livespec initialised and `interaction.adapter: [forge]`, run `spec_gate define` from pi; then **stop and ask the human** to add 👍 (or a reply) in the browser — the guard blocks the agent from reacting; run `/livespec next` and check the title, phase and `git show refs/livespec/<n>:gates.jsonl`. Cover: approve, approve with notes, request changes (✏️ plus `stale`), supersede on a new commit (⚪). Record URLs and output in `docs/evidence/prose-gates-e2e.md`; if any step could not run, record what and why.
- [ ] **Step 5:** `bunx vitest run && bunx tsc --noEmit` — PASS. Commit `docs: prose gates in architecture, glossary and README`.

---

## Scenario → test

**phase-gates**
- Define gate comment → `tests/interaction/gate-text.test.ts` "define gate comment"
- No findings table without findings → gate-text "no findings"
- Waive recommendation in the decision line → gate-text "waive recommended"
- Named gate title → gate-text "titleOf new-dependency"
- Ship gate on the pull request → `tests/interaction/gate-surface.test.ts` "ship with open PR" + `tests/interaction/forge.test.ts` postGate
- Define gate on the issue → spec-gate "define posts on issue"
- Second gate refused → spec-gate "pending new-dependency refuses define"
- Proposer refused by a pending gate → spec-gate "new_dependency refused by define gate"
- Forge read-only → spec-gate "read-only refuses"
- Pending question does not block a gate → spec-gate "pending question posts gate"
- Settled title → gate-text "settle approved"
- Settlement retried → `tests/interaction/complete.test.ts` "crash after gate-result settles only"
- HEAD moved while pending → `tests/interaction/poll.test.ts` "HEAD moved while pending"
- Phase moved while pending → poll "phase moved supersedes ship gate"
- Replies on a superseded gate → poll "replies on superseded gate warned"
- Gate comment deleted → `tests/ledger/gate-records.test.ts` "comment missing" + snapshot
- Plan gate locks digests → complete "plan result carries lock"; locks "backed plan result"
- HEAD moved before the answer → complete "HEAD moved at read"
- Forge approval completes → poll "writer +1 completes define"
- Issue edited before the answer → complete "issue edited at read"
- Dirty tree when the answer is read → complete "dirty tree at read"
- Unsettled human result does not count → gate-records "comment pending → no gate record"; requests "projected applying"
- Legacy gate comment → locks "legacy yaml gate"
- Legacy request completed the old way → complete "legacy request via command"
- Define approved / Old approval not reused after a cascade / Superseded result does not fall back / Failed move retried / Ship approved / Changes requested → existing `tests/engine/next-step.test.ts` and `tests/interaction/complete.test.ts` cases, re-pointed at `gate-result` records
- Dismissed → complete "dismissed in session settles ⚪"
- Waive at the gate / Waived ship gate stays in ship → existing complete cases on ledger results
- Waive by reaction → complete "waive by +1"
- Approve without waiving → complete "in-session approve without waive"
- Gate tool scenarios (Blocking question …, Proposer briefing; incl. Forge answer completed without rerunning gate-only checks, Forge answer on a parked change) → existing `tests/tools/spec-gate.test.ts`, the two forge ones rewritten to 👍
- Gate review payload: Plan payload / Define payload / Behavior conclusions listed / No behavior section without items / Ship confirmation items shown → gate-text payload tests + existing `tests/engine/gate-payload` cases

**approver-adapters**
- Reply written right after the 👍 / Quiet period off → `tests/interaction/poll.test.ts`; Forge pick skips the quiet period → `tests/tools/gate-flow.test.ts`; Reply right after the thumbs down → gate-answer; Reply alone stays pending / Thumbs down without a reply / Both reactions → gate-answer
- Gate quiet period value and the other Config files scenarios → `tests/config.test.ts`
- Approve by reaction / Approve with notes / Request changes by reply / Shared account reply / Reader reaction ignored / Other reactions ignored / Two replies / Reply after the result / Own login reaction / Bot comment is no reply / Comment that is not meant as an answer / Item prefix rules / Quoted gate in a reply / Waive by 👍 → `tests/interaction/gate-answer.test.ts` table rows of the same names; Request changes by reply also asserts the `stale` comment in complete
- Relayed approval refused / Cancelled gate dialog → `tests/interaction/in-session.test.ts`
- Esc on a gate leaves it pending / Answer on the forge skips Review → `tests/interaction/in-session.test.ts`, `tests/interaction/dialog/*`
- Pick the forge in the dialog / Forge picked before answering / Forge answer first / In-session answer first / In-session answer settles the comment / Default chain and a gate / Gate without UI → `tests/tools/gate-flow.test.ts`
- Pending gate request / Duplicate request refused / Question request unchanged / Orphan gate comment → spec-gate + `tests/interaction/forge.test.ts`
- Crash while applying / Decide answer completed by a ledger entry → existing complete tests
- Tool has no answer parameter / Amendment request kind / Decide request kind / Recommendation is not an answer / Question request lists no requirements → existing `tests/interaction/requests.test.ts`, `tests/tools/*` (unchanged: not gate subjects or schema-only)
- In-session adapter scenarios (Approve in the TUI, Unavailable without UI, Answer later in session, Question candidate picked in session, Own answer instead of a candidate, Empty required text in the fallback, Dialog in the TUI, Select chain in RPC mode, Fallback when the dialog draws nothing, Same answer on both paths) → existing `tests/interaction/in-session.test.ts`; the gate ones (Approve in the TUI, Empty required text, Dialog in the TUI, Select chain in RPC mode, Same answer on both paths) now also assert one gate comment posted (Task 10 migration)
- Gate answer recorded in the ledger → complete "ledger entries, no comments"
- Foreign marked gate ignored / Forge answer recorded / Decision result in the ledger → existing + complete "forge reply recorded"
- Forge command comment scenarios (Approve by a writer, Command on a prose gate, Command without write access ignored, Command before the request ignored, Answer that changes a requirement, Answer with a class, Class …) → `tests/interaction/forge.test.ts` (existing, adjusted) + "command on prose gate"
- Adapter configuration (Default chain, Project list with only unknown names, Empty project list, Every list empty) → existing `tests/config.test.ts`; No adapter available → gate-flow (`spec_question` refusal)
- Dialog exits (Answer later skips Review, Esc cancels the dialog, Esc in the note editor, Answer on the forge skips Review) → `tests/interaction/dialog/*`
- Interaction contract (Approve in one action, Every request kind carries a recommendation, …) → existing `tests/interaction/requests.test.ts` + gate-text decision line
- Answer picked up at session start / Poll failure tolerated / Ship gate read on the pull request → poll

**request-briefing**
- Footer of an approve gate / Footer of a waive gate / Gate comment structure → gate-text
- Changes recommended → spec-gate "recommend changes refused"
- Question candidates as commands / Prefilled answer parses back / Recommended row first → existing `tests/interaction/forge-text.test.ts`
- Briefing stored with the request → complete "gate-answer holds briefing"; Request without a briefing → existing
- Fake marker neutralised / Fake command neutralised / Option description neutralised / Fake yaml block neutralised / Fake title neutralised → gate-text neutralise + existing briefing tests
- Durable docs rule and check (all scenarios) → existing ship durable-docs tests; confirmation rows → gate-text "ship confirmation items"
- Facts before the briefing / Rule briefing not labelled as agent / Stored report briefing … / Unknown author falls back … → existing forge-text tests; Gate comment labels the briefing → gate-text

**forge-markers**
- Prose marker is no record / Prose marker with a yaml block / Foreign gate comment / Legacy gate record / Edit an own gate comment → `tests/forge/markers.test.ts`
- Written comment shape / Round trip / Registered kind / Unknown kind / Ledger kind refused / Edit a foreign comment / Edit an unmarked own comment → existing markers tests (+ `gate-result` in Ledger kind refused)

**ledger-store**
- Three entries for a forge answer → complete; Self gate → spec-gate; Result without its comment → locks
- First record creates the ref / Shared between worktrees / Gate records file → `tests/ledger/store.test.ts`
- Two records with the same id / Unknown kind refused / Reference by migrated comment id → existing entry tests

**forge-interface / github-adapter / gitea-adapter**
- Reactions round trip / Reactions not cached → `tests/forge/contract.ts`
- Reactions endpoint (both) → `tests/forge/github.test.ts`, `tests/forge/gitea.test.ts`
- Existing scenarios (Both adapters implement the interface, Version is returned on read, Draft round trip, …, Comments, Labels, Checks from statuses, Pull request flow, Checks summary, Ready through GraphQL) → existing tests

**command-guards**
- Reaction through gh api / tea api / raw HTTP blocked, Plural tea comments blocked, and the existing Forge write commands scenarios → `tests/guard/classify.test.ts`

**pull-request-feedback**
- Gate reply is not feedback / Review comment during a gate → `tests/ship/feedback.test.ts`; Shared account / Own finding comment / Own status comment / Reader comment → existing

**ship-phase**
- Forge approval then ship / Human comment after the ship gate → `tests/ship/freshness.test.ts`; the other "Ship tool" scenarios → existing ship tests

## Contract deviations (final fix wave)

See the rows marked "final fix wave" in Contracts: `GateRequestData` decoding, `lateComments`, `projectGateEntry`, In-session result for gates, `CompletionCtx.surfaceOf`, `RecordWriter.answer`/`AppendInput.refuseIf`, `GateChatter`. All internal.
