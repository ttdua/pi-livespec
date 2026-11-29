## Why

When `spec_stuck` resends a stuck report stored before option descriptions and rationales existed, livespec writes the missing descriptions and rationale itself, yet the briefing heading says `agent-authored, advisory`. The human is told that livespec's placeholder text came from the agent (#77, follow-up of #65). The heading should name who wrote the text.

## What Changes

**Briefing author of a resent legacy stuck report**
- From: every resent legacy stuck report carries author `agent` and the heading `Agent recommendation (agent-authored, advisory)`.
- To: a resent report in which livespec filled at least one text (an option description or the rationale) carries the new author `stored` and the heading `Stored agent report (livespec-filled text, advisory)`. A resent report with all its text stored keeps author `agent`.
- Reason: the heading must not present livespec-written text as agent-authored.
- Impact: non-breaking. Stored request yaml can now hold `author: stored`. Every adapter shows the agent heading for an author it does not know, so a reader that predates a new author value still renders the briefing.

**Unknown briefing author**
- From: only the forge text falls back to the agent heading for an unknown author. The in-session menu and dialog show no heading.
- To: every adapter falls back to the agent heading.
- Reason: a request record is read back from forge yaml without author validation.
- Impact: non-breaking.

Out of scope: the git ledger (#59). Request and answer records stay forge comments, and no ledger kind, entry or field changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `request-briefing`: "Briefing placement and author" names a third author for a briefing rebuilt from a stored stuck report with livespec-filled text, and the agent heading as the fallback for an unknown author.
- `questions-and-stuck`: "Stuck reports" says which author a resent legacy report's briefing carries.

## Impact

- `src/interaction/approver.ts`: `Briefing["author"]` gains `stored`.
- `src/interaction/menu.ts`, `src/interaction/forge-text.ts`, `src/interaction/dialog/model.ts`: one heading table with a fallback for an unknown author.
- `src/tools/spec-stuck.ts`: `stuckRequest` picks the author.
- Tests: `tests/tools/spec-stuck.test.ts`, `tests/interaction/forge-text.test.ts`, `tests/interaction/menu.test.ts`, `tests/interaction/dialog/model.test.ts`.
- No dependency, schema, ledger or tool-parameter change.
