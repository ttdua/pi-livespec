## Context

`Briefing["author"]` is `"agent" | "rule"`. Two copies of the heading table exist: `BRIEFING_HEADING` in `src/interaction/menu.ts` (used by the menu and by `dialog/model.ts`) and a private copy in `src/interaction/forge-text.ts`. Only the forge copy falls back to the agent heading (`?? BRIEFING_HEADING.agent`). `stuckRequest` in `src/tools/spec-stuck.ts` always sets `author: "agent"`.

Request records are forge comments read back by `asRequestRecord` (`src/interaction/requests.ts`), which casts the yaml without checking `briefing.author`. They are not ledger kinds (`LEDGER_KINDS` in `src/core/record-kinds.ts`, from #59).

## Goals / Non-Goals

**Goals:**
- An accurate heading for a resent legacy stuck report whose text livespec filled.
- One heading table for all adapters, with a fallback for an unknown author.

**Non-Goals:**
- Any change to the ledger (#59), its kinds or its sync.
- Changing the fallback text strings or the legacy resend rules otherwise.
- Validating `briefing.author` when a request is read back.

## Decisions

- **Author value `stored`.** It names the source (a stored report), not the writer of each line. A per-field author was rejected: the heading is the specified place that names the author, and a per-field marker would touch every adapter's line rendering.
- **Set only when livespec filled text.** `stuckRequest` sets `stored` when a stored option lacks a description or the report lacks a rationale; otherwise `agent`. That is the same condition that already triggers each fallback string, so the label follows the text.
- **One `briefingHeading(author)` in `menu.ts`.** Forge text and the dialog import it instead of keeping their own table, and it returns the agent heading for an unknown author. Removing the duplicate forge table keeps the three adapters from drifting. The agent heading is the fallback because it is the most cautious label ("advisory").
- **Heading text** `Stored agent report (livespec-filled text, advisory)`: it keeps "advisory", says the hypothesis and recommendation come from the stored agent report and says livespec filled the missing text. It does not contain `agent-authored`.

## Risks / Trade-offs

- [An older livespec reads a request with `author: stored`] → its forge text falls back to the agent heading. Its menu and dialog show an empty heading. That is cosmetic, and the request stays answerable because choices do not depend on the author.
- [A mixed rebuilt report: agent hypothesis, livespec descriptions] → the heading names both sources. Per-line attribution stays out of scope.
