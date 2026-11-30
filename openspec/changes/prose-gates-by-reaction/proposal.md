## Why

A forge gate today takes three comments (a `request` with YAML, an `answer` with YAML, a `gate` with YAML) and a command syntax the human must learn (`/livespec approve|changes|choose …`). On a real change the gates alone made a third of the noise. A human should answer a gate with one click, or a reply and one click, on the issue or pull request they already read, and see at a glance which gate and which item a reply addressed.

## What Changes

**Gate comment**
- From: a `request` comment with a YAML block and a "How to answer" command table; then an `answer` comment and a `gate` comment.
- To: one markdown comment with the marker `<!-- livespec:gate:<target>.<head7> -->` and no YAML: a title, the recommendation, numbered checks (`C1`…) and findings (`F1`…), a diff link, collapsed details and an answer footer. Its title becomes ✅, ✏️ or ⚪ once settled, with one "Answered" line under it.
- Reason: one readable comment per gate.
- Impact: non-breaking for old changes; pending YAML gate requests keep their command grammar.

**How a human answers**
- From: `/livespec approve [notes]`, `changes <notes>`, `dismiss`, `choose <id>`, `set U<n> …`.
- To: the reaction submits: 👍 approves (and accepts the recommended option); a reply then 👍 approves with notes; a reply then 👎 requests changes. A reply alone is a draft and keeps the gate pending. A reaction counts once it is 2 minutes old, so a reply written right after it still counts. A reply line may start with `C1:` or `F2:` to point at an item. Dismiss and unit overrides stay in the in-session dialog.
- Impact: breaking for people who type gate commands on new gates; the card warns them. Refines the #61 defaults: requesting changes needs 👎 with the reply, and 👎 is now used.

**Where gates live and how many**
- Define, plan and named gates on the change issue; review and ship gates on the draft pull request when one exists. At most one pending gate per issue or pull request.

**Gate records**
- From: own `request`, `answer` and `gate` comments on the forge.
- To: ledger entries `gate-request`, `gate-answer` and `gate-result` in `gates.jsonl`; a human result counts only together with its settled gate comment. Self gates write only the ledger entry. The plan lock and its cascade baseline live in the `gate-result` entry.

**Supersede**
- When HEAD, the gate digest or the gated phase changes while a gate is pending, its title becomes ⚪ superseded and the agent is asked to send a new gate. A deleted gate comment also supersedes its gate. A gate with reactions is never edited beyond its title and "Answered" line.

**Parallel in-session channel**
- The gate comment is always posted; the dialog still opens when the chain lists `in-session` and the session has UI, and offers "Answer on the forge" (also what `Esc` means for a gate). The first recorded answer wins.

**Guard**
- `tea api` with a write method or a body is blocked, which together with the existing `gh api` and HTTP rules blocks every agent attempt to add a reaction.

## Capabilities

### New Capabilities
- none

### Modified Capabilities
- `phase-gates`: prose gate posting and surface, gate result record in the ledger, outcomes and waive by 👍, supersede marking.
- `approver-adapters`: gate answer channels, forge gate answers by reaction and reply, the "Answer on the forge" entry, gate commands removed from the grammar for prose gates, durable gate answers in the ledger.
- `request-briefing`: the gate comment text (numbered items, footer); briefing storage for gates.
- `forge-markers`: the gate marker without YAML, its limited edits, ledger kinds list.
- `ledger-store`: `gates.jsonl` and the three gate kinds; the human-decision rule for gate entries.
- `forge-interface`: `listReactions`.
- `github-adapter`, `gitea-adapter`: the reactions endpoint of each forge.
- `init-and-doctor`: the config key `interaction.gateQuietMinutes`.
- `ship-phase`: the ship freshness rule ignores the replies a ship gate result recorded; its scenario uses 👍.
- `command-guards`: `tea api` writes and reaction endpoints.
- `pull-request-feedback`: a pull request comment that replies to a pending gate is not feedback.

## Impact

- Code: `src/interaction/` (forge adapter, poll, completion, requests, forge text), `src/engine/` (locks, gates, next step), `src/tools/spec-gate.ts`, `src/forge/` (types, GitHub, Gitea, cache, markers), `src/ledger/`, `src/core/record-kinds.ts`, `src/guard/rules.ts`, `src/ship/feedback*.ts`.
- Tests: contract suite (fake `gh`, fake Gitea) gains reactions; interaction, engine, guard and ship tests.
- Docs: `docs/architecture.md` (gate surface and records). The ADR refining 0002 stays with #62.
- No new dependency, no schema migration; old `gate` comments stay readable as a fallback until #62 migrates them.
