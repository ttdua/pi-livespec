## Design Summary

Issue #77 (follow-up of #65). When `spec_stuck` resends a stuck report stored before option descriptions and rationales existed, livespec fills the missing text itself (`Option <id> of stuck report S<n>.` and `Recommended in stuck report S<n>.`), yet the briefing keeps author `agent` and its heading reads `Agent recommendation (agent-authored, advisory)`. That presents livespec-written text as agent-authored.

This change alters two specified requirements:

- `request-briefing` "Briefing placement and author": the heading names one of two authors today (`agent-authored, advisory` for a tool parameter, `livespec rule` for a rule ask). A third author is added for a briefing rebuilt from a stored stuck report in which livespec filled missing text.
- `questions-and-stuck` "Stuck reports": the legacy resend paragraph and its scenario "Old stuck report sent again" now say which author the rebuilt briefing carries.

Behaviour after the change:

- A legacy report resent with at least one filled-in text (a missing option description or a missing rationale) carries the new author. Its heading says the recommendation comes from a stored agent report and that livespec filled the missing text.
- A legacy report resent with every description and the rationale stored keeps author `agent`, because all its text was written by the agent.
- A fresh `spec_stuck` report is unchanged (author `agent`).
- Every adapter (forge text, in-session menu, dialog) shows the same heading for the new author. A briefing whose author a reader does not know falls back to the agent heading in every adapter, as the forge text already does, so a request posted by a newer livespec is still readable by an older or mixed reader.

Compatibility with #59 (LS-12a, git ledger): request and answer records, which hold the briefing, stay forge comments. They are not ledger kinds, and this change adds no ledger kind, entry or field. The ledger store, its sync and its specs (`ledger-store`, `forge-markers`) are untouched, and their tests must still pass.

## Alternatives Considered

### Alternative A: Keep author `agent` and document why
- **Approach**: Keep the heading. State in the spec and a code comment that the summary and recommendation come from the agent's stored report.
- **Pros**: Smallest diff. No new author value in stored request yaml.
- **Cons**: The heading still attributes livespec's placeholder text to the agent, which is the issue's concern.
- **Why not chosen**: The user chose to label the text correctly.

### Alternative B: A note line in the briefing body, author unchanged
- **Approach**: Keep author `agent` and add a line such as `Note: livespec filled missing text` to the briefing lines.
- **Pros**: No new author value.
- **Cons**: The heading, which is what the requirement defines as naming the author, still says agent-authored. The note is body text that adapters render differently, so it is easy to miss.
- **Why not chosen**: The heading is the specified place that names the author.

### Alternative C: A third author with its own heading (chosen)
- **Approach**: Add an author for a briefing rebuilt from a stored stuck report with livespec-filled text, with its own heading in every adapter.
- **Pros**: The heading is accurate. The author is set only where livespec actually wrote text.
- **Cons**: A new value in the request yaml, so older readers need a fallback.

## Agreed Approach

Alternative C, chosen by the user in chat. The new author is used only when livespec filled at least one text. Every adapter falls back to the agent heading for an unknown author.

## Key Decisions

- The new author applies only when livespec filled a description or the rationale. A legacy report with all text stored stays `agent`.
- The heading keeps "advisory" and says the hypothesis and recommendation come from the stored agent report and that livespec filled the missing text.
- The fallback text strings (`Option <id> of stuck report S<n>.` and `Recommended in stuck report S<n>.`) are unchanged.
- No change to the ledger (#59) or to the ledger kinds.

## Open Questions

None.
